import { Pause, Crosshair, Radius, Sword } from 'lucide'
import { icon, $, touch, clamp } from './common'
import { FRAMES, GOAL, type Pilot, type State } from './game/types'
import type { Input } from './controls'
import type { World } from './view/world'
import { core, clearance } from './view/aim'
import { blocks, canal } from './game/map'

const pad = (v: number) => String(v).padStart(2, '0')
const clock = (t: number) => pad(Math.floor(t / 60)) + ':' + pad(t % 60)
export function board(s: State, me: Pilot) {
  const list = document.createElement('div')
  list.className = 'board'
  list.innerHTML = '<div><span>順位</span><span>機体</span><span>撃破</span><span>被撃破</span></div>'
  ;[...s.pilots]
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    .forEach((q, i) => {
      const row = document.createElement('div')
      if (me.id === q.id) row.className = 'self'
      for (const v of [i + 1, (q.bot ? 'AI  ' : '') + q.name, q.kills, q.deaths]) {
        const text = document.createElement('span')
        text.textContent = String(v)
        row.append(text)
      }
      list.append(row)
    })
  return list
}

export class HUD {
  private ctx: CanvasRenderingContext2D
  private radar: CanvasRenderingContext2D
  private timer: HTMLElement
  private hp: HTMLElement
  private en: HTMLElement
  private hpbar: HTMLElement
  private enbar: HTMLElement
  private assist: HTMLElement
  private announcement: HTMLElement
  private damageFlash: HTMLElement
  private score: HTMLElement
  private notice: HTMLElement
  private report: HTMLElement
  private messageUntil = 0
  private flash = 0
  private confirm = 0
  private lastResult = ''
  private lastReport = ''
  private lastRadar = -1
  private scale = 1
  private x = 0
  private y = 0
  constructor(host: HTMLElement, room: string) {
    host.innerHTML = `
    <canvas id="view"></canvas>
    <div id="hud">
     <canvas id="marks"></canvas><div class="flash"></div>
     <div class="vitals"><div class="rig"><span>${room ? 'ROOM / ' + room : 'SOLO'}</span><strong id="frame"></strong></div>
       <div class="gauge"><b>AP</b><em id="hp"></em><div><i id="hpbar"></i></div></div>
       <div class="gauge energy"><b>EN</b><em id="en"></em><div><i id="enbar"></i></div></div>
     </div>
     <div class="clock"><strong id="timer"></strong><small id="score"></small></div>
     <canvas id="radar" width="256" height="256"></canvas>
     <div id="notice"></div><div id="announce"></div>
     <div id="readout"></div>
     <div id="armory">${
       touch
         ? ''
         : `
       <div>${icon(Crosshair)}<span>連射</span><kbd>左クリック</kbd></div>
       <div id="pulse">${icon(Radius)}<span>パルス</span><kbd>右クリック</kbd></div>
       <div id="slash">${icon(Sword)}<span>斬撃</span><kbd>E</kbd></div>`
     }
     </div>
     <div id="assistMode"></div>
     ${touch ? '' : '<div id="hints"><kbd>WASD</kbd> 移動　 <kbd>SHIFT</kbd> 加速　 <kbd>SPACE</kbd> 上昇　 <kbd>Q</kbd> 照準　 <kbd>ESC</kbd> メニュー</div>'}
    </div>
    <div id="pads"></div><button id="pause" aria-label="メニュー">${icon(Pause)}</button>
    <div id="report" hidden></div><div id="pauseMenu" hidden></div>`
    this.ctx = $<HTMLCanvasElement>('#marks').getContext('2d')!
    this.radar = $<HTMLCanvasElement>('#radar').getContext('2d')!
    this.timer = $('#timer')
    this.hp = $('#hp')
    this.en = $('#en')
    this.hpbar = $('#hpbar')
    this.enbar = $('#enbar')
    this.assist = $('#assistMode')
    this.score = $('#score')
    this.notice = $('#notice')
    this.report = $('#report')
    this.damageFlash = $('.flash')
    this.announcement = $('#announce')
    this.resize()
  }
  resize() {
    this.scale = Math.min(devicePixelRatio, 1.6)
    this.x = innerWidth / 2
    this.y = innerHeight / 2
    this.ctx.canvas.width = innerWidth * this.scale
    this.ctx.canvas.height = innerHeight * this.scale
    this.ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)
  }
  message(t: number, text: string, seconds = 1.8) {
    this.notice.textContent = text
    this.messageUntil = t + seconds
  }
  draw(s: State, p: Pilot, w: World, input: Input, dt: number, lock: string) {
    const m = FRAMES[p.frame]
    $('#frame').textContent = m.name
    this.timer.textContent = clock(Math.ceil(s.left))
    this.hp.textContent = String(p.hp)
    this.hpbar.style.transform = 'scaleX(' + p.hp / m.hp + ')'
    this.hpbar.style.background = p.hp / m.hp < 0.25 ? '#ff4f36' : 'white'
    this.en.textContent = String(Math.floor(p.energy))
    this.enbar.style.transform = 'scaleX(' + p.energy / 100 + ')'
    this.score.textContent = `撃破  ${p.kills} / ${GOAL}`
    this.assist.textContent = lock ? 'LOCKED' : input.assist ? 'AUTO LOCK' : 'MANUAL'
    this.assist.classList.toggle('locked', !!lock)
    $('#readout').textContent =
      `ALT ${Math.round(p.y)} M   /   ${Math.round(Math.hypot(p.vx, p.vy, p.vz) * 3.6)} KM/H`
    for (const [sel, cd, name, energy] of [
      [touch ? '.burst' : '#pulse', p.burstCD, 'パルス', 29],
      [touch ? '.blade' : '#slash', p.bladeCD, '斬撃', 21],
    ] as const) {
      const el = $(sel)
      el.classList.toggle('cool', cd > 0 || p.energy < energy)
      $('span', el).textContent = cd > 0 ? cd.toFixed(1) + 's' : p.energy < energy ? 'EN不足' : name
    }
    this.flash = Math.max(0, this.flash - dt * 2.8)
    this.confirm = Math.max(0, this.confirm - dt)
    for (const e of s.events) {
      if (e.kind === 'hit' && e.target === p.id) this.flash = 0.85
      if (e.kind === 'hit' && e.owner === p.id) this.confirm = 0.13
      if (e.kind === 'down' && e.owner === p.id) this.message(s.t, '敵機撃破  +1')
      if (e.kind === 'collapse' && e.owner === p.id) this.message(s.t, '建物倒壊', 1.2)
    }
    this.damageFlash.style.opacity = String(this.flash)
    this.announcement.textContent =
      p.respawn > 0
        ? '再出撃まで ' + Math.ceil(p.respawn) + ' 秒'
        : p.shield > 0
          ? 'シールド展開中'
          : s.t < 5
            ? '先に8機を撃破せよ'
            : ''
    this.notice.hidden = s.t > this.messageUntil
    this.report.hidden = !s.intermission
    if (s.intermission) {
      const code = s.round + ':' + Math.ceil(s.intermission)
      if (code !== this.lastResult) {
        this.lastResult = code
        const result = s.pilots.every((q) => p.kills > q.kills || p.id === q.id)
          ? 'VICTORY'
          : s.pilots.every((q) => p.kills >= q.kills)
            ? 'DRAW'
            : 'ROUND OVER'
        this.report.innerHTML = `<div><h3>${result}</h3><p>次のラウンドまで ${Math.ceil(s.intermission)} 秒</p></div>`
        this.report.firstElementChild!.append(board(s, p))
      }
    }
    const report = `${s.pilots.filter((q) => !q.bot).length} / ${Object.values(s.damage).filter((d) => d === 1).length}`
    if (report !== this.lastReport) {
      this.lastReport = report
      const [online, fallen] = report.split(' / ')
      $('#hud').dataset.players = online
      $('#hud').dataset.collapsed = fallen
    }
    if (s.t - this.lastRadar > 0.064) {
      this.map(s, p, input.yaw)
      this.lastRadar = s.t
    }
    this.marks(s, p, input, w, lock)
  }
  private map(s: State, p: Pilot, yaw: number) {
    const c = this.radar
    c.resetTransform()
    c.clearRect(0, 0, 256, 256)
    c.save()
    c.translate(128, 128)
    c.fillStyle = '#111b25c4'
    c.beginPath()
    c.arc(0, 0, 127, 0, 7)
    c.fill()
    c.clip()
    c.strokeStyle = '#f1fbff60'
    c.lineWidth = 1.5
    for (const r of [63, 125]) {
      c.beginPath()
      c.arc(0, 0, r, 0, 7)
      c.stroke()
    }
    c.fillStyle = '#d4ffff20'
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(-92, -98)
    c.lineTo(92, -98)
    c.fill()
    c.rotate(-yaw)
    c.scale(0.43, 0.43)
    c.translate(-p.x, -p.z)
    c.fillStyle = '#56d7ff44'
    c.fillRect(-500, canal.z - 15, 1000, 30)
    c.fillStyle = '#e0efff42'
    for (const b of blocks) if (s.damage[b.id] !== 1) c.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d)
    c.strokeStyle = '#fff'
    c.lineWidth = 3
    c.beginPath()
    c.arc(0, 0, 22, 0, 7)
    c.stroke()
    for (const q of s.pilots)
      if (q !== p && q.hp) {
        const k = Math.min(1, 269 / Math.hypot(q.x - p.x, q.z - p.z))
        c.beginPath()
        c.arc(p.x + (q.x - p.x) * k, p.z + (q.z - p.z) * k, 13, 0, 7)
        c.fillStyle = '#ff4028'
        c.fill()
        c.strokeStyle = '#ffcfc8'
        c.stroke()
      }
    c.restore()
    c.beginPath()
    c.moveTo(128, 112)
    c.lineTo(139, 141)
    c.lineTo(128, 135)
    c.lineTo(117, 141)
    c.closePath()
    c.fillStyle = '#8ef9ff'
    c.fill()
  }
  private marks(s: State, p: Pilot, input: Input, w: World, lock: string) {
    const c = this.ctx
    c.clearRect(0, 0, this.x * 2, this.y * 2)
    if (!p.hp || s.intermission) return
    const origin = core(p),
      radius = clamp(Math.min(innerHeight, innerWidth) / 27, 14, 32)
    const x = clamp((w.aim.x + 1) * this.x, radius * 1.7, this.x * 2 - radius * 1.7),
      y = clamp((1 - w.aim.y) * this.y, radius * 1.7, this.y * 2 - radius * 1.7)
    c.save()
    c.translate(x, y)
    c.strokeStyle = this.confirm ? '#ff6b44' : 'white'
    c.lineWidth = 1.5
    c.shadowBlur = 3
    c.shadowColor = '#102031'
    for (let i = 0; i < 4; i++) {
      c.beginPath()
      c.arc(0, 0, radius, 0.14, 1.43)
      c.moveTo(radius - 3, 0)
      c.lineTo(radius + 7, 0)
      c.stroke()
      c.rotate(Math.PI / 2)
    }
    c.fillStyle = 'white'
    c.fillRect(-1.5, -1.5, 3, 3)
    if (this.confirm > 0) {
      c.lineWidth = 3
      c.beginPath()
      c.moveTo(-9, -9)
      c.lineTo(9, 9)
      c.moveTo(-9, 9)
      c.lineTo(9, -9)
      c.stroke()
    }
    c.restore()
    const labels: { x: number; y: number; w: number }[] = []
    for (const q of [...s.pilots].sort(
      (a, b) =>
        Number(b.id === lock) - Number(a.id === lock) ||
        origin.distanceToSquared(a) - origin.distanceToSquared(b),
    ))
      if (q.id !== p.id && q.hp) {
        const point = core(q),
          dir = point.clone().sub(origin),
          d = dir.length()
        const v = point.project(w.camera)
        const on = v.z < 1 && v.z > 0 && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.92
        const active = q.id === lock
        const visible = clearance(origin, dir.normalize(), d, s.damage, s.impacts) >= d - 0.1
        if (!on) {
          const angle = Math.atan2(q.x - p.x, p.z - q.z) - input.yaw
          c.save()
          c.translate(this.x + Math.sin(angle) * this.x * 0.79, this.y - Math.cos(angle) * this.y * 0.65)
          c.rotate(angle)
          c.fillStyle = '#ff482b'
          c.strokeStyle = '#310d07'
          c.lineWidth = 1.4
          c.beginPath()
          c.moveTo(0, -9)
          c.lineTo(8, 6)
          c.lineTo(0, 2)
          c.lineTo(-8, 6)
          c.closePath()
          c.fill()
          c.stroke()
          c.restore()
          continue
        }
        const r = clamp((this.y * 12) / Math.max(1, d), 10, Math.min(80, this.y * 0.26))
        c.save()
        c.translate((1 + v.x) * this.x, (1 - v.y) * this.y)
        c.strokeStyle = active ? '#ff502e' : '#ffa18b'
        c.lineWidth = active ? 2.8 : 1.6
        c.shadowBlur = 3
        c.shadowColor = '#240500'
        if (!visible) {
          c.globalAlpha = 0.75
          c.rotate(Math.PI / 4)
          c.strokeRect(-4, -4, 8, 8)
          c.restore()
          continue
        }
        for (let i = 0; i < 4; i++) {
          c.beginPath()
          c.moveTo(-r * 0.55, -r)
          c.lineTo(-r, -r)
          c.lineTo(-r, -r * 0.55)
          c.stroke()
          c.rotate(Math.PI / 2)
        }
        const text = (q.bot ? 'AI  ' : '') + q.name + '   ' + Math.round(d) + 'm'
        c.font = 'bold ' + (touch ? 10 : 12) + 'px system-ui'
        c.textAlign = 'center'
        const width = clamp(c.measureText(text).width + 12, 74, touch ? 132 : 184)
        const labelX = (1 + v.x) * this.x,
          labelY = (1 - v.y) * this.y - r - 18
        if (labels.some((l) => Math.abs(l.y - labelY) < 24 && Math.abs(l.x - labelX) < (l.w + width) * 0.5)) {
          c.restore()
          continue
        }
        labels.push({ x: labelX, y: labelY, w: width })
        c.fillStyle = '#18171ccc'
        c.fillRect(-width / 2, -r - 29, width, 21)
        c.fillStyle = '#fff'
        c.fillText(text, 0, -r - 15, width - 6)
        c.fillStyle = q.shield ? '#58ddff' : '#ff5438'
        c.fillRect(-width / 2, -r - 9, (width * q.hp) / FRAMES[q.frame].hp, 3)
        c.restore()
      }
  }
}
