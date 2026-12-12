import { settings } from './common'
import type { Fx } from './game/types'

class Sound {
  ctx?: AudioContext
  main?: GainNode
  noise?: AudioBuffer
  private engine?: GainNode
  private tone?: OscillatorNode
  private last = new Map<string, number>()
  enable() {
    if (!window.AudioContext) return
    if (!this.ctx) {
      const a = (this.ctx = new AudioContext())
      this.main = a.createGain()
      const limit = a.createDynamicsCompressor()
      this.main.connect(limit).connect(a.destination)
      this.noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate)
      const d = this.noise.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      this.update()
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }
  update() {
    if (this.main && this.ctx)
      this.main.gain.setTargetAtTime(settings.volume / 100, this.ctx.currentTime, 0.03)
  }
  private play(
    freq: number,
    end: number,
    dur: number,
    volume: number,
    mode: OscillatorType | 'noise' = 'sine',
    delay = 0,
  ) {
    const a = this.ctx
    if (!a || !this.main || !settings.volume || volume < 0.001) return
    const t = a.currentTime + delay
    const g = a.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(volume, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    g.connect(this.main)
    if (mode === 'noise') {
      const f = a.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.setValueAtTime(freq, t)
      f.frequency.exponentialRampToValueAtTime(end, t + dur)
      const s = a.createBufferSource()
      s.buffer = this.noise!
      s.connect(f).connect(g)
      s.start(t)
      s.stop(t + dur)
    } else {
      const s = a.createOscillator()
      s.type = mode
      s.frequency.setValueAtTime(freq, t)
      s.frequency.exponentialRampToValueAtTime(end, t + dur)
      s.connect(g)
      s.start(t)
      s.stop(t + dur)
    }
  }
  click() {
    this.play(1150, 740, 0.07, 0.08, 'triangle')
    this.play(225, 110, 0.1, 0.12)
  }
  confirm() {
    this.play(1060, 1400, 0.12, 0.09)
    this.play(1740, 1750, 0.22, 0.05, 'sine', 0.08)
    this.play(122, 42, 0.44, 0.19)
  }
  boot() {
    this.play(55, 138, 1.2, 0.18, 'triangle')
    this.play(1800, 280, 1.25, 0.35, 'noise')
    ;[330, 495, 660].forEach((n, i) => this.play(n, n, 0.35, 0.06, 'sine', i * 0.115))
  }
  drive(speed: number, boost: boolean) {
    const a = this.ctx
    if (!a || !this.main) return
    if (!this.engine) {
      this.engine = a.createGain()
      this.engine.gain.value = 0
      this.tone = a.createOscillator()
      this.tone.type = 'triangle'
      this.tone.connect(this.engine).connect(this.main)
      this.tone.start()
    }
    this.engine.gain.setTargetAtTime(boost ? 0.145 : speed > 0 ? 0.045 : 0, a.currentTime, 0.12)
    this.tone!.frequency.setTargetAtTime(39 + speed * 0.55, a.currentTime, 0.1)
  }
  fx(e: Fx, v: number) {
    if (!this.ctx || v < 0.03) return
    const t = this.ctx.currentTime
    if (t - (this.last.get(e.kind) ?? -1) < 0.046) return
    this.last.set(e.kind, t)
    switch (e.kind) {
      case 'shot':
        this.play(1250, 90, 0.2, 0.2 * v, 'triangle')
        this.play(2500, 280, 0.16, 0.3 * v, 'noise')
        this.play(160, 47, 0.17, v * 0.3)
        break
      case 'blade':
        this.play(240, 1710, 0.32, v * 0.18, 'triangle')
        this.play(7400, 350, 0.48, v * 0.5, 'noise')
        break
      case 'dash':
        this.play(3400, 180, 0.57, v * 0.62, 'noise')
        this.play(110, 42, 0.45, v * 0.22)
        break
      case 'hit':
        this.play(3200, 1200, 0.12, v * 0.15, 'triangle')
        this.play(5200, 120, 0.35, v * 0.29, 'noise')
        break
      case 'crack':
        this.play(4000, 210, 0.4, v * 0.32, 'noise')
        break
      default: {
        const len = e.kind === 'collapse' ? 1.85 : e.kind === 'down' ? 1.1 : 0.65
        this.play(146, 27, len, v * 0.65)
        this.play(5400, 90, len, v * 0.86, 'noise')
        this.play(420, 80, len, v * 1.12, 'noise', 0.12)
        if (e.kind === 'collapse')
          for (let i = 1; i < 8; i++)
            this.play(1200 + Math.random() * 2800, 110, 0.55, 0.43 * v, 'noise', i * 0.13)
      }
    }
  }
}
export const sound = new Sound()
