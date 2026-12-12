import * as THREE from 'three'
import { FRAMES, type Frame, type Pilot } from '../game/types'
import { acquireMechModel, proportions, releaseMechModel, type Proportions } from './mech-geometry'

type Action = 'shot' | 'burst' | 'blade' | 'hit' | 'dash'
type Model = ReturnType<typeof acquireMechModel>

const TAU = Math.PI * 2
const { clamp, lerp, smoothstep } = THREE.MathUtils
const actionDuration = { shot: 0.18, burst: 0.32, blade: 0.52, hit: 0.27, dash: 0.38 } satisfies Record<
  Action,
  number
>
const actions = Object.keys(actionDuration) as Action[]
const stepRate = [1.65, 1.93, 1.32]
const bladeReach = [5.8, 5.3, 6.1]

function joint(parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const pivot = new THREE.Group()
  pivot.position.set(x, y, z)
  parent.add(pivot)
  return pivot
}

function mesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  armored = false,
) {
  const detail = new THREE.Mesh(geometry, material)
  detail.castShadow = armored
  parent.add(detail)
  return detail
}

function makeLeg(root: THREE.Group, side: number, p: Proportions, model: Model) {
  const hip = joint(root, side * p.spread, p.hip)
  const knee = joint(hip, 0, -p.thigh)
  const ankle = joint(knee, 0, -p.shin)
  hip.rotation.order = 'ZXY'
  ankle.rotation.order = 'XZY'
  const { thigh, shin, foot } = model.geometry
  const { armor } = model.materials
  mesh(hip, thigh, armor, true)
  mesh(knee, shin, armor, true)
  mesh(ankle, foot, armor, true)
  return { hip, knee, ankle }
}

function makeArm(body: THREE.Group, side: number, p: Proportions, model: Model) {
  const wear = model.sides[side < 0 ? 0 : 1]
  const shoulder = joint(body, side * 2.16 * p.width, 3.23)
  const upper = joint(shoulder)
  const lower = joint(upper, 0, -1.46)
  upper.rotation.order = 'YXZ'
  mesh(shoulder, wear.shoulder, model.materials.armor, true)
  mesh(upper, wear.arm, model.materials.armor, true)
  mesh(lower, wear.forearm, model.materials.armor, true)
  return { shoulder, upper, lower }
}

/** Solve the knee in the fore-aft plane, then roll the leg toward its foot target. */
function placeFoot(
  leg: ReturnType<typeof makeLeg>,
  p: Proportions,
  hipHeight: number,
  footX: number,
  footY: number,
  footZ: number,
  footPitch: number,
) {
  const drop = hipHeight - p.ankle - footY
  const planarDrop = Math.hypot(drop, footX)
  const reach = clamp(Math.hypot(planarDrop, footZ), 0.2, p.thigh + p.shin - 0.015)
  const kneeAngle = -Math.acos(
    clamp((reach * reach - p.thigh * p.thigh - p.shin * p.shin) / (2 * p.thigh * p.shin), -1, 1),
  )
  const hipAngle =
    Math.atan2(-footZ, planarDrop) -
    Math.atan2(p.shin * Math.sin(kneeAngle), p.thigh + p.shin * Math.cos(kneeAngle))
  const roll = Math.atan2(footX, drop)
  leg.hip.position.y = hipHeight
  leg.hip.rotation.set(hipAngle, 0, roll)
  leg.knee.rotation.x = kneeAngle
  leg.ankle.rotation.set(footPitch - hipAngle - kneeAngle, 0, -roll)
}

export class Mech {
  readonly root = new THREE.Group()

  private readonly frame: Frame
  private readonly p: Proportions
  private readonly model: Model
  private readonly body: THREE.Group
  private readonly head: THREE.Group
  private readonly legs: [ReturnType<typeof makeLeg>, ReturnType<typeof makeLeg>]
  private readonly left: ReturnType<typeof makeArm>
  private readonly right: ReturnType<typeof makeArm>
  private readonly rifle: THREE.Group
  private readonly jets: [THREE.Mesh, THREE.Mesh]
  private readonly blade: THREE.Mesh
  private readonly muzzle: THREE.Mesh
  private readonly timers: Record<Action, number> = { shot: 0, burst: 0, blade: 0, hit: 0, dash: 0 }

  private gait = 0
  private pace = 0
  private forward = 0
  private strafe = 0
  private flight = 0
  private thrust = 0
  private landing = 0
  private airborne = false
  private disposed = false

