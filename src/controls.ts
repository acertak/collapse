import { clamp, settings, touch, $ } from './common'
import { idle, type Controls, type Pilot } from './game/types'
import { icon } from './common'
import { ArrowUpFromLine, ChevronsUp, Crosshair, Radius, Scan, Sword } from 'lucide'

const commands = [
  ['ascend', '上昇', ArrowUpFromLine],
  ['boost', '加速', ChevronsUp],
  ['burst', 'パルス', Radius],
  ['blade', '斬撃', Sword],
  ['fire', '射撃', Crosshair],
  ['lock', '照準', Scan],
] as const
type Key = (typeof commands)[number][0]
export class Input {
  private keys = new Set<string>()
  private touches = new Map<number, Key>()
  private queue = new Set<Key>()
  private joyX = 0
  private joyY = 0
  private stickBoost = false
  private drag = -1
  private stick = -1
  private px = 0
  private py = 0
  private abort = new AbortController()
  private moved = 0
  paused = false
  assist = settings.assist
  yaw = 0
  pitch = 0
  constructor(
    private root: HTMLElement,
    private canvas: HTMLCanvasElement,
    toggle: () => void,
  ) {
    const signal = this.abort.signal
    const buttonArea = $('#pads', root)
    if (touch)
      buttonArea.innerHTML =
        `<div id="stick"><i></i></div>` +
        commands
          .map(
            ([id, txt, svg]) =>
              `<button class="pad ${id}" data-key="${id}" aria-label="${txt}">${icon(svg)}<span>${txt}</span></button>`,
          )
          .join('')
    const look = (dx: number, dy: number, scale: number) => {
      this.yaw += clamp(dx * scale * settings.sensitivity, -0.6, 0.6)
      this.pitch = clamp(this.pitch - dy * scale * settings.sensitivity, -1.23, 1.28)
      this.moved = performance.now()
    }
    const toggleAssist = () => {
      this.assist = !this.assist
    }
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'Escape' || e.code === 'KeyP') {
          if (!e.repeat) toggle()
          return
        }
        if (this.paused) return
        if (e.code === 'KeyQ' && !e.repeat) toggleAssist()
        this.keys.add(e.code)
        if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault()
        if (!e.repeat) {
          if (e.code === 'KeyE') this.queue.add('blade')
          if (e.code === 'KeyK') this.queue.add('burst')
          if (e.code === 'KeyJ') this.queue.add('fire')
        }
      },
      { signal },
    )
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal })
    window.addEventListener('blur', () => this.reset(), { signal })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (this.paused) return
        e.preventDefault()
        const mouse = e.pointerType === 'mouse'
        if (mouse) {
          if (e.button === 0 || e.button === 2) {
            const k = e.button === 2 ? 'burst' : 'fire'
            this.queue.add(k)
            this.touches.set(e.pointerId, k)
          }
          if (!document.pointerLockElement && canvas.requestPointerLock)
            try {
              Promise.resolve(canvas.requestPointerLock()).catch(() => {})
            } catch {}
        }
        if (this.drag < 0) {
          this.drag = e.pointerId
          this.px = e.clientX
          this.py = e.clientY
        }
        if (!document.pointerLockElement) canvas.setPointerCapture(e.pointerId)
      },
      { signal },
    )
    window.addEventListener(
      'mousemove',
      (e) => {
        if (document.pointerLockElement === canvas && !this.paused) look(e.movementX, e.movementY, 0.0026)
      },
      { signal },
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (this.paused || document.pointerLockElement || this.drag !== e.pointerId) return
        look(
          e.clientX - this.px,
          e.clientY - this.py,
          e.pointerType === 'mouse' ? 0.004 : 3.25 / Math.min(innerWidth * 0.86, 660),
        )
        this.px = e.clientX
        this.py = e.clientY
      },
      { signal },
    )
    // Browser pointer lock may consume Escape before a keydown reaches the document.
    document.addEventListener(
      'pointerlockchange',
      () => {
        if (!document.pointerLockElement && !this.paused) {
          this.reset()
          toggle()
        }
      },
      { signal },
    )
    const stick = $('#stick', root)
    const steer = (e: PointerEvent) => {
      const r = stick.getBoundingClientRect(),
        x = e.clientX - r.x - r.width / 2,
        y = e.clientY - r.y - r.height / 2
      const den = Math.max(Math.hypot(x, y), r.width * 0.41)
      this.stickBoost = den > r.width * 0.65
      stick.classList.toggle('overdrive', this.stickBoost)
      this.joyX = x / den
      this.joyY = -y / den
      $('i', stick).style.transform = `translate(${this.joyX * 82}%,${-this.joyY * 82}%)`
    }
    if (touch) {
      stick.onpointerdown = (e) => {
        if (this.stick < 0) {
          this.stick = e.pointerId
          stick.setPointerCapture(e.pointerId)
          steer(e)
        }
      }
      stick.onpointermove = (e) => {
        if (e.pointerId === this.stick) steer(e)
      }
      for (const b of root.querySelectorAll<HTMLElement>('[data-key]')) {
        const key = b.dataset.key as Key
        b.onpointerdown = (e) => {
          e.preventDefault()
          if (key === 'lock') toggleAssist()
          else {
            this.touches.set(e.pointerId, key)
            this.queue.add(key)
          }
          b.classList.add('holding')
          b.setPointerCapture(e.pointerId)
        }
        b.onlostpointercapture = () => b.classList.remove('holding')
      }
    }
    const release = (e: PointerEvent) => {
      this.touches.delete(e.pointerId)
      if (e.pointerId === this.drag) this.drag = -1
      if (e.pointerId === this.stick) {
        this.joyX = this.joyY = 0
        this.stickBoost = false
        this.stick = -1
        stick.classList.remove('overdrive')
        $('i', stick).style.transform = ''
      }
    }
    window.addEventListener('pointerup', release, { signal })
    window.addEventListener('pointercancel', release, { signal })
    window.addEventListener(
      'mousedown',
      (e) => {
        if (e.button === 2 && !this.paused && e.target === canvas) {
          this.keys.add('Mouse2')
          this.queue.add('burst')
        }
      },
      { signal },
    )
    window.addEventListener(
      'mouseup',
      (e) => {
        if (e.button === 2) this.keys.delete('Mouse2')
      },
      { signal },
    )
  }
  reset() {
    this.keys.clear()
    this.touches.clear()
    this.queue.clear()
    this.joyX = this.joyY = 0
    this.stickBoost = false
    this.stick = this.drag = -1
    if (touch) {
      $('#stick', this.root).classList.remove('overdrive')
      $('#stick i', this.root).style.transform = ''
    }
  }
  spawn(p: Pilot) {
    this.yaw = p.yaw
    this.pitch = p.pitch
    this.moved = 0
  }
  private active(k: Key) {
    return this.queue.has(k) || [...this.touches.values()].includes(k)
  }
  sample(dt: number): Controls {
    const c = idle()
    c.yaw = this.yaw
    c.pitch = this.pitch
    if (this.paused) return c
    const keys = this.keys
    const axis = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b))
    c.move = clamp(axis('KeyW', 'KeyS') + this.joyY, -1, 1)
    c.strafe = clamp(axis('KeyD', 'KeyA') + this.joyX, -1, 1)
    c.yaw = this.yaw += axis('ArrowRight', 'ArrowLeft') * dt * 2.5
    c.pitch = this.pitch = clamp(this.pitch + axis('ArrowUp', 'ArrowDown') * dt * 1.55, -1.23, 1.28)
    c.boost = this.stickBoost || keys.has('ShiftLeft') || keys.has('ShiftRight') || this.active('boost')
    c.ascend = keys.has('Space') || this.active('ascend')
    c.fire = keys.has('KeyJ') || this.active('fire')
    c.burst = keys.has('KeyK') || keys.has('Mouse2') || this.active('burst')
    c.blade = keys.has('KeyE') || this.active('blade')
    this.queue.clear()
    return c
  }
  track(c: Controls, me: Pilot, target: Pilot, dt: number) {
    c.lock = target.id
    if (performance.now() - this.moved < 140 || this.paused || (!touch && !c.fire && !c.blade)) return
    const dx = target.x - me.x,
      dy = target.y - me.y,
      dz = target.z - me.z
    const d = Math.atan2(dx, -dz) - this.yaw
    const ease = 1 - Math.exp(-(c.fire ? 9 : 5) * dt)
    c.yaw = this.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * ease
    c.pitch = this.pitch += (Math.atan2(dy, Math.hypot(dx, dz)) - this.pitch) * ease
  }
  dispose() {
    this.abort.abort()
    if (document.pointerLockElement === this.canvas) document.exitPointerLock()
  }
}
