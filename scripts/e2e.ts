import { chromium, type BrowserContext, type Page } from 'playwright'
import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { idle, type State } from '../src/game/types'
import { blocks } from '../src/game/map'

const base = 'http://localhost:8794'
const portal = 'http://localhost:8790'
if (process.env.BASE_URL !== undefined && process.env.BASE_URL !== base) {
  throw new Error('BASE_URL must be http://localhost:8794 for Portal fixture tests')
}
const fixturePassword = (await Bun.file('.dev.vars.e2e-password').text()).trim()
if (!fixturePassword) throw new Error('Missing local Portal fixture password')
const clientId = 'collapse'
const sessionCookie = `${clientId}_portal`
const room = 'V' + crypto.randomUUID().replaceAll('-', '').slice(0, 7).toUpperCase()
const output = 'test-results'
await mkdir(output, { recursive: true })
const errors: string[] = []
const browser = await chromium.launch({
  args: [
    '--enable-unsafe-swiftshader',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
  ],
})
const clients: WebSocket[] = []

async function pageFor(options: Parameters<typeof browser.newPage>[0]) {
  const page = await browser.newPage({ ...options, serviceWorkers: 'block' })
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === base) await route.continue()
    else await route.abort()
  })
  return page
}

async function localRequest(context: BrowserContext, url: string | URL, init?: RequestInit) {
  const target = new URL(url)
  assert.ok((target.origin === base || target.origin === portal) && !target.username && !target.password)
  try {
    const headers = new Headers(init?.headers)
    const cookies = await context.cookies(target.href)
    if (cookies.length)
      headers.set('Cookie', cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '))
    const response = await fetch(target, {
      ...init,
      headers,
      redirect: 'manual',
      proxy: false,
      verbose: false,
      signal: AbortSignal.timeout(15000),
    })
    for (const value of response.headers.getSetCookie()) {
      const { name, value: cookieValue, path, secure, httpOnly, expires, maxAge } = new Bun.Cookie(value)
      const domain = target.hostname
      const expiry = maxAge === undefined ? expires?.getTime() : Date.now() + maxAge * 1000
      if (expiry !== undefined && expiry <= Date.now()) await context.clearCookies({ name, domain, path })
      else
        await context.addCookies([
          { name, value: cookieValue, domain, path, secure, httpOnly, expires: expiry && expiry / 1000 },
        ])
    }
    return response
  } catch {
    throw new Error('Local fixture HTTP request failed')
  }
}

function redirectTo(response: Response, status: number, origin: string, path: string) {
  assert.equal(response.status, status, `Expected a redirect to ${path}`)
  const location = response.headers.get('location')
  assert.ok(location, `Missing redirect to ${path}`)
  const target = URL.parse(location, response.url)
  assert.ok(
    target?.origin === origin && target.pathname === path && !target.username && !target.password,
    `Unexpected redirect to ${path}`,
  )
  return target
}

async function signIn(page: Page, target: URL, fixture?: 'localadmin' | 'localfamily') {
  const context = page.context()
  const authorizePath = '/api/auth/oauth2/authorize'
  const entry = await localRequest(context, target, { headers: { Accept: 'text/html' } })
  const login = redirectTo(entry, 302, base, '/login')
  const start = await localRequest(context, login)
  const authorize = redirectTo(start, 302, portal, authorizePath)
  assert.ok(authorize.searchParams.get('client_id') === clientId, 'Portal client ID')
  assert.ok(authorize.searchParams.get('redirect_uri') === `${base}/auth/callback`, 'Portal callback URI')
  let issued = await localRequest(context, authorize)
  if (fixture) {
    const form = redirectTo(issued, 302, portal, '/login')
    const screen = await localRequest(context, form)
    assert.equal(screen.status, 200, 'Portal sign-in screen')
    const html = await screen.text()
    assert.ok(html.includes('action="/login/password"'), 'Local Portal form is missing')
    const next = html.match(/name="next" value="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&')
    assert.ok(next, 'Local Portal return path is missing')
    const signedIn = await localRequest(context, `${portal}/login/password`, {
      method: 'POST',
      headers: { Origin: portal },
      body: new URLSearchParams({ username: fixture, password: fixturePassword, next }),
    })
    const resume = redirectTo(signedIn, 303, portal, authorizePath)
    issued = await localRequest(context, resume)
  }
  const callback = redirectTo(issued, 302, base, '/auth/callback')
  const complete = await localRequest(context, callback)
  const returned = redirectTo(complete, 303, base, target.pathname)
  assert.ok(returned.search === target.search, 'Portal sign-in lost the original query')
  await page.goto(target.href)
  await page.waitForSelector('.online')
}

async function gameCookie(context: BrowserContext) {
  const cookie = (await context.cookies(base)).find((entry) => entry.name === sessionCookie)
  assert.ok(cookie?.httpOnly, 'Expected an HttpOnly Collapse session cookie')
  return `${cookie.name}=${cookie.value}`
}

function playUrl(key: string, name: string) {
  const u = new URL('/api/play', base)
  u.search = new URLSearchParams({ name, room: key }).toString()
  return u
}

async function upgradeStatus(origin: string, cookie?: string) {
  // Inspect the handshake response directly so a network failure cannot count as a denial.
  const response = await fetch(playUrl(room, 'GATE'), {
    redirect: 'manual',
    proxy: false,
    verbose: false,
    signal: AbortSignal.timeout(5000),
    headers: {
      Origin: origin,
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      'Sec-WebSocket-Version': '13',
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  await response.body?.cancel()
  return response.status
}

function probe(key: string, name: string, cookie: string) {
  const u = playUrl(key, name)
  u.protocol = 'ws:'
  // The DOM types omit the options that Bun's constructor supports.
  const BunWebSocket = WebSocket as unknown as new (url: URL, options: Bun.WebSocketOptions) => WebSocket
  const ws = new BunWebSocket(u, { headers: { Origin: base, Cookie: cookie } })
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
  const p = await pageFor({ viewport: { width: 1200, height: 740 } })
  const phone = await pageFor({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1.5,
  })
  watch(p)
  watch(phone)
  const desktopContext = p.context()
  const phoneContext = phone.context()
  for (const path of ['/icon.svg', '/THIRD_PARTY_NOTICES.txt', '/api/health', '/api/play']) {
    const denied = await localRequest(desktopContext, base + path, { headers: { Accept: 'text/html' } })
    assert.equal(denied.status, 401, `Anonymous request to ${path}`)
  }
  assert.equal(await upgradeStatus(base), 401, 'Anonymous WebSocket with the correct Origin')
  await signIn(p, new URL(base), 'localadmin')
  await signIn(phone, new URL(base), 'localfamily')
  const desktopCookie = await gameCookie(desktopContext)
  const phoneCookie = await gameCookie(phoneContext)
  assert.equal(
    await upgradeStatus(portal, desktopCookie),
    403,
    'Authenticated WebSocket with a different Origin',
  )
  assert.equal((await localRequest(desktopContext, `${base}/icon.svg`)).status, 200)
  assert.equal((await localRequest(desktopContext, `${base}/api/health`)).status, 200)
  console.log('Anonymous access denied and both clients signed in through Portal')
  const a = probe(room, 'ONE', desktopCookie)
  await until(() => !!a.state, 'session hello')
  const b = probe(room, 'TWO', phoneCookie),
    other = probe('Z' + room.slice(1), 'OTHER', phoneCookie)
  await until(() => !!b.state && !!other.state && a.state!.pilots.some((p) => p.id === b.id), 'two clients')
  assert.equal(other.state!.pilots.filter((p) => !p.bot).length, 1)
  assert.notEqual(a.id, b.id)
  const first = a.state!.pilots.find((p) => p.id === a.id)!
  const wall = blocks.find((b) => b.x === 22 && b.z === 190)!
  const heading = Math.atan2(wall.x - first.x, first.z - wall.z)
  a.ws.send(JSON.stringify({ ...idle(), yaw: heading, fire: true }))
  await until(() => b.state!.damage[wall.id] > 0.15, 'remote wall damage')
  const late = probe(room, 'THREE', desktopCookie)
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
  await phoneContext.clearCookies({ name: sessionCookie })
  await signIn(phone, new URL(`/?room=${code}`, base))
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
  console.log('Portal silently restored the invite and both browser clients joined and disconnected cleanly')

  const appLogout = await localRequest(phoneContext, `${base}/logout`, {
    method: 'POST',
    headers: { Origin: base },
  })
  redirectTo(appLogout, 303, portal, '/logout')
  assert.equal(
    (await localRequest(phoneContext, `${base}/api/health`)).status,
    401,
    'Collapse logout cleared the game session',
  )
  const revoked = probe(room, 'LOGOUT', desktopCookie)
  await until(() => !!revoked.state, 'authenticated WebSocket before Portal logout')
  assert.equal(revoked.ws.readyState, WebSocket.OPEN)
  let closeCode: number | undefined
  revoked.ws.addEventListener(
    'close',
    (event) => {
      closeCode = event.code
    },
    { once: true },
  )
  const logout = await localRequest(desktopContext, `${portal}/logout`, {
    method: 'POST',
    headers: { Origin: portal },
  })
  redirectTo(logout, 303, portal, '/login')
  await until(() => closeCode !== undefined, 'WebSocket revoked by Portal logout', 38000)
  assert.equal(closeCode, 4001, 'WebSocket closed because its Portal session ended')
  const health = await localRequest(desktopContext, `${base}/api/health`)
  assert.equal(health.status, 401, 'Collapse rejected the Portal-revoked session')
  assert.equal(
    await upgradeStatus(base, desktopCookie),
    401,
    'WebSocket rejected the previous session cookie',
  )
  console.log('Portal logout revoked the session and closed its active WebSocket')
  assert.deepEqual(errors, [])
} finally {
  for (const c of clients) c.close()
  await browser.close()
  if (errors.length) console.error(errors)
}
