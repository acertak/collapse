import * as T from 'three'
import { afterCuts, type Cuts } from '../game/impacts'
import { blocks, TOWER_RADIUS } from '../game/map'
import type { Pilot, State, Controls } from '../game/types'

const bounds = blocks.map(
  (b) =>
    new T.Box3(
      new T.Vector3(b.x - b.w / 2, 0, b.z - b.d / 2),
      new T.Vector3(b.x + b.w / 2, b.h, b.z + b.d / 2),
    ),
)
const ray = new T.Ray(),
  at = new T.Vector3()
export function clearance(
  origin: T.Vector3,
  dir: T.Vector3,
  range: number,
  damage: State['damage'],
  impacts: Cuts = {},
) {
  ray.set(origin, dir)
  let d = range
  for (let i = 0; i < bounds.length; i++) {
    if (damage[i] === 1) continue
    const b = bounds[i]
    if (b.max.y < Math.min(origin.y, origin.y + dir.y * d)) continue
    if (ray.intersectBox(b, at)) {
      let entry = at.distanceTo(origin)
      if (entry < d && impacts[i]) entry = afterCuts(blocks[i], impacts[i], origin, dir, entry, d)
      d = Math.min(d, entry)
    }
  }
  const a = dir.x ** 2 + dir.z ** 2,
    b = origin.x * dir.x + origin.z * dir.z,
    c = origin.x ** 2 + origin.z ** 2 - TOWER_RADIUS ** 2
  if (a > 1e-8 && b < 0 && b * b >= a * c) d = Math.min(d, (-b - Math.sqrt(b * b - a * c)) / a)
  if (dir.y < 0) d = Math.min(d, (origin.y - 0.3) / -dir.y)
  return Math.max(0.1, d)
}
export const forward = (yaw: number, pitch: number) =>
  new T.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
export const core = (p: Pilot) => new T.Vector3(p.x, p.y + 7.8, p.z)

export function lockOn(c: Controls, p: Pilot, s: State, last: string) {
  const origin = core(p),
    dir = forward(c.yaw, c.pitch)
  let best: Pilot | undefined
  let score = -Infinity
  for (const q of s.pilots) {
    if (q === p || q.id === p.id || !q.hp) continue
    const to = core(q).sub(origin),
      len = to.length()
    if (len > 320 || len < 0.01) continue
    const dot = dir.dot(to.normalize())
    if (dot < (last === q.id ? 0.911 : 0.932)) continue
    const rating = dot - len * 0.00013 + (last === q.id ? 0.037 : 0)
    if (score < rating && clearance(origin, to, len, s.damage, s.impacts) >= len - 0.01) {
      score = rating
      best = q
    }
  }
  return best
}
