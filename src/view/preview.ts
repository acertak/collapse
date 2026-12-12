import * as T from 'three'
import { lowQuality } from '../common'
import type { Frame, Pilot } from '../game/types'
import { Mech } from './mech'

export class Preview {
  private renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(32, 1, 0.1, 100)
  private model?: Mech
  private spin = -2.62
  private dragging = false
  private pause = 0
  private stamp = performance.now()
  private p: Pilot = {
    id: '',
    bot: false,
    name: '',
    frame: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    hp: 1,
    energy: 100,
    kills: 0,
    deaths: 0,
    respawn: 0,
    shield: 0,
    boost: false,
    burstCD: 0,
    bladeCD: 0,
  }
  constructor(private host: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    const sun = new T.DirectionalLight(0xfff4e2, 3.6)
    sun.position.set(-5, 8, 6)
    const rim = new T.DirectionalLight(0xb4e0ff, 5)
    rim.position.set(5, 6, -5)
    this.scene.add(sun, rim, new T.HemisphereLight(0xe1ecff, 0x98acbd, 2.1))
    const canvas = this.renderer.domElement
    host.replaceChildren(canvas)
    let x = 0
    canvas.onpointerdown = (e) => {
      this.dragging = true
      canvas.setPointerCapture(e.pointerId)
      x = e.clientX
    }
    canvas.onpointermove = (e) => {
      if (this.dragging) {
        this.spin -= (e.clientX - x) * 0.017
        x = e.clientX
      }
    }
    canvas.onlostpointercapture = () => {
      this.dragging = false
      this.pause = 2
    }
    this.renderer.setAnimationLoop(this.render)
  }
  private render = () => {
    const now = performance.now(),
      dt = Math.min(0.06, (now - this.stamp) / 1000)
    this.stamp = now
    const w = this.host.clientWidth,
      h = this.host.clientHeight
    if (!w || !h) return
    if (
      this.renderer.domElement.width !== Math.floor(w * this.renderer.getPixelRatio()) ||
      this.renderer.domElement.height !== Math.floor(h * this.renderer.getPixelRatio())
    ) {
      this.renderer.setSize(w, h, false)
      this.camera.aspect = w / h
      this.camera.updateProjectionMatrix()
    }
    this.camera.position.set(0, 7.2, Math.max(26, 22 / this.camera.aspect))
    this.camera.lookAt(0, 6, 0)
    this.pause -= dt
    if (!this.dragging && this.pause <= 0) this.spin += dt * 0.33
    this.p.yaw = this.spin
    this.model?.update(this.p, dt, now / 1000)
    this.renderer.render(this.scene, this.camera)
  }
  change(frame: Frame) {
    this.model?.dispose()
    this.p.frame = frame
    this.model = new Mech(frame, false, lowQuality())
    this.scene.add(this.model.root)
    this.spin = -2.62
  }
  dispose() {
    this.renderer.setAnimationLoop(null)
    this.model?.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
