import { chromium, type Page } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
import { idle, type State } from '../src/game/types'
import { blocks } from '../src/game/map'

const base = process.env.BASE_URL || 'http://127.0.0.1:8794'
const room = 'V' + crypto.randomUUID().replaceAll('-', '').slice(0, 7).toUpperCase()
const output = 'test-results'
await mkdir(output, { recursive: true })
const errors: string[] = []
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const clients: WebSocket[] = []
function probe(key: string, name: string) {
  const u = new URL('/api/play', base)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  u.search = new URLSearchParams({ name, room: key }).toString()
  const ws = new WebSocket(u)
  clients.push(ws)
  const record = { ws, id: '', state: null as State | null }
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.type === 'hello') record.id = msg.id
    if (msg.type === 'state') record.state = msg.state
    if (msg.type === 'error') errors.push(msg.message)
  })
  return record
}
async function until(fn: () => boolean, what: string, timeout = 14000) {
  const t = Date.now()
  while (!fn()) {
    if (Date.now() - t > timeout) throw new Error('Timeout: ' + what)
    await new Promise((res) => setTimeout(res, 35))
  }
}
const snap = (p: Page, name: string) => p.screenshot({ path: output + '/' + name + '.jpg', quality: 91 })
async function assertRendered(p: Page, name: string) {
  // Read the composited image, independent of WebGL preserveDrawingBuffer.
  const bytes = await p.screenshot()
  const levels = await p.evaluate(
    async (url) => {
      const pic = new Image()
      pic.src = url
      await pic.decode()
      const c = document.createElement('canvas')
      c.width = 64
      c.height = 64
      const ctx = c.getContext('2d')!
      ctx.drawImage(pic, 0, 0, 64, 64)
      const data = ctx.getImageData(0, 0, 64, 64).data
      let n = 0
      for (let y = 18; y < 45; y++)
        for (let x = 5; x < 59; x++) {
          const k = (y * 64 + x) * 4
          if (data[k] + data[k + 1] + data[k + 2] > 135) n++
        }
      return n
    },
    'data:image/png;base64,' + bytes.toString('base64'),
  )
  assert.ok(levels > 510, name + ' game canvas is blank (' + levels + ')')
}
function watch(p: Page) {
  p.setDefaultTimeout(25000)
  p.on('pageerror', (err) => errors.push(err.message))
  p.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
}
try {
  const a = probe(room, 'ONE')
  await until(() => !!a.state, 'session hello')
  const b = probe(room, 'TWO'),
    other = probe('Z' + room.slice(1), 'OTHER')
  await until(() => !!b.state && !!other.state && a.state!.pilots.some((p) => p.id === b.id), 'two clients')
  assert.equal(other.state!.pilots.filter((p) => !p.bot).length, 1)
  assert.notEqual(a.id, b.id)
  const first = a.state!.pilots.find((p) => p.id === a.id)!
  const wall = blocks.find((b) => b.x === 22 && b.z === 190)!
  const heading = Math.atan2(wall.x - first.x, first.z - wall.z)
  a.ws.send(JSON.stringify({ ...idle(), yaw: heading, fire: true }))
  await until(() => b.state!.damage[wall.id] > 0.15, 'remote wall damage')
  const late = probe(room, 'THREE')
  await until(() => !!late.state && late.state.damage[wall.id] > 0, 'late join')
  const firstCut = a.state!.impacts[wall.id][0]
  assert.equal(firstCut, late.state!.impacts[wall.id][0])
  a.ws.send(JSON.stringify({ ...idle(), yaw: heading, fire: true }))
  await until(() => a.state!.impacts[wall.id].length >= 8, 'local breach')
  a.ws.send(JSON.stringify({ ...idle(), yaw: heading + 0.21, fire: true }))
  await until(() => {
    if (a.state!.damage[wall.id] < 1 && a.ws.bufferedAmount < 500)
      a.ws.send(JSON.stringify({ ...idle(), yaw: heading + 0.21, fire: true }))
    return [a, b, late].every((x) => x.state!.damage[wall.id] === 1)
  }, 'shared collapse')
  assert.ok((other.state!.damage[wall.id] ?? 0) < 1)
  assert.ok(!other.state!.pilots.some((q) => q.id === a.id))
  a.ws.send(JSON.stringify({ ...idle(), yaw: heading, move: 1 }))
  await until(
    () => b.state!.pilots.some((p) => p.id === a.id && p.z > wall.z - wall.d / 2 + 1),
    'walk through destroyed wall',
  )
  for (const c of clients) c.close()
  console.log('WebSocket sync, late join, demolition, collision and room isolation passed')
  const p = await browser.newPage({ viewport: { width: 1200, height: 740 } })
  watch(p)
  await p.goto(base)
  await p.waitForSelector('.online')
  await snap(p, 'title')
  await p.click('#guide')
  await p.waitForSelector('.guide')
  await p.keyboard.press('Escape')
  await p.click('#settings')
  const link = p.getByRole('link', { name: 'クレジットとライセンス', exact: false })
  const [credits] = await Promise.all([p.waitForEvent('popup'), link.click()])
  try {
    await credits.waitForLoadState('domcontentloaded')
    assert.equal(new URL(credits.url()).pathname, '/THIRD_PARTY_NOTICES.txt')
    const text = await credits.locator('body').innerText()
    assert.match(text, /Copyright © 2010-2026 three.js authors/)
    assert.match(text, /Mapbox Earcut/)
    assert.match(text, /SIL OPEN FONT LICENSE/i)
  } finally {
    await credits.close()
  }
  console.log('In-game third-party notices passed')
  await p.selectOption('#quality', 'low')
  await p.fill('#pilot', 'TEST-01')
  await p.click('#ok')
  await p.click('#hangar')
  await p.waitForSelector('#model canvas')
  for (const n of [0, 1, 2, 0]) {
    await p.click('[data-frame="' + n + '"]')
    await snap(p, 'frame' + n)
  }
  await p.click('#equip')
  await p.click('#single')
  await p.waitForSelector('#approach:not([hidden])')
  await snap(p, 'approach')
  await p.keyboard.press('Enter')
  await p.waitForSelector('#hud[data-players="1"]')
  await snap(p, 'start')
  await assertRendered(p, 'desktop')
  await p.keyboard.down('Space')
  await p.waitForFunction(() => !document.querySelector('#readout')?.textContent?.includes('ALT 0 M'))
  await p.keyboard.up('Space')
  await p.keyboard.press('q')
  await p.waitForSelector('#assistMode:text("MANUAL")')
  await p.keyboard.press('k')
  await p.waitForSelector('#pulse.cool')
  await p.keyboard.press('p')
  await p.waitForSelector('#pauseMenu:not([hidden])')
  await p.click('#resume')
  await p.keyboard.press('p')
  await p.click('#quit')
  await p.waitForSelector('#single')
  console.log('PC menu, hangar, solo flight, manual aim, pulse and pause passed')
  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1.5,
  })
  watch(phone)
  await phone.goto(base)
  await phone.waitForSelector('.online')
  await snap(phone, 'portrait')
  await phone.tap('#single')
  await phone.waitForSelector('#approach:not([hidden])')
  await phone.touchscreen.tap(170, 300)
  await phone.waitForSelector('#hud[data-players="1"]')
  await snap(phone, 'touch')
  await assertRendered(phone, 'portrait')
  await phone.setViewportSize({ width: 844, height: 390 })
  await phone.waitForTimeout(350)
  const cdp = await phone.context().newCDPSession(phone)
  const center = async (sel: string, id: number) => {
    const b = (await phone.locator(sel).boundingBox())!
    return { x: b.x + b.width * 0.5, y: b.y + b.height * 0.5, id }
  }
  const stick = await center('#stick', 1)
  const up = await center('.ascend', 2)
  const fire = await center('.fire', 3)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, up, fire] })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ ...stick, y: stick.y - 34 }, up, fire],
  })
  await phone.waitForFunction(
    () => Number(document.querySelector('#readout')?.textContent?.split(' ')[1]) > 5,
  )
  await snap(phone, 'touch-flight')
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await phone.tap('#pause')
  await phone.tap('#quit')
  console.log('Touch portrait, landscape and 3-finger flight passed')
  await p.click('#multi')
  await p.click('#generate')
  const code = await p.inputValue('#room')
  assert.match(code, /^[A-Z0-9]{6}$/)
  await p.click('#join')
  await p.waitForSelector('#hud[data-players="1"]')
  await phone.goto(base + '/?room=' + code)
  assert.equal(await phone.inputValue('#room'), code)
  await phone.tap('#join')
  await Promise.all([p, phone].map((page) => page.waitForSelector('#hud[data-players="2"]')))
  await snap(phone, 'multi')
  await assertRendered(phone, 'multiplayer')
  await phone.tap('#pause')
  await phone.tap('#quit')
  await p.waitForSelector('#hud[data-players="1"]')
  await p.click('#pause')
  await p.click('#quit')
  console.log('Two browser clients joined via code and disconnected cleanly')
  assert.deepEqual(errors, [])
} finally {
  for (const c of clients) c.close()
  await browser.close()
  if (errors.length) console.error(errors)
}
