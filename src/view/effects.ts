import * as T from 'three'
import type { Fx, Point } from '../game/types'

type Particle = { p: T.Vector3; v: T.Vector3; ttl: number; life: number; size: number; c: T.Color }
type Flash = {
  mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  life: number
  ttl: number
  radius: number
  mode: 'sphere' | 'ring' | 'line' | 'glow'
}
const vector = (p: Point) => new T.Vector3(p.x, p.y, p.z)
const axis = new T.Vector3(0, 0, 1)

export class Effects {
  private particles: Particle[] = []
  private flashes: Flash[] = []
  private spark = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshBasicMaterial({
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
    512,
  )
  private sphere = new T.SphereGeometry(1, 18, 10)
  private ring = new T.RingGeometry(0.96, 1, 64)
  private line = new T.BoxGeometry()
  private plane = new T.PlaneGeometry(2, 2)
  private light: T.CanvasTexture
  private pose = new T.Object3D()
  private color = new T.Color()
  private temp = new T.Vector3()
  constructor(
    private scene: T.Scene,
    private mobile: boolean,
  ) {
    this.spark.count = 0
    this.spark.frustumCulled = false
    scene.add(this.spark)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const g = canvas.getContext('2d')!,
      grad = g.createRadialGradient(48, 48, 0, 48, 48, 48)
    grad.addColorStop(0, 'white')
    grad.addColorStop(0.12, '#ffffffd0')
    grad.addColorStop(0.5, '#ffffff36')
    grad.addColorStop(1, '#ffffff00')
    g.fillStyle = grad
    g.fillRect(0, 0, 96, 96)
    this.light = new T.CanvasTexture(canvas)
  }
  private flash(pos: Point, mode: Flash['mode'], color: number, radius: number, life: number) {
    const geo = { sphere: this.sphere, line: this.line, ring: this.ring, glow: this.plane }[mode]
    const mesh = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({
        transparent: true,
        blending: T.AdditiveBlending,
        color,
        depthWrite: false,
        toneMapped: false,
        side: T.DoubleSide,
        map: mode === 'glow' ? this.light : null,
      }),
    )
    mesh.position.copy(pos)
    if (mode === 'ring') mesh.rotation.x = -Math.PI / 2
    this.scene.add(mesh)
    this.flashes.push({ mesh, radius, life, ttl: life, mode })
    return mesh
  }
  emit(e: Fx, own: boolean) {
    const blue = own ? 0x52ddff : 0xff4526
    const pop = e.kind === 'collapse' || e.kind === 'down'
    if ((e.kind === 'shot' || e.kind === 'blade') && e.from) {
      const dir = vector(e).sub(e.from)
      const origin = vector(e.from)
      if (e.kind === 'shot') {
        const d = Math.hypot(dir.x, dir.z) || 1
        origin.x -= (dir.z * 2.8) / d
        origin.z += (dir.x * 2.8) / d
        origin.y -= 0.7
        dir.subVectors(vector(e), origin)
      }
      const len = dir.length()
      if (len > 0) {
        const mid = origin.clone().lerp(e, 0.5)
        const size = e.kind === 'shot' ? 0.25 : 1.55
        for (const radius of [size, size * 0.34]) {
          const l = this.flash(
            mid,
            'line',
            radius === size ? blue : 0xfff6d8,
            radius,
            e.kind === 'shot' ? 0.155 : 0.27,
          )
          l.scale.set(radius, radius, len)
          l.quaternion.setFromUnitVectors(axis, dir.normalize())
        }
        this.flash(origin, 'glow', blue, 3, 0.15)
      }
      if (!e.target && e.block === undefined && len > 300) return
    }
    if (e.kind === 'burst') {
      this.flash(e, 'ring', blue, 62, 0.55)
      this.flash(e, 'sphere', blue, 62, 0.48)
      this.flash(e, 'glow', blue, 32, 0.44)
    } else if (pop) {
      this.flash(e, 'sphere', 0xff9830, 12, 0.37)
      this.flash(e, 'ring', 0xff8441, 28, 0.57)
      this.flash(e, 'glow', 0xff721a, 27, 0.74)
    } else if (e.kind !== 'dash') {
      this.flash(e, 'glow', e.kind === 'hit' ? 0xff6429 : 0xffbb71, e.kind === 'hit' ? 7 : 4, 0.21)
    }
    const count = (pop ? 75 : e.kind === 'dash' || e.kind === 'burst' ? 21 : 9) * (this.mobile ? 0.55 : 1)
    for (let i = 0; i < count && this.particles.length < this.spark.instanceMatrix.count; i++) {
      const speed = pop ? 32 : 15,
        ttl = (0.36 + Math.random() * 0.65) * (pop ? 1.35 : 0.48)
      const v = new T.Vector3(
        (Math.random() - 0.5) * 2,
        Math.random() * 1.4 - 0.2,
        (Math.random() - 0.5) * 2,
      ).multiplyScalar(speed)
      this.particles.push({
        p: vector(e),
        v,
        ttl,
        life: ttl,
        size: (0.05 + Math.random() * 0.14) * (pop ? 2 : 1),
        c: new T.Color(
          e.kind === 'dash' || e.kind === 'burst' ? blue : Math.random() < 0.4 ? 0xff5011 : 0xffdb73,
        ),
      })
    }
  }
  update(dt: number, camera: T.Camera) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i],
        m = f.mesh
      f.ttl -= dt
      if (f.ttl <= 0) {
        m.removeFromParent()
        m.material.dispose()
        this.flashes.splice(i, 1)
        continue
      }
      const a = f.ttl / f.life
      m.material.opacity = (f.mode === 'sphere' ? 0.18 : 1) * a
      if (f.mode === 'glow') {
        m.quaternion.copy(camera.quaternion)
        m.scale.setScalar(f.radius * (1.3 - a * 0.4))
      } else if (f.mode !== 'line') m.scale.setScalar(f.radius * (1 - a * a))
    }
    let n = 0
    for (const p of this.particles) {
      if ((p.ttl -= dt) <= 0) continue
      p.v.y -= 38 * dt
      p.p.addScaledVector(p.v, dt)
      if (p.p.y < 0) {
        p.p.y = 0.1
        p.v.y *= -0.32
      }
      this.pose.position.copy(p.p)
      this.pose.quaternion.setFromUnitVectors(axis, this.temp.copy(p.v).normalize())
      this.pose.scale.set(p.size, p.size, p.size + p.v.length() * 0.052)
      this.pose.updateMatrix()
      this.spark.setMatrixAt(n, this.pose.matrix)
      this.spark.setColorAt(n, this.color.copy(p.c).multiplyScalar((p.ttl / p.life) * 2.6))
      this.particles[n++] = p
    }
    this.particles.length = this.spark.count = n
    this.spark.instanceMatrix.needsUpdate = true
    if (this.spark.instanceColor) this.spark.instanceColor.needsUpdate = true
  }
  dispose() {
    for (const f of this.flashes) f.mesh.material.dispose()
    this.light.dispose()
    this.sphere.dispose()
    this.line.dispose()
    this.ring.dispose()
    this.plane.dispose()
    this.spark.geometry.dispose()
    this.spark.material.dispose()
    this.spark.dispose()
  }
}
