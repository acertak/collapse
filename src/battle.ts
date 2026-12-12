import './battle.css'
import { $, settings, touch } from './common'
import { Arena } from './game/sim'
import { idle, type State, type Pilot, type Fx, type Controls } from './game/types'
import { Input } from './controls'
import { sound } from './audio'
import { lockOn } from './view/aim'
import { World } from './view/world'
import { HUD, board } from './hud'

function smooth(p: Pilot, old: Pilot | undefined, dt: number, age: number) {
  if (!old || !old.hp || !p.hp || Math.hypot(old.x - p.x, old.y - p.y, old.z - p.z) > 40) return { ...p }
  const a = 1 - Math.exp(-dt * 26)
  const offset = Math.min(0.048, age)
  return {
    ...p,
    x: old.x + (p.x + offset * p.vx - old.x) * a,
    y: old.y + (p.y + offset * p.vy - old.y) * a,
    z: old.z + (p.z + offset * p.vz - old.z) * a,
    yaw: old.yaw + Math.atan2(Math.sin(p.yaw - old.yaw), Math.cos(p.yaw - old.yaw)) * a,
  }
}

export function start(
  stage: HTMLElement,
  room: string,
  ready: () => void,
  leave: (message?: string) => void,
) {
  const hud = new HUD(stage, room)
  const canvas = $<HTMLCanvasElement>('#view')
  const world = new World(canvas)
  const menu = $('#pauseMenu')
  const signalSource = new AbortController(),
    signal = signalSource.signal
  const controls = new Input(stage, canvas, togglePause)
  const local = room ? null : new Arena()
  let entry = local && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 2.6 : 0
  const intro = document.createElement('div')
  intro.id = 'approach'
  intro.innerHTML = '<div><small>AREA  01   /   OSHIAGE</small><strong>東京・押上</strong></div>'
  intro.hidden = !entry
  stage.append(intro)
  $('#hud').hidden = entry > 0
  function skipIntro() {
    if (intro.hidden) return
    entry = 0
    intro.hidden = true
    $('#hud').hidden = false
  }
  window.addEventListener('keydown', skipIntro, { signal })
  stage.addEventListener('pointerdown', skipIntro, { signal })

  let socket: WebSocket | undefined,
    id = 'self',
    frame = 0,
    closed = false,
    shown = false
  let state: State | undefined, display: State | undefined
  let prevRound = -1,
    wasDead = true,
    lock = '',
    last = performance.now(),
    lastPacket = last,
    lastSent = -Infinity
  let pending: Fx[] = []
  let held: Controls = idle()
  function close(message?: string) {
    if (closed) return
    closed = true
    cancelAnimationFrame(frame)
    signalSource.abort()
    controls.dispose()
    socket?.close()
    world.dispose()
    leave(message)
  }
  function togglePause() {
    if (!state || closed) return
    skipIntro()
    controls.paused = !controls.paused
    controls.reset()
    held = idle()
    menu.hidden = !controls.paused
    if (controls.paused) {
      if (document.pointerLockElement === canvas) document.exitPointerLock()
      sound.drive(0, false)
      menu.innerHTML = `<section><h3>${room ? 'ROOM  /  ' + room : 'PAUSED'}</h3><p>${room ? 'オンライン対戦は進行中です' : '戦闘を一時停止しています'}</p>
        <div id="rank"></div>
        <button id="resume" class="primary">戦闘に戻る</button>
        <button id="quit">タイトルに戻る</button></section>`
      $('#rank').append(
        board(
          state,
          state.pilots.find((q) => q.id === id)!,
        ),
      )
      $('#resume').onclick = togglePause
      $('#quit').onclick = () => close()
    } else {
      menu.replaceChildren()
      last = performance.now()
      sound.confirm()
    }
  }
  $('#pause').onclick = togglePause
  window.addEventListener(
    'resize',
    () => {
      world.resize()
      hud.resize()
    },
    { signal },
  )
  window.addEventListener('pagehide', () => close(), { signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && !controls.paused) togglePause()
      if (document.hidden && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(idle()))
    },
    { signal },
  )
  canvas.addEventListener(
    'webglcontextlost',
    () => close('描画が中断されました。画質を「軽量」に変更し、再出撃してください。'),
    { signal },
  )
  const disconnected = () => close('ルームとの接続が切れました。通信状態をご確認のうえ再入室してください。')
  if (local) {
    local.add(id, settings.name, settings.frame)
    state = local.snapshot()
  } else {
    const url = new URL('/api/play', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = new URLSearchParams({ room, name: settings.name, frame: String(settings.frame) }).toString()
    socket = new WebSocket(url)
    socket.onmessage = (e) => {
      if (closed) return
      const data = JSON.parse(e.data)
      if (data.type === 'hello') id = data.id
      if (data.type === 'state') {
        const next: State = data.state
        lastPacket = performance.now()
        state = next
        if (!document.hidden) pending = pending.concat(next.events).slice(-100)
      }
      if (data.type === 'error')
        close(
          data.message === 'Room is full.'
            ? 'ルームは満員です。別のコードでルームを作成できます。'
            : 'ルームに接続できませんでした。',
        )
    }
    socket.onerror = disconnected
    socket.onclose = disconnected
  }
  function tick(now: number) {
    if (closed) return
    frame = requestAnimationFrame(tick)
    if (!local && now - lastPacket > 10000) return disconnected()
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000))
    last = now
    if (!state || (local && controls.paused)) return
    const p = state.pilots.find((q) => q.id === id)
    if (!p) return
    if ((wasDead && p.hp > 0) || prevRound !== state.round) {
      controls.spawn(p)
      lock = ''
      if (!shown)
        hud.message(state.t, touch ? '左で移動  /  右スワイプで照準' : 'クリックで視点操作  /  ESC で解除', 4)
    }
    prevRound = state.round
    wasDead = !p.hp
    if (entry > 0) {
      entry -= Math.min(0.2, dt)
      if (entry > 0) {
        world.draw(state, p, dt, p.yaw, p.pitch, entry / 2.6)
        intro.style.opacity = String(Math.min(1, entry * 2))
        if (!shown) {
          shown = true
          ready()
        }
        return
      }
      skipIntro()
    }
    const c = controls.sample(dt)
    const target = controls.assist && p.hp && !controls.paused ? lockOn(c, p, state, lock) : undefined
    if (target) controls.track(c, p, target, dt)
    lock = c.lock
    if (local) {
      local.input(id, c)
      local.step(dt)
      display = state = local.snapshot()
    } else {
      held.fire ||= c.fire
      held.burst ||= c.burst
      held.blade ||= c.blade
      if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 12000 && now - lastSent >= 30) {
        socket.send(JSON.stringify({ ...c, fire: held.fire, burst: held.burst, blade: held.blade }))
        lastSent = now
        held = idle()
      }
      const before = display
      display = {
        ...state,
        events: pending,
        pilots: state.pilots.map((q) =>
          smooth(
            q,
            before?.pilots.find((old) => old.id === q.id),
            dt,
            (now - lastPacket) / 1000,
          ),
        ),
      }
      pending = []
    }
    const me = display.pilots.find((q) => q.id === id)!
    try {
      world.draw(display, me, dt, controls.yaw, controls.pitch)
      hud.draw(display, me, world, controls, dt, lock)
      if (!shown) {
        shown = true
        ready()
      }
    } catch (e) {
      console.error(e)
      close('描画を続行できません。画質を「軽量」に変更して再度お試しください。')
    }
  }
  frame = requestAnimationFrame(tick)
}
