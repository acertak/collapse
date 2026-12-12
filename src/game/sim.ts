import { packImpact, afterCuts, MAX_CUTS, unpackImpact, type Cuts } from './impacts'
import { blocks, TOWER_RADIUS } from './map'
import { DURATION, FRAMES, GOAL, LIMIT, idle } from './types'
import type { Block, Controls, Frame, Fx, Pilot, Point, State } from './types'

export const MAX_PLAYERS = 6

const BOT_NAMES = ['嵐 / ARASHI', '霧 / KIRI', '雷 / IKAZUCHI'] as const
const SPAWNS = [
  [0, 149],
  [-68, -125],
  [178, 155],
  [-161, 155],
  [66, -224],
  [-161, -125],
  [287, -49],
  [-278, 155],
  [66, 255],
  [-68, 255],
  [178, -125],
  [0, 62],
] as const
const RADIUS = 3.4
const HEIGHT = 12
const BODY = 7.8
const CEILING = 220
const SHOT_RANGE = 320
const BURST_RADIUS = 62
const BLADE_RANGE = 34
const INTERMISSION = 7
const TICK = 1 / 60
const EPSILON = 1e-8
const TAU = 2 * Math.PI

const CELL = 64
const columns = Math.ceil((LIMIT * 2) / CELL) + 4
const cells = new Map<number, Block[]>()
const cellKey = (x: number, z: number) => x + z * columns

for (const block of blocks) {
  for (
    let z = Math.floor((block.z - block.d / 2) / CELL);
    z <= Math.floor((block.z + block.d / 2) / CELL);
    z++
  ) {
    for (
      let x = Math.floor((block.x - block.w / 2) / CELL);
      x <= Math.floor((block.x + block.w / 2) / CELL);
      x++
    ) {
      const key = cellKey(x, z)
      const list = cells.get(key)
      if (list) list.push(block)
      else cells.set(key, [block])
    }
  }
}

function nearby(x0: number, z0: number, x1: number, z1: number): Set<Block> {
  const result = new Set<Block>()
  for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (const block of cells.get(cellKey(x, z)) ?? []) result.add(block)
    }
  }
  return result
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const countdown = (value: number, dt: number) => (value <= dt + EPSILON ? 0 : value - dt)
const at = (p: Point, offset = 0): Point => ({ x: p.x, y: p.y + offset, z: p.z })