  constructor(frame: Frame, enemy: boolean, mobile: boolean) {
    this.frame = frame
    this.p = proportions[frame]
    this.model = acquireMechModel(frame, enemy, mobile)
    const p = this.p
    const { geometry, materials } = this.model
    this.root.name = FRAMES[frame].name
    this.body = joint(this.root, 0, p.hip)
    this.head = joint(this.body, 0, 4.68 + p.head, -0.05)
    mesh(this.body, geometry.torso, materials.armor, true)
    mesh(this.head, geometry.head, materials.armor, true)
    this.left = makeArm(this.body, -1, p, this.model)
    this.right = makeArm(this.body, 1, p, this.model)
    this.legs = [makeLeg(this.root, -1, p, this.model), makeLeg(this.root, 1, p, this.model)]
    placeFoot(this.legs[0], p, p.hip, -0.04, 0, 0.12, 0)
    placeFoot(this.legs[1], p, p.hip, 0.04, 0, -0.12, 0)

    this.rifle = joint(this.right.lower, 0, -1.3, 0.08)
    mesh(this.rifle, geometry.rifle, materials.armor, true)
    this.muzzle = mesh(this.rifle, geometry.exhaust, materials.exhaust)
    this.muzzle.position.set(0.1, 0.12, -2.72)
    this.muzzle.rotation.y = Math.PI
    this.muzzle.visible = false

    this.blade = mesh(this.left.lower, geometry.blade, materials.blade)
    this.blade.position.set(-0.5 * p.width, -1.86, 0.09)
    this.blade.visible = false

    const jet = (side: number) => {
      const exhaust = mesh(this.body, geometry.exhaust, materials.exhaust)
      exhaust.position.set(side * p.engineX, p.engineY, p.engineZ + 0.07)
      exhaust.rotation.y = side * (frame === 1 ? 0.13 : 0.055)
      exhaust.visible = false
      return exhaust
    }
    this.jets = [jet(-1), jet(1)]
  }

  action(kind: Action): void {
    if (this.disposed) return
    this.timers[kind] = actionDuration[kind]
  }

  update(pilot: Pilot, dt: number, time: number): void {
    if (this.disposed) return
    this.root.position.set(pilot.x, pilot.y, pilot.z)
    this.root.rotation.y = -pilot.yaw
    this.root.visible = pilot.respawn <= 0
    if (!this.root.visible) {
      for (const action of actions) this.timers[action] = 0
      this.pace = this.forward = this.strafe = this.flight = this.thrust = this.landing = 0
      this.airborne = false
      return
    }

    const delta = Math.max(0, dt)
    const damp = 1 - Math.exp(-delta * 11)
    const sin = Math.sin(pilot.yaw)
    const cos = Math.cos(pilot.yaw)
    const speed = Math.hypot(pilot.vx, pilot.vz)
    const referenceSpeed = FRAMES[this.frame].speed
    const forward = (pilot.vx * sin - pilot.vz * cos) / referenceSpeed
    const strafe = (pilot.vx * cos + pilot.vz * sin) / referenceSpeed
    this.forward = lerp(this.forward, clamp(forward, -1.4, 1.4), damp)
    this.strafe = lerp(this.strafe, clamp(strafe, -1.4, 1.4), damp)
    this.pace = lerp(this.pace, clamp(speed / referenceSpeed, 0, 1), damp)

    const airborne = pilot.boost || Math.abs(pilot.vy) > 2.6
    if (this.airborne && !airborne && this.flight > 0.38) this.landing = 1
    this.airborne = airborne
    this.flight = lerp(this.flight, Number(airborne), damp)
    this.thrust = lerp(this.thrust, Number(pilot.boost), damp)
    this.landing *= Math.exp(-9 * delta)
    this.gait =
      (this.gait +
        Math.min(delta, 0.1) * TAU * (0.84 + this.pace * stepRate[this.frame]) * (1 - this.flight * 0.76)) %
      TAU

    const shot = this.timers.shot / actionDuration.shot
    const burst = this.timers.burst / actionDuration.burst
    const blade = this.timers.blade / actionDuration.blade
    const hit = this.timers.hit / actionDuration.hit
    const dash = this.timers.dash / actionDuration.dash
    for (const action of actions) {
      this.timers[action] = Math.max(0, this.timers[action] - delta)
    }

    const run = this.pace * (1 - this.flight)
    const bob = Math.cos(this.gait * 2)
    const weight = Math.sin(this.gait) * run
    const idle = Math.sin(time * 2.38) * (1 - this.pace) * (1 - this.flight)
    const recoil = Math.max(shot ** 3 * 0.29, burst ** 2 * 0.56)
    const impact = Math.sin(hit * Math.PI * 2.5) * hit
    const slashPhase = 1 - blade
    const wind = smoothstep(slashPhase, 0, 0.2)
    const swing = smoothstep(slashPhase, 0.2, 0.61)
    const recover = 1 - smoothstep(slashPhase, 0.65, 1)
    const slash = (wind - swing * 1.92) * recover

    const hipHeight = this.p.hip - run * (0.24 + bob * 0.095) - this.landing * 0.45 - this.flight * 0.14
    this.body.position.set(weight * 0.065, hipHeight + idle * 0.028, this.landing * 0.05)
    this.body.rotation.set(
      -0.036 -
        this.forward * 0.14 -
        this.thrust * 0.2 -
        dash * 0.14 +
        pilot.pitch * this.flight * 0.35 +
        recoil * 0.22 +
        impact * 0.12,
      weight * 0.07 + slash * 0.28,
      -this.strafe * (0.16 + this.thrust * 0.11) - weight * 0.048 - impact * 0.09 + slash * 0.09,
    )
    this.head.rotation.set(
      clamp(pilot.pitch * 0.55 - this.body.rotation.x * 0.42, -0.4, 0.42),
      -this.body.rotation.y * 0.65,
      -this.body.rotation.z * 0.32,
    )

    this.poseLegs(hipHeight, run, time)
    this.poseArms(weight, recoil, clamp(pilot.pitch, -0.7, 0.7), slash, wind * recover, swing)
    this.poseEffects(shot, burst, blade, dash, time)
  }

