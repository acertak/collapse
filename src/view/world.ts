import * as T from 'three'
import { Mech } from './mech'
import { City } from './city'
import { Effects } from './effects'
import { clearance, core, forward } from './aim'
import { lowQuality, settings } from '../common'
import type { Pilot, State } from '../game/types'
import { sound } from '../audio'

export class World {
  readonly renderer: T.WebGLRenderer
  readonly camera = new T.PerspectiveCamera(59, 1, 0.45, 3200)
  private scene = new T.Scene()
  private city: City
  private models = new Map<string, Mech>()
  private sun = new T.DirectionalLight(0xffe3c4, 3.05)
  private mobile = lowQuality()
  private effects: Effects
  private shake = 0
  private kick = 0
  private distance = 30
  private sky: T.Texture
  private atmosphere?: T.Mesh<T.SphereGeometry, T.ShaderMaterial>
  private disposed = false
  private ratio = 1
  private qualityTime = 0
  private frames = 0
  private targetFPS = 0
  private time = 0
  private footprint = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 vCoords;
      void main(){vCoords=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 vCoords;
      void main(){float r=length(vCoords-.5);gl_FragColor=vec4(.025,.038,.045,.58*(1.-smoothstep(.025,.5,r)));}`,
    }),
    6,
  )
  private shadowPose = new T.Object3D()
  aim = new T.Vector3()
  constructor(canvas: HTMLCanvasElement) {
    const r = (this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: !this.mobile,
      powerPreference: 'high-performance',
    }))
    r.toneMapping = T.ACESFilmicToneMapping
    r.toneMappingExposure = 1.12
    this.ratio = Math.min(devicePixelRatio, this.mobile ? 1.25 : 1.65)
    this.resize()
    this.scene.background = new T.Color(0xb9c7d2)
    this.scene.fog = new T.FogExp2(0xb9c5cf, 0.00196)
    this.sky = new T.TextureLoader().load('/sky.webp', (t) => {
      if (this.disposed) {
        t.dispose()
        return
      }
      t.mapping = T.EquirectangularReflectionMapping
      t.colorSpace = T.SRGBColorSpace
      const atmosphere = (this.atmosphere = new T.Mesh(
        new T.SphereGeometry(1800, 40, 20),
        new T.ShaderMaterial({
          side: T.BackSide,
          depthWrite: false,
          uniforms: { sky: { value: t } },
          vertexShader: `
          varying vec3 vDirection;
          void main(){
            vDirection=position;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            gl_Position.z=gl_Position.w;
          }`,
          fragmentShader: `
          varying vec3 vDirection;
          uniform sampler2D sky;
          void main(){
            vec3 d=normalize(vDirection);
            vec2 uv=vec2(fract(atan(d.z,d.x)*.15915494+.55),.5+asin(d.y)*.31831);
            vec3 tex=texture2D(sky,uv).rgb;
            float seam=min(uv.x,1.-uv.x);
            if(seam<.045)tex=mix((tex+texture2D(sky,vec2(1.-uv.x,uv.y)).rgb)*.5,tex,smoothstep(0.,.045,seam));
            gl_FragColor=vec4(tex*1.1,1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor.rgb=mix(vec3(.7255,.77255,.81176),gl_FragColor.rgb,smoothstep(-.015,.23,d.y));
          }`,
        }),
      ))
      atmosphere.frustumCulled = false
      atmosphere.renderOrder = 10
      this.scene.add(atmosphere)
      if (!this.mobile) {
        this.scene.environment = t
        this.scene.environmentIntensity = 0.5
      }
    })
    const hemi = new T.HemisphereLight(0xcce1ff, 0x857564, this.mobile ? 1.87 : 1.46)
    const rim = new T.DirectionalLight(0xb0d8ff, 0.73)
    rim.position.set(6, 3, -6)
    this.scene.add(hemi, rim, this.sun, this.sun.target)
    if (!this.mobile) {
      this.sun.castShadow = true
      r.shadowMap.enabled = true
      r.shadowMap.type = T.PCFShadowMap
      const s = this.sun.shadow
      s.mapSize.set(2048, 2048)
      Object.assign(s.camera, { left: -155, right: 155, bottom: -155, top: 155, near: 1, far: 900 })
      s.camera.updateProjectionMatrix()
      s.bias = -0.00012
      s.normalBias = 0.18
      s.radius = 1.5
    }
    this.footprint.frustumCulled = false
    this.scene.add(this.footprint)
    this.city = new City(this.scene, this.mobile)
    this.effects = new Effects(this.scene, this.mobile)
  }
  resize() {
    const w = innerWidth,
      h = innerHeight
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(Math.min(this.ratio, Math.sqrt((this.mobile ? 1.5e6 : 3.7e6) / (w * h))))
    this.renderer.setSize(w, h, false)
  }
  draw(s: State, me: Pilot, dt: number, yaw: number, pitch: number, approach = 0) {
    this.time += dt
    const models = this.models
    for (const [id, model] of models)
      if (!s.pilots.some((p) => p.id === id)) {
        model.dispose()
        models.delete(id)
      }
    this.footprint.count = 0
    for (const p of s.pilots) {
      let model = models.get(p.id)
      if (!model) {
        model = new Mech(p.frame, p !== me, this.mobile)
        models.set(p.id, model)
        this.scene.add(model.root)
      }
      const pilot = p === me ? { ...p, yaw, pitch } : p
      model.update(pilot, dt, this.time)
      model.root.visible = p.hp > 0
      if (p.hp > 0 && Math.abs(p.vy) < 0.01 && p.y < 219 && !p.boost) {
        const pose = this.shadowPose
        pose.position.set(p.x, p.y + 0.15, p.z)
        pose.rotation.y = -p.yaw
        pose.scale.set(10, 1, 6.4)
        pose.updateMatrix()
        this.footprint.setMatrixAt(this.footprint.count++, pose.matrix)
      }
    }
    this.footprint.instanceMatrix.needsUpdate = true
    const pivot = core(me)
    for (const e of s.events) {
      const own = e.owner === me.id,
        hit = e.target === me.id
      const d = pivot.distanceTo(e),
        vol = own || hit ? 1 : 1 / (1 + (d * d) / 5900)
      if (d < 480 || own) this.effects.emit(e, own)
      sound.fx(e, vol)
      if (e.kind === 'hit' && e.target) models.get(e.target)?.action('hit')
      if (e.owner && (e.kind === 'shot' || e.kind === 'blade' || e.kind === 'burst' || e.kind === 'dash'))
        models.get(e.owner)?.action(e.kind)
      if (e.kind === 'shot' && own) this.kick = 0.38
      if (e.kind === 'hit' && hit) this.shake = Math.max(this.shake, 0.28)
      if ((e.kind === 'collapse' || e.kind === 'down' || e.kind === 'burst') && d < 110)
        this.shake = Math.max(this.shake, 1 - d / 110)
    }
    this.shake *= Math.exp(-dt * 4)
    this.kick *= Math.exp(-dt * 16)
    const cam = this.camera,
      dir = forward(yaw, pitch)
    const right = new T.Vector3(Math.cos(yaw), 0, Math.sin(yaw))
    const up = new T.Vector3().crossVectors(right, dir)
    const portrait = cam.aspect < 1
    const length = (portrait ? 32 : 29.5) + (me.boost ? 4 : 0)
    const axis = dir
      .clone()
      .multiplyScalar(-length)
      .addScaledVector(up, portrait ? 8.1 : 6.1)
      .addScaledVector(right, portrait ? 0.5 : 6.6)
    const full = axis.length()
    axis.normalize()
    const safe = clearance(pivot, axis, full + 1, s.damage, s.impacts) - 1
    this.distance = Math.max(
      1.2,
      Math.min(safe, this.distance + (full - this.distance) * (1 - Math.exp(-dt * 7))),
    )
    cam.position.copy(pivot).addScaledVector(axis, this.distance)
    cam.position.y = Math.max(2.3, cam.position.y)
    // If the chase camera is trapped against a wall, move to an unobstructed cockpit view.
    models.get(me.id)!.root.visible = me.hp > 0 && this.distance > 10
    const target = pivot.clone().addScaledVector(dir, 92)
    if (settings.shake) {
      cam.position.addScaledVector(up, this.kick + (Math.random() - 0.5) * this.shake * 1.7)
      cam.position.addScaledVector(right, (Math.random() - 0.5) * this.shake * 1.6)
    }
    const fov = (portrait ? 72 : 58) + (me.boost ? 11 : 0)
    if (approach > 0) {
      // The final part of the descent stays over the open plaza.
      const u = approach * approach * (3 - 2 * approach)
      cam.position.add(new T.Vector3(358 * u * u, 296 * Math.pow(u, 0.75), 710 * u * u))
      target.lerp(new T.Vector3(0, 316, 0), u)
    }
    cam.fov = T.MathUtils.lerp(cam.fov, fov, 1 - Math.exp(-dt * 6))
    if (approach > 0) cam.fov = Math.max(cam.fov, fov + approach * 8)
    ;(this.scene.fog as T.FogExp2).density = 0.0019 - approach * 0.00095
    this.atmosphere?.position.copy(cam.position)
    cam.updateProjectionMatrix()
    cam.lookAt(target)
    cam.updateMatrixWorld()
    this.aim
      .copy(pivot)
      .addScaledVector(dir, clearance(pivot, dir, 320, s.damage, s.impacts))
      .project(cam)
    this.sun.target.position.copy(pivot)
    this.sun.position.copy(pivot).add(new T.Vector3(-147, 275, 198))
    this.city.update(dt, s.damage, cam, s.impacts, s.events)
    this.effects.update(Math.min(dt, 0.06), cam)
    this.qualityTime += dt
    this.frames++
    if (this.qualityTime > 2) {
      this.targetFPS = this.frames / this.qualityTime
      this.frames = 0
      this.qualityTime = 0
      if (settings.quality === 'auto' && this.targetFPS < 34 && this.ratio > 0.83) {
        this.ratio = Math.max(0.82, this.ratio * 0.85)
        this.resize()
      }
    }
    this.renderer.render(this.scene, cam)
    sound.drive(me.hp ? Math.hypot(me.vx, me.vz, me.vy) : 0, me.boost)
  }
  dispose() {
    this.disposed = true
    this.models.forEach((m) => m.dispose())
    this.models.clear()
    this.effects.dispose()
    this.city.dispose()
    this.atmosphere?.geometry.dispose()
    this.atmosphere?.material.dispose()
    this.sky.dispose()
    this.sun.shadow.dispose()
    this.footprint.geometry.dispose()
    this.footprint.material.dispose()
    this.footprint.dispose()
    this.scene.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