function delta(a: Point, b: Point): Point {
  return { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
}

function along(origin: Point, direction: Point, distance: number): Point {
  return {
    x: origin.x + direction.x * distance,
    y: origin.y + direction.y * distance,
    z: origin.z + direction.z * distance,
  }
}

function overlaps(block: Block, x: number, z: number): boolean {
  const dx = Math.max(0, Math.abs(x - block.x) - block.w / 2)
  const dz = Math.max(0, Math.abs(z - block.z) - block.d / 2)
  return dx * dx + dz * dz < RADIUS * RADIUS
}

function rayBox(
  origin: Point,
  direction: Point,
  base: Point,
  w: number,
  h: number,
  d: number,
  range: number,
): number {
  let enter = 0
  let exit = range
  for (const axis of ['x', 'y', 'z'] as const) {
    const half = axis === 'x' ? w / 2 : axis === 'z' ? d / 2 : 0
    const low = base[axis] - half - origin[axis]
    const high = base[axis] + (axis === 'y' ? h : half) - origin[axis]
    const speed = direction[axis]
    if (Math.abs(speed) < EPSILON) {
      if (low > 0 || high < 0) return Infinity
      continue
    }
    enter = Math.max(enter, Math.min(low / speed, high / speed))
    exit = Math.min(exit, Math.max(low / speed, high / speed))
    if (enter > exit) return Infinity
  }
  return enter
}

function rayTower(origin: Point, direction: Point): number {
  const a = direction.x ** 2 + direction.z ** 2
  const b = origin.x * direction.x + origin.z * direction.z
  const c = origin.x ** 2 + origin.z ** 2 - TOWER_RADIUS ** 2
  if (c < 0) return 0
  if (a < EPSILON || b >= 0 || b * b < a * c) return Infinity
  return (-b - Math.sqrt(b * b - a * c)) / a
}

export function parseControls(value: unknown): Controls | undefined {
  if (!value || typeof value !== 'object') return
  const { move, strafe, yaw, pitch, boost, ascend, fire, burst, blade, lock } = value as Partial<Controls>
  if (
    typeof move !== 'number' ||
    !Number.isFinite(move) ||
    typeof strafe !== 'number' ||
    !Number.isFinite(strafe) ||
    typeof yaw !== 'number' ||
    !Number.isFinite(yaw) ||
    typeof pitch !== 'number' ||
    !Number.isFinite(pitch) ||
    typeof boost !== 'boolean' ||
    typeof ascend !== 'boolean' ||
    typeof fire !== 'boolean' ||
    typeof burst !== 'boolean' ||
    typeof blade !== 'boolean' ||
    typeof lock !== 'string' ||
    lock.length > 64
  )
    return

  const wrapped = yaw % TAU
  return {
    move: clamp(move, -1, 1),
    strafe: clamp(strafe, -1, 1),
    yaw: wrapped > Math.PI ? wrapped - TAU : wrapped < -Math.PI ? wrapped + TAU : wrapped,
    pitch: clamp(pitch, -Math.PI / 2, Math.PI / 2),
    boost,
    ascend,
    fire,
    burst,
    blade,
    lock,
  }
}

type Combatant = {
  pilot: Pilot
  controls: Controls
  shotCD: number
  burstQueued: boolean
  bladeQueued: boolean
  exhausted: boolean
  think: number
  phase: number
}

type Hit = { distance: number; block?: Block; target?: Combatant }

export class Arena {
  private actors = new Map<string, Combatant>()
  private impacts: Cuts = {}
  private damage: Record<number, number> = {}
  private events: Fx[] = []
  private round = 1
  private t = 0
  private left = DURATION
  private intermission = 0
  private spawnIndex = 0

  add(id: string, name: string, frame: Frame): void {
    const existing = this.actors.get(id)
    if (existing && !existing.pilot.bot) return
    const bots = [...this.actors.values()].filter(({ pilot }) => pilot.bot)
    if (this.actors.size - bots.length >= MAX_PLAYERS) return
    if (existing) this.actors.delete(id)
    else if (this.actors.size >= MAX_PLAYERS) this.actors.delete(bots[bots.length - 1].pilot.id)
    this.create(id, name, frame, false)
    this.fillBots()
  }

  remove(id: string): void {
    if (!this.actors.delete(id)) return
    if ([...this.actors.values()].some(({ pilot }) => !pilot.bot)) {
      this.fillBots()
      return
    }
    this.actors.clear()
    this.round = 1
    this.t = 0
    this.resetRound()
  }

  input(id: string, c: Controls): void {
    const actor = this.actors.get(id)
    if (!actor || actor.pilot.bot) return
    const controls = parseControls(c)
    if (!controls) return
    actor.controls = controls
    if (actor.pilot.hp > 0 && this.intermission === 0) {
      actor.burstQueued ||= controls.burst
      actor.bladeQueued ||= controls.blade
    }
  }

  step(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0 || this.actors.size === 0) return
    let remaining = dt
    while (remaining > EPSILON) {
      if (this.intermission > 0) {
        const slice = Math.min(remaining, this.intermission)
        this.t += slice
        remaining -= slice
        this.intermission = countdown(this.intermission, slice)
        if (this.intermission === 0) {
          this.round++
          this.resetRound()
        }
        continue
      }

      const slice = Math.min(remaining, TICK, this.left)
      remaining -= slice
      this.t += slice
      this.left = countdown(this.left, slice)

      for (const actor of this.actors.values()) this.advance(actor, slice)
      let goalReached = false
      for (const actor of this.actors.values()) {
        if (actor.pilot.hp <= 0) continue
        this.attack(actor)
        if (actor.pilot.kills >= GOAL) {
          goalReached = true
          break
        }
      }
      if (this.left === 0 || goalReached) {
        this.intermission = INTERMISSION
        for (const { pilot } of this.actors.values()) {
          pilot.vx = pilot.vy = pilot.vz = 0
          pilot.boost = false
        }
      }
    }
  }

  snapshot(): State {
    const events = this.events
    this.events = []
    return {
      round: this.round,
      t: this.t,
      left: this.left,
      intermission: this.intermission,
      pilots: [...this.actors.values()].map(({ pilot }) => ({ ...pilot })),
      damage: { ...this.damage },
      impacts: { ...this.impacts },
      events,
    }
  }

  private create(id: string, name: string, frame: Frame, bot: boolean): void {
    const pilot: Pilot = {
      id,
      name,
      frame,
      bot,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      hp: 0,
      energy: 100,
      kills: 0,
      deaths: 0,
      respawn: 0,
      shield: 0,
      boost: false,
      burstCD: 0,
      bladeCD: 0,
    }
    const actor: Combatant = {
      pilot,
      controls: idle(),
      shotCD: 0,
      burstQueued: false,
      bladeQueued: false,
      exhausted: false,
      think: 0,
      phase: this.spawnIndex * 2.399,
    }
    this.spawn(actor)
    this.actors.set(id, actor)
  }

  private fillBots(): void {
    let bots = 0
    for (const { pilot } of this.actors.values()) if (pilot.bot) bots++
    for (let i = 0; this.actors.size < MAX_PLAYERS && bots < BOT_NAMES.length; i++) {
      const id = 'bot-' + i
      if (this.actors.has(id)) continue
      this.create(id, BOT_NAMES[i % BOT_NAMES.length], (i % FRAMES.length) as Frame, true)
      bots++
    }
  }

  private resetRound(): void {
    this.left = DURATION
    this.intermission = 0
    this.spawnIndex = 0
    this.damage = {}
    this.impacts = {}
    this.events = []
    for (const { pilot } of this.actors.values()) pilot.hp = pilot.kills = pilot.deaths = 0
    for (const actor of this.actors.values()) this.spawn(actor)
  }

  private spawn(actor: Combatant): void {
    const p = actor.pilot
    let x = 0
    let z = 149
    for (let i = 0; i < SPAWNS.length; i++) {
      const point = SPAWNS[this.spawnIndex++ % SPAWNS.length]
      if (this.wall(point[0], 0, point[1])) continue
      x = point[0]
      z = point[1]
      if (
        ![...this.actors.values()].some(
          ({ pilot }) => pilot !== p && pilot.hp > 0 && Math.hypot(x - pilot.x, z - pilot.z) < 35,
        )
      )
        break
    }
    Object.assign(p, {
      x,
      y: 0,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.atan2(-x, z),
      pitch: 0.06,
      hp: FRAMES[p.frame].hp,
      energy: 100,
      respawn: 0,
      shield: 2,
      boost: false,
      burstCD: 0,
      bladeCD: 0,
    })
    actor.controls = { ...idle(), yaw: p.yaw, pitch: p.pitch }
    actor.shotCD = actor.think = 0
    actor.burstQueued = actor.bladeQueued = actor.exhausted = false
  }

  private gone(block: Block): boolean {
    return this.damage[block.id] === 1
  }

  private wall(x: number, y: number, z: number): boolean {
    if (x * x + z * z < (TOWER_RADIUS + RADIUS) ** 2) return true
    for (const block of nearby(x - RADIUS, z - RADIUS, x + RADIUS, z + RADIUS)) {
      if (y < block.h && !this.gone(block) && overlaps(block, x, z)) return true
    }
    return false
  }

  private landing(p: Pilot, nextY: number): number {
    let surface = 0
    for (const block of nearby(p.x - RADIUS, p.z - RADIUS, p.x + RADIUS, p.z + RADIUS)) {
      if (
        block.h > surface &&
        block.h <= p.y &&
        block.h >= nextY &&
        !this.gone(block) &&
        overlaps(block, p.x, p.z)
      )
        surface = block.h
    }
    return surface
  }

  private solidHit(from: Point, direction: Point, range: number): Hit {
    let distance = Math.min(range, rayTower(from, direction))
    if (direction.y < 0) distance = Math.min(distance, -from.y / direction.y)
    const end = along(from, direction, distance)
    let hit: Hit = { distance }
    for (const block of nearby(
      Math.min(from.x, end.x),
      Math.min(from.z, end.z),
      Math.max(from.x, end.x),
      Math.max(from.z, end.z),
    )) {
      if (this.gone(block)) continue
      distance = rayBox(
        from,
        direction,
        { x: block.x, y: 0, z: block.z },
        block.w,
        block.h,
        block.d,
        hit.distance,
      )
      const cuts = this.impacts[block.id]
      if (cuts && distance < hit.distance)
        distance = afterCuts(block, cuts, from, direction, distance, hit.distance)
      if (distance < hit.distance) hit = { distance, block }
    }
    return hit
  }

  private trace(owner: Combatant, from: Point, direction: Point, range: number): Hit {
    let hit = this.solidHit(from, direction, range)
    for (const target of this.actors.values()) {
      if (target === owner || target.pilot.hp <= 0) continue
      const diameter = RADIUS * 2
      const distance = rayBox(from, direction, target.pilot, diameter, HEIGHT, diameter, hit.distance)
      if (distance < hit.distance) hit = { distance, target }
    }
    return hit
  }

  private visible(from: Point, to: Point): boolean {
    const diff = delta(from, to)
    const distance = Math.hypot(diff.x, diff.y, diff.z)
    if (distance < EPSILON) return true
    const direction = along({ x: 0, y: 0, z: 0 }, diff, 1 / distance)
    return this.solidHit(from, direction, distance).distance >= distance - EPSILON
  }

  private advance(actor: Combatant, dt: number): void {
    const p = actor.pilot
    if (p.hp <= 0) {
      p.respawn = countdown(p.respawn, dt)
      if (p.respawn === 0) this.spawn(actor)
      return
    }

    p.shield = countdown(p.shield, dt)
    p.burstCD = countdown(p.burstCD, dt)
    p.bladeCD = countdown(p.bladeCD, dt)
    actor.shotCD = countdown(actor.shotCD, dt)
    if (p.bot) {
      actor.think = countdown(actor.think, dt)
      if (actor.think === 0) {
        actor.controls = this.botInput(actor)
        actor.think = 0.16
      }
    }

    const c = actor.controls
    p.yaw = c.yaw
    p.pitch = c.pitch
    const { speed, boost } = FRAMES[p.frame]
    const inputLength = Math.hypot(c.move, c.strafe)
    const inputScale = Math.max(1, inputLength)
    const forward = c.move / inputScale
    const strafe = c.strafe / inputScale
    if (p.energy >= 18) actor.exhausted = false
    const fast = c.boost && inputLength > 0.01
    const flying = p.energy > 0 && !actor.exhausted && (c.ascend || fast)
    const horizontalSpeed = flying && fast ? boost : speed
    const forwardSpeed = forward * horizontalSpeed * (flying && fast ? Math.cos(c.pitch) : 1)
    const rightSpeed = strafe * horizontalSpeed
    const sin = Math.sin(c.yaw)
    const cos = Math.cos(c.yaw)
    const ease = 1 - Math.exp(-11 * dt)
    p.vx += (sin * forwardSpeed + cos * rightSpeed - p.vx) * ease
    p.vz += (-cos * forwardSpeed + sin * rightSpeed - p.vz) * ease

    if (flying) {
      const lift = c.ascend ? (fast ? 64 : 49) : Math.sin(c.pitch) * boost * forward * 0.8
      p.vy += (lift - p.vy) * ease
      const drain = c.ascend ? (fast ? 34 : 20) : 24
      p.energy = Math.max(0, p.energy - drain * dt)
      if (p.energy === 0) actor.exhausted = true
      if (!p.boost) this.emit({ ...at(p, BODY), kind: 'dash', owner: p.id })
    } else {
      p.vy = Math.max(-80, p.vy - 57 * dt)
      p.energy = Math.min(100, p.energy + 19 * dt)
    }
    p.boost = flying

    const nextX = p.x + p.vx * dt
    const x = clamp(nextX, -LIMIT + RADIUS, LIMIT - RADIUS)
    if (this.wall(x, p.y, p.z)) p.vx = 0
    else p.x = x
    const nextZ = p.z + p.vz * dt
    const z = clamp(nextZ, -LIMIT + RADIUS, LIMIT - RADIUS)
    if (this.wall(p.x, p.y, z)) p.vz = 0
    else p.z = z
    if (nextX !== x) p.vx = 0
    if (nextZ !== z) p.vz = 0

    const nextY = p.y + p.vy * dt
    const surface = p.vy <= 0 ? this.landing(p, nextY) : 0
    p.y = clamp(nextY, surface, CEILING)
    if (nextY <= surface || nextY >= CEILING) p.vy = 0
  }

  private botInput(actor: Combatant): Controls {
    const p = actor.pilot
    const from = at(p, BODY)
    let target: Pilot | undefined
    let best = Infinity
    for (const other of this.actors.values()) {
      if (other === actor || other.pilot.hp <= 0) continue
      const d = Math.hypot(other.pilot.x - p.x, other.pilot.z - p.z, (other.pilot.y - p.y) * 1.3)
      if (d < best) {
        best = d
        target = other.pilot
      }
    }

    if (!target) return { ...idle(), yaw: p.yaw, pitch: p.pitch }
    const to = at(target, BODY)
    const diff = delta(from, to)
    const flat = Math.hypot(diff.x, diff.z)
    const heading = Math.atan2(diff.x, -diff.z)
    const clear = this.visible(from, to)
    const phase = actor.phase
    const sway = Math.sin(this.t * 1.55 + phase)
    const yaw = heading + Math.sin(this.t * 3.1 + phase) * (0.045 + Math.min(0.06, flat / 3800))
    const pitch = Math.atan2(diff.y, flat) + Math.sin(this.t * 2.8 + phase) * 0.045
    let move = !clear || flat > 72 ? 0.88 : flat < 35 ? -0.45 : 0.14
    let strafe = sway > 0 ? 0.48 : -0.48
    const frontX = p.x + Math.sin(heading) * 12
    const frontZ = p.z - Math.cos(heading) * 12
    const blocked = this.wall(frontX, p.y, frontZ)
    const towerAhead = Math.hypot(frontX, frontZ) < TOWER_RADIUS + RADIUS
    if (blocked) {
      strafe = Math.cos(phase) > 0 ? 0.78 : -0.78
      if (this.wall(p.x + Math.cos(heading) * strafe * 22, p.y, p.z + Math.sin(heading) * strafe * 22))
        strafe *= -1
      move *= towerAhead ? 0.2 : 0.45
    }
    const ascend = p.energy > 26 && p.y < 92 && !towerAhead && ((blocked && !clear) || diff.y > 18)
    const boost = p.energy > 34 && flat > 120 && Math.abs(pitch) < 0.5 && sway > 0.3
    return {
      move,
      strafe,
      yaw,
      pitch: clamp(pitch, -1.45, 1.45),
      boost,
      ascend,
      fire: clear && best < 195 && Math.sin(this.t * 2 + phase) > -0.3,
      burst: clear && best < 32 && sway > 0.25,
      blade: clear && best < 19 && sway < -0.25,
      lock: '',
    }
  }

  private aim(actor: Combatant, from: Point, range: number): Point {
    const p = actor.pilot
    const cos = Math.cos(p.pitch)
    const manual = { x: Math.sin(p.yaw) * cos, y: Math.sin(p.pitch), z: -Math.cos(p.yaw) * cos }
    const target = this.actors.get(actor.controls.lock)
    if (!target || target === actor || target.pilot.hp <= 0) return manual

    const center = at(target.pilot, BODY)
    const diff = delta(from, center)
    const distance = Math.hypot(diff.x, diff.y, diff.z)
    const dot = diff.x * manual.x + diff.y * manual.y + diff.z * manual.z
    if (distance < EPSILON || distance > range || dot < distance * 0.91 || !this.visible(from, center))
      return manual
    return along({ x: 0, y: 0, z: 0 }, diff, 1 / distance)
  }

  private attack(actor: Combatant): void {
    const c = actor.controls
    const p = actor.pilot
    const burst = c.burst || actor.burstQueued
    const blade = c.blade || actor.bladeQueued
    actor.burstQueued = actor.bladeQueued = false

    if (c.fire && actor.shotCD === 0) {
      actor.shotCD = p.bot ? 0.43 : 0.18
      p.shield = 0
      this.strike(actor, 'shot', SHOT_RANGE, p.bot ? 150 : 270, 0.074)
    }
    if (p.kills >= GOAL) return
    if (burst && p.burstCD === 0 && p.energy >= 29) {
      p.energy -= 29
      p.burstCD = p.bot ? 9 : 5.4
      p.shield = 0
      this.pulse(actor)
    }
    if (p.kills >= GOAL) return
    if (blade && p.bladeCD === 0 && p.energy >= 21) {
      p.energy -= 21
      p.bladeCD = p.bot ? 7.5 : 3.4
      p.shield = 0
      this.strike(actor, 'blade', BLADE_RANGE, p.bot ? 600 : 1060, 0.25)
    }
  }

  private strike(
    actor: Combatant,
    kind: 'shot' | 'blade',
    range: number,
    amount: number,
    structure: number,
  ): void {
    const p = actor.pilot
    const from = at(p, BODY)
    const direction = this.aim(actor, from, range)
    const hit = this.trace(actor, from, direction, range)
    const end = along(from, direction, hit.distance)
    this.emit({ ...end, from, kind, owner: p.id, target: hit.target?.pilot.id, block: hit.block?.id })
    if (kind === 'blade') {
      const dash = Math.min(23, Math.max(0, hit.distance - 4))
      for (let progress = 0; progress < dash; progress += 2) {
        const next = along(from, direction, Math.min(progress + 2, dash))
        const x = clamp(next.x, -LIMIT + RADIUS, LIMIT - RADIUS)
        const z = clamp(next.z, -LIMIT + RADIUS, LIMIT - RADIUS)
        if (this.wall(x, p.y, z)) break
        p.x = x
        p.z = z
      }
    }

    if (hit.target) this.hurt(actor, hit.target, amount)
    if (hit.block) this.breakBlock(hit.block, end, structure, p.id)
  }

  private pulse(actor: Combatant): void {
    const p = actor.pilot
    const center = at(p, BODY)
    this.emit({ ...center, from: at(p), kind: 'burst', owner: p.id })
    for (const other of this.actors.values()) {
      if (other === actor || other.pilot.hp <= 0) continue
      const target = at(other.pilot, BODY)
      const distance = Math.hypot(target.x - center.x, target.y - center.y, target.z - center.z)
      if (distance < BURST_RADIUS && this.visible(center, target)) {
        const amount = (p.bot ? 560 : 890) * (1 - distance / (BURST_RADIUS * 1.4))
        this.hurt(actor, other, amount)
      }
    }
    for (const block of nearby(
      p.x - BURST_RADIUS,
      p.z - BURST_RADIUS,
      p.x + BURST_RADIUS,
      p.z + BURST_RADIUS,
    )) {
      if (this.gone(block)) continue
      const surface = {
        x: clamp(center.x, block.x - block.w / 2, block.x + block.w / 2),
        y: clamp(center.y, 0, block.h),
        z: clamp(center.z, block.z - block.d / 2, block.z + block.d / 2),
      }
      const distance = Math.hypot(center.x - surface.x, center.y - surface.y, center.z - surface.z)
      if (distance < BURST_RADIUS && this.visible(center, surface)) {
        this.breakBlock(block, surface, 0.3 * (1 - distance / (BURST_RADIUS * 1.2)), p.id)
      }
    }
  }

  private breakBlock(block: Block, point: Point, amount: number, owner: string): void {
    const previous = this.damage[block.id] ?? 0
    const cuts = this.impacts[block.id] ?? []
    const radius = clamp(2.55 * Math.sqrt(amount / 0.074), 1.25, 5.2)
    const code = packImpact(block, point, radius)
    // Repeated area pulses against an empty pocket must not drain the whole building.
    if (
      cuts.some((c) => {
        const hole = unpackImpact(block, c)
        return Math.hypot(hole.x - point.x, hole.y - point.y, hole.z - point.z) + radius <= hole.radius + 0.23
      })
    )
      return
    const support = 1.32 - 0.93 * clamp(point.y / block.h, 0, 1)
    const footprint = clamp(Math.sqrt(750 / (block.w * block.d)), 0.64, 1.22)
    const next = cuts.length + 1 >= MAX_CUTS ? 1 : Math.min(1, previous + amount * support * footprint)
    this.impacts[block.id] = [...cuts, code]
    this.damage[block.id] = next
    this.emit({
      ...point,
      kind: next === 1 ? 'collapse' : 'crack',
      owner,
      block: block.id,
      power: radius / 2.55,
    })
  }

  private hurt(source: Combatant, target: Combatant, amount: number): void {
    const p = target.pilot
    if (p.shield > 0 || p.hp <= 0) return
    p.hp = Math.max(0, p.hp - Math.round(amount))
    this.emit({ ...at(p, BODY), kind: 'hit', owner: source.pilot.id, target: p.id })
    if (p.hp > 0) return
    source.pilot.kills++
    p.deaths++
    p.respawn = 4
    p.vx = p.vy = p.vz = 0
    p.boost = false
    target.burstQueued = target.bladeQueued = false
    this.emit({ ...at(p, BODY), kind: 'down', owner: source.pilot.id, target: p.id })
  }

  private emit(event: Fx): void {
    if (this.events.length >= 256) this.events.shift()
    this.events.push(event)
  }
}
