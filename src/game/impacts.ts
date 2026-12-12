import type { Block, Point } from './types'

export const MAX_CUTS = 48
export type Cut = Point & { radius: number }
export type Cuts = Record<number, number[]>

// A compact, stable volume cut shared by simulation, sightlines and renderers.
// Coordinates are in the building's local bounding box, radius in decimetres.
export function packImpact(b: Block, p: Point, radius: number) {
  const encode = (t: number) => Math.round(Math.min(1, Math.max(0, t)) * 255)
  return (
    (encode((p.x - b.x) / b.w + 0.5) |
      (encode(p.y / b.h) << 8) |
      (encode((p.z - b.z) / b.d + 0.5) << 16) |
      (Math.round(radius * 10) << 24)) >>>
    0
  )
}
export function unpackImpact(b: Block, code: number): Cut {
  return {
    x: b.x + b.w * ((code & 255) / 255 - 0.5),
    y: b.h * (((code >>> 8) & 255) / 255),
    z: b.z + b.d * (((code >>> 16) & 255) / 255 - 0.5),
    radius: (code >>> 24) / 10,
  }
}

// Subtract the union of breached intervals from the solid box. A ray can hit
// the back of a cavity, tunnel through, or miss an intact neighbouring bay.
export function afterCuts(
  b: Block,
  codes: readonly number[],
  from: Point,
  dir: Point,
  entry: number,
  range: number,
) {
  let t = entry
  for (let pass = 0; pass < codes.length; pass++) {
    const start = t
    for (const code of codes) {
      const cut = unpackImpact(b, code)
      const x = cut.x - from.x,
        y = cut.y - from.y,
        z = cut.z - from.z
      const mid = x * dir.x + y * dir.y + z * dir.z
      const square = cut.radius ** 2 - (x * x + y * y + z * z - mid * mid)
      if (square <= 0) continue
      const half = Math.sqrt(square)
      if (mid - half <= t + 0.001 && mid + half > t) t = mid + half
    }
    if (start === t) break
    if (
      t > range ||
      Math.abs(from.x + t * dir.x - b.x) > b.w * 0.5 + 0.001 ||
      Math.abs(from.z + t * dir.z - b.z) > b.d * 0.5 + 0.001 ||
      from.y + t * dir.y > b.h + 0.001 ||
      from.y + t * dir.y < -0.001
    )
      return Infinity
  }
  return t
}