  private poseLegs(hipHeight: number, run: number, time: number) {
    const liftHeight = this.frame === 1 ? 1.01 : this.frame === 2 ? 0.69 : 0.84
    const moveScale = Math.max(0.35, Math.hypot(this.forward, this.strafe))
    for (let i = 0; i < this.legs.length; i++) {
      const side = i * 2 - 1
      const phase = this.gait + i * Math.PI
      const float = Math.sin(phase)
      const swing = Math.cos(phase)
      const groundX = side * 0.04 - (swing * run * 0.78 * this.strafe) / moveScale
      const groundZ = -side * 0.12 + (swing * run * 1.69 * this.forward) / moveScale
      const groundY = Math.max(0, float) ** 1.35 * run * liftHeight
      const airX = side * (0.15 + this.thrust * 0.11) - this.strafe * 0.49
      const airY = 0.6 + i * 0.33 + this.thrust * 0.34 + Math.sin(time * 3.4 + i * 1.9) * 0.1
      const airZ = 0.21 + this.forward * 0.56 + this.thrust * 0.39 + side * 0.26
      placeFoot(
        this.legs[i],
        this.p,
        hipHeight,
        lerp(groundX, airX, this.flight),
        lerp(groundY, airY, this.flight),
        lerp(groundZ, airZ, this.flight),
        lerp(-groundY * swing * 0.31, -0.2 - this.thrust * 0.37, this.flight),
      )
    }
  }

  private poseArms(
    weight: number,
    recoil: number,
    pitch: number,
    slash: number,
    ready: number,
    swing: number,
  ) {
    this.left.shoulder.rotation.z = -weight * 0.065 - ready * 0.095
    this.left.shoulder.rotation.x = -weight * 0.06
    this.right.shoulder.rotation.z = -weight * 0.065 + recoil * 0.19
    this.right.shoulder.rotation.x = weight * 0.071 - recoil * 0.19
    this.left.upper.rotation.set(
      0.025 + weight * 0.46 - this.thrust * 0.38 + ready * (0.6 + swing * 0.44),
      -0.04 + slash * 0.98,
      -0.12 - this.flight * 0.27 - ready * 1.01 + swing * ready * 0.53,
    )
    this.left.lower.rotation.x = 0.29 + ready * (1.18 - swing * 0.9)
    this.right.upper.rotation.set(
      0.42 - weight * 0.24 - this.thrust * 0.23 + recoil * 0.3 + pitch * 0.36,
      0.08 + recoil * 0.09,
      0.16 + this.flight * 0.11 + recoil * 0.13,
    )
    this.right.lower.rotation.x = 0.32 + pitch * 0.21 + recoil * 0.23
    this.rifle.rotation.x =
      0.06 +
      pitch * 0.72 -
      this.body.rotation.x -
      this.right.shoulder.rotation.x -
      this.right.upper.rotation.x -
      this.right.lower.rotation.x
    this.rifle.rotation.y = -this.right.upper.rotation.y - this.body.rotation.y * 0.7
    this.rifle.position.z = 0.08 + recoil * 0.29
  }

  private poseEffects(shot: number, burst: number, blade: number, dash: number, time: number) {
    const drive = Math.max(this.thrust, dash * 0.88)
    const jetsOn = drive > 0.045
    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i]
      jet.visible = jetsOn
      if (!jetsOn) continue
      const flicker = 0.94 + 0.08 * Math.sin(time * 73 + 2.74 * i) + 0.06 * Math.sin(time * 112 - i)
      const flare = this.p.nozzle * (0.64 + drive * 0.69)
      jet.rotation.x = 0.18 + (0.2 + Math.max(0, -this.forward) * 0.32) * drive
      jet.scale.set(flare, flare, flicker * drive * (2.1 + Math.abs(this.forward) * 3.9 + dash * 1.8))
    }

    const flash = Math.max(smoothstep(shot, 0.32, 0.9), smoothstep(burst, 0.16, 0.81))
    this.muzzle.visible = flash > 0.02
    if (this.muzzle.visible) {
      const core = (0.22 + flash * 0.58 + burst * 0.72) * (0.9 + 0.1 * Math.cos(time * 104))
      this.muzzle.scale.set(core, core, 0.5 + flash * 1.7 + burst * 2.05)
    }
    const phase = 1 - blade
    const edge = smoothstep(phase, 0.07, 0.25) * (1 - smoothstep(phase, 0.7, 0.96))
    this.blade.visible = edge > 0.025
    if (this.blade.visible) {
      this.blade.scale.set(1.15, edge * bladeReach[this.frame], 1.05 + edge * 0.25)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.root.removeFromParent()
    this.root.clear()
    releaseMechModel(this.model)
  }
}
