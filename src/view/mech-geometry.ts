import * as THREE from 'three'
import type { Frame } from '../game/types'

type XYZ = readonly [number, number, number]
type Paint = number
const PI = Math.PI
const IRON = 0x252d33
const VOID = 0x10161c
const METAL = 0x6e8088
const BLACK = 0x181e22

export const proportions = [
  {
    hip: 4.91,
    thigh: 2.18,
    shin: 2.19,
    ankle: 0.73,
    spread: 0.94,
    width: 1,
    head: 0,
    engineX: 1.23,
    engineY: 3.58,
    engineZ: 2.65,
    nozzle: 0.68,
  },
  {
    hip: 5.18,
    thigh: 2.34,
    shin: 2.29,
    ankle: 0.64,
    spread: 0.85,
    width: 0.87,
    head: 0.1,
    engineX: 1.13,
    engineY: 3.65,
    engineZ: 2.43,
    nozzle: 0.56,
  },
  {
    hip: 4.71,
    thigh: 2.08,
    shin: 2.16,
    ankle: 0.81,
    spread: 1.19,
    width: 1.22,
    head: -0.13,
    engineX: 1.71,
    engineY: 3.69,
    engineZ: 2.78,
    nozzle: 0.83,
  },
] as const

export type Proportions = (typeof proportions)[number]
type Livery = ReturnType<typeof livery>

function livery(frame: Frame, enemy: boolean) {
  const [armor, secondary, accent, trim, glow] = [
    [0xd7dad9, 0x818c93, 0xd22d1e, 0xffaa69, 0x8cecff],
    [0x315484, 0x203851, 0x1cbdb0, 0xa6f2d7, 0x7bffdf],
    [0xc6a251, 0x826a39, 0xe47e22, 0xffd187, 0xffcc76],
  ][frame]!
  return enemy
    ? { armor: 0x70404b, secondary: 0x553641, accent: 0xe93845, trim: 0xffb2a1, glow: 0xff3e4e }
    : { armor, secondary, accent, trim, glow }
}

/** Accumulate colored facets in the space of a single articulated part. */
class Part {
  private readonly positions: number[] = []
  private readonly normals: number[] = []
  private readonly colors: number[] = []
  private readonly emission: number[] = []
  private readonly paints = new Map<number, THREE.Color>()
  private readonly normal = new THREE.Vector3()
  private readonly edge = new THREE.Vector3()

  face(vertices: readonly XYZ[], paint: Paint, light = 0, shade = 1) {
    let color = this.paints.get(paint)
    if (!color) {
      color = new THREE.Color(paint)
      this.paints.set(paint, color)
    }
    const [a, b, c] = vertices
    this.normal.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    this.edge.set(c[0] - a[0], c[1] - a[1], c[2] - a[2])
    this.normal.cross(this.edge).normalize()
    for (let i = 1; i < vertices.length - 1; i++) {
      for (const point of [a, vertices[i], vertices[i + 1]]) {
        this.positions.push(...point)
        this.normals.push(this.normal.x, this.normal.y, this.normal.z)
        this.colors.push(color.r * shade, color.g * shade, color.b * shade)
        this.emission.push(light)
      }
    }
  }

  /** An octagonal cross section with stepped bevels and sloped end faces. */
  plate(
    at: XYZ,
    size: XYZ,
    paint: Paint,
    options: {
      bevel?: number
      taper?: number
      rotation?: XYZ
      light?: number
    } = {},
  ) {
    const [w, h, d] = size.map((value) => value / 2)
    const b = Math.min(options.bevel ?? 0.16, w * 0.7, h * 0.7, d * 0.8)
    const taper = options.taper ?? 0.92
    const matrix = options.rotation
      ? new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...options.rotation))
      : undefined
    const point = new THREE.Vector3()
    const transform = (x: number, y: number, z: number): XYZ => {
      point.set(x, y, z)
      if (matrix) point.applyMatrix4(matrix)
      return [point.x + at[0], point.y + at[1], point.z + at[2]]
    }
    const ring = (halfW: number, halfH: number, z: number) => {
      const cut = Math.min(halfW * 0.67, halfH * 0.67, Math.max(b * 1.45, halfW * 0.09))
      return [
        transform(-halfW + cut, -halfH, z),
        transform(halfW - cut, -halfH, z),
        transform(halfW, -halfH + cut, z),
        transform(halfW, halfH - cut, z),
        transform(halfW - cut, halfH, z),
        transform(-halfW + cut, halfH, z),
        transform(-halfW, halfH - cut, z),
        transform(-halfW, -halfH + cut, z),
      ]
    }
    const rings = [
      ring(Math.max(w * 0.3, w * taper - b), Math.max(h * 0.3, h * taper - b), -d),
      ring(w * taper, h * taper, -d + b),
      ring(w, h, d - b),
      ring(w - b, h - b, d),
    ]
    this.face([...rings[0]].reverse(), paint, options.light)
    for (let layer = 0; layer < rings.length - 1; layer++) {
      const near = rings[layer]
      const far = rings[layer + 1]
      for (let i = 0; i < near.length; i++) {
        const j = (i + 1) % near.length
        const shade = layer === 1 ? (i % 2 ? 0.9 : 0.87) : 1.07
        this.face([near[i], near[j], far[j], far[i]], paint, options.light, shade)
      }
    }
    this.face(rings[3], paint, options.light)
  }

  box(at: XYZ, size: XYZ, paint: Paint, light = 0, roll = 0) {
    const [w, h, d] = size.map((value) => value / 2)
    const cos = Math.cos(roll)
    const sin = Math.sin(roll)
    const point = (x: number, y: number, z: number): XYZ => [
      at[0] + x * cos - y * sin,
      at[1] + x * sin + y * cos,
      at[2] + z,
    ]
    const a = point(-w, -h, -d)
    const b = point(w, -h, -d)
    const c = point(w, h, -d)
    const f = point(-w, h, -d)
    const g = point(-w, -h, d)
    const j = point(w, -h, d)
    const k = point(w, h, d)
    const l = point(-w, h, d)
    for (const face of [
      [f, c, b, a],
      [a, b, j, g],
      [b, c, k, j],
      [c, f, l, k],
      [f, a, g, l],
      [g, j, k, l],
    ]) {
      this.face(face, paint, light)
    }
  }

  barrel(
    at: XYZ,
    radius: number,
    depth: number,
    paint: Paint,
    axis: 'x' | 'y' | 'z',
    sides = 10,
    tip = radius,
    light = 0,
  ) {
    const ring = (r: number, z: number): XYZ[] =>
      Array.from({ length: sides }, (_, i) => {
        const angle = (i * 2 * PI) / sides
        const x = Math.cos(angle) * r
        const y = Math.sin(angle) * r
        const offset: XYZ = axis === 'x' ? [z, y, -x] : axis === 'y' ? [x, z, -y] : [x, y, z]
        return [at[0] + offset[0], at[1] + offset[1], at[2] + offset[2]]
      })
    const near = ring(radius, -depth / 2)
    const far = ring(tip, depth / 2)
    this.face([...near].reverse(), paint, light)
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      this.face([near[i], near[j], far[j], far[i]], paint, light, i % 2 ? 0.9 : 1)
    }
    this.face(far, paint, light)
  }

  stripe(at: XYZ, width: number, height: number, slant: number, paint: Paint) {
    const [x, y, z] = at
    this.face(
      [
        [x, y, z],
        [x + width, y, z],
        [x + width + slant, y + height, z],
        [x + slant, y + height, z],
      ],
      paint,
    )
  }

  finish() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geometry.setAttribute('signalStrength', new THREE.Float32BufferAttribute(this.emission, 1))
    geometry.computeBoundingSphere()
    return geometry
  }
}

const glyphs: Record<string, readonly number[]> = {
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 3, 1, 7],
  A: [2, 5, 7, 5, 5],
  G: [7, 4, 5, 5, 7],
  H: [5, 5, 7, 5, 5],
  K: [5, 5, 6, 5, 5],
  O: [7, 5, 5, 5, 7],
  R: [6, 5, 6, 5, 5],
  Y: [5, 5, 2, 2, 2],
}

function stencil(part: Part, label: string, [x, y, z]: XYZ, pixel: number, paint: Paint) {
  for (const [index, glyph] of Array.from(label).entries()) {
    const rows = glyphs[glyph]
    if (!rows) continue
    for (const [row, bits] of rows.entries()) {
      for (let column = 0; column < 3; column++) {
        if (bits & (4 >> column)) {
          part.stripe(
            [x + (index * 4 + column) * pixel, y - row * pixel, z],
            pixel * 0.84,
            pixel * 0.9,
            0,
            paint,
          )
        }
      }
    }
  }
}

function torso(frame: Frame, p: Proportions, c: Livery, enemy: boolean, mobile: boolean) {
  const part = new Part()
  const w = p.width
  part.plate([0, 0.23, 0.03], [2.63 * w, 1.22, 1.65], IRON)
  part.plate([0, 1.34, 0.1], [2.47 * w, 1.71, 1.52], VOID)
  part.plate([0, 2.91, 0], [3.64 * w, 2.33, 2.33], IRON, { bevel: 0.28 })
  part.plate([0, 3.25, -0.9], [3.32 * w, 1.75, 1.4], c.armor, { bevel: 0.3, taper: 1 })
  part.plate([0, 1.91, -0.87], [2.37 * w, 1.02, 0.9], c.secondary)
  part.plate([0, 0.31, -0.81], [1.07 * w, 1.08, 0.84], c.accent, { bevel: 0.19 })
  part.plate([0, 1.45, 0.9], [0.88, 2.35, 0.43], METAL, { bevel: 0.13 })
  part.plate([0, 3.0, 1.17], [1.57 * w, 2.57, 1.14], BLACK, { bevel: 0.25 })
  part.plate([0, 3.48, 1.57], [0.88 * w, 1.57, 0.74], c.armor, { bevel: 0.16 })
  part.plate([0, 3.5, 1.965], [0.52 * w, 0.86, 0.1], VOID, { bevel: 0.027, taper: 1 })
  part.plate([0, 3.59, 2.027], [0.31 * w, 0.54, 0.047], c.glow, { light: enemy ? 2.3 : 1.5, bevel: 0.014 })
  part.box([0, 3.59, 2.06], [0.06, 0.47, 0.013], 0xf5faff, 1.6)
  part.plate([0, 2.34, 1.8], [1.05 * w, 0.62, 0.28], c.accent, { bevel: 0.08 })
  part.barrel([0, 4.07, -0.05], 0.54 * w, 0.82, METAL, 'y', 10)

  for (const side of [-1, 1]) {
    const x = side * w
    part.plate([x * 0.73, 3.14, -1.61], [1.31 * w, 0.91, 0.43], c.armor, {
      rotation: [-0.26, -side * 0.31, side * 0.14],
      bevel: 0.07,
    })
    part.plate([x * 0.65, 2.73, -1.68], [0.82 * w, 0.32, 0.25], IRON, {
      rotation: [-0.26, -side * 0.31, side * 0.14],
      bevel: 0.03,
    })
    part.plate([x * 0.96, 0.08, 1.12], [1.03 * w, 1.76, 0.54], c.secondary, {
      rotation: [0.25, 0.15 * side, side * 0.23],
      bevel: 0.09,
    })
    part.plate([x * 0.96, 0.29, 1.49], [0.82 * w, 0.99, 0.3], c.armor, {
      rotation: [0.25, 0.15 * side, side * 0.23],
      bevel: 0.07,
    })
    part.box([x * 0.96, 0.24, 1.68], [0.39, 0.11, 0.09], VOID)
    part.plate([x * 1.36, 3.25, -1.09], [1.08 * w, 1.19, 0.64], c.secondary, {
      rotation: [0.15, -side * 0.28, -side * 0.23],
    })
    part.plate([x * 1.23, 3.38, -1.46], [0.76 * w, 0.73, 0.29], c.armor, {
      rotation: [0.16, -side * 0.28, -side * 0.23],
    })
    part.box([x * 1.21, 3.38, -1.63], [0.44 * w, 0.073, 0.028], c.glow, enemy ? 1.7 : 0.65)
    part.plate([x * 1.24, 0.28, 0.37], [1.03 * w, 1.32, 1.45], c.secondary, {
      rotation: [-0.13, 0, side * 0.26],
    })
    part.plate([x * 1.36, 0.23, 0.91], [0.7 * w, 0.89, 0.65], c.armor, { rotation: [-0.13, 0, side * 0.26] })
    part.barrel([x * 1.15, -0.19, 0], 0.55, 0.65, METAL, 'x', 10)
    part.barrel([x * 0.61, 1.14, 0.72], 0.15, 1.27, METAL, 'y', 8)
    part.barrel([x * 0.61, 1.45, 0.72], 0.21, 0.54, c.secondary, 'y', 8)
    part.plate([x * 1.62, 2.56, 0.68], [0.65, 1.34, 1.28], c.accent, { rotation: [-0.11, 0, -side * 0.22] })

    const engineX = side * p.engineX
    const engineZ = p.engineZ
    const engineY = p.engineY
    const r = p.nozzle
    part.plate([engineX, engineY - 0.24, engineZ - 1.31], [r * 2.67, 2.76, 2.37], IRON, { bevel: 0.27 })
    part.plate([engineX, engineY + 0.58, engineZ - 0.99], [r * 2.48, 2.24, 1.66], c.secondary, {
      bevel: 0.28,
    })
    part.plate([engineX + side * 0.2, engineY + 1.05, engineZ - 1.04], [r * 1.77, 2.18, 1.76], c.armor, {
      rotation: [0.08, 0, -side * 0.13],
      bevel: 0.22,
    })
    part.plate([engineX, engineY - 0.83, engineZ - 0.66], [r * 2.33, 0.98, 1.06], c.accent, { bevel: 0.16 })
    part.barrel([engineX, engineY, engineZ - 0.4], r * 1.18, 0.62, IRON, 'z', mobile ? 8 : 12, r * 1.1)
    part.barrel([engineX, engineY, engineZ - 0.13], r * 1.08, 0.26, METAL, 'z', mobile ? 8 : 12)
    part.barrel([engineX, engineY, engineZ + 0.012], r * 0.89, 0.04, VOID, 'z', mobile ? 8 : 12)
    part.barrel(
      [engineX, engineY, engineZ + 0.042],
      r * 0.68,
      0.032,
      c.glow,
      'z',
      mobile ? 8 : 12,
      r * 0.73,
      1.8,
    )
    part.barrel([engineX, engineY, engineZ + 0.066], r * 0.43, 0.024, 0xe9fbff, 'z', 8, r * 0.43, 2.6)
    part.plate([engineX, engineY + 0.99, engineZ - 0.13], [r * 1.46, 0.54, 0.18], VOID, { bevel: 0.05 })
    // Split heat shields and staggered cooling ribs around each exhaust.
    for (let i = 0; i < 12; i++) {
      const angle = (i * PI) / 6
      part.box(
        [engineX + Math.cos(angle) * r * 0.994, engineY + Math.sin(angle) * r * 0.994, engineZ + 0.037],
        [r * 0.25, r * 0.32, 0.24],
        i % 3 === 0 ? c.secondary : IRON,
        0,
        angle,
      )
    }
    part.plate([engineX + side * 0.36, engineY + 1.56, engineZ - 0.13], [0.66, 0.88, 0.41], c.armor, {
      rotation: [-0.23, 0, -side * 0.26],
      bevel: 0.045,
    })
    part.plate([engineX - side * 0.43, engineY + 1.71, engineZ - 0.39], [0.25, 1.05, 0.47], BLACK, {
      rotation: [0.34, 0, -side * 0.17],
      bevel: 0.048,
    })
    part.plate([engineX + side * r, engineY - 0.64, engineZ - 0.35], [0.36, 1.57, 0.81], c.secondary, {
      rotation: [-0.25, 0, -side * 0.23],
      bevel: 0.047,
    })
    part.box([engineX, engineY - 1, engineZ - 0.05], [r * 1.2, 0.4, 0.29], c.accent)
    for (let i = 0; i < 5; i++)
      part.box(
        [engineX + (i - 2) * 0.125, engineY - 0.99, engineZ + 0.105],
        [0.056, 0.28, 0.05],
        VOID,
        0,
        -0.18,
      )
    const vents = mobile ? 3 : 5
    for (let i = 0; i < vents; i++) {
      const offset = (i - (vents - 1) * 0.5) * 0.16
      part.box([engineX + offset, engineY + 1.0, engineZ - 0.021], [0.075, 0.33, 0.04], c.accent, 0, -0.21)
    }
    part.box([engineX, engineY - 0.97, engineZ - 0.118], [0.79 * r, 0.085, 0.055], c.glow, 1.5)
    part.plate([engineX + side * r, engineY + 0.63, engineZ - 0.75], [0.23, 1.63, 0.78], c.accent, {
      bevel: 0.08,
    })
    if (frame === 1) {
      part.plate([engineX + side * 0.47, engineY + 1.16, engineZ - 1.02], [0.3, 2.78, 1.07], c.accent, {
        rotation: [0.28, 0, -side * 0.31],
        bevel: 0.12,
      })
    }
    if (frame === 2) {
      part.plate([engineX, engineY + 1.97, engineZ - 1.18], [1.46, 0.98, 1.87], c.armor, { bevel: 0.23 })
      part.barrel([engineX, engineY + 1.99, engineZ - 0.22], 0.31, 0.3, BLACK, 'z', 8)
      part.barrel([engineX, engineY + 1.99, engineZ - 0.06], 0.19, 0.07, c.glow, 'z', 8, 0.19, 1.35)
    }
    if (!mobile) {
      for (const y of [2.57, 2.79, 3.02]) {
        part.box([x * 0.51, y, 1.76], [0.18, 0.068, 0.1], METAL)
      }
    }
  }
  return part.finish()
}

function head(frame: Frame, p: Proportions, c: Livery) {
  const part = new Part()
  const width = frame === 2 ? 1.54 : frame === 1 ? 1.21 : 1.43
  part.plate([0, 0.01, 0.02], [width, 1.04, 1.32], IRON, { bevel: 0.22 })
  part.plate([0, 0.27, 0.08], [width * 0.86, 0.81, 1.32], c.armor, { bevel: 0.23 })
  part.plate([0, -0.15, -0.47], [width * 0.88, 0.61, 0.74], c.secondary, { bevel: 0.1 })
  part.plate([0, 0.02, -0.83], [width * 0.85, 0.32, 0.1], VOID, { bevel: 0.025, taper: 1 })
  part.plate([0, 0.046, -0.891], [width * 0.67, 0.1, 0.055], c.glow, { light: 2.8, bevel: 0.016 })
  part.box([0, 0.058, -0.925], [width * 0.27, 0.043, 0.015], 0xe9fbff, 2.6)
  part.plate([0, 0.26, -0.64], [width, 0.25, 0.68], c.armor, { bevel: 0.082, rotation: [-0.14, 0, 0] })
  part.plate([0, 0.1, 0.7], [width * 0.55, 0.38, 0.25], VOID, { bevel: 0.072 })
  part.box([0, 0.123, 0.838], [width * 0.26, 0.047, 0.016], c.glow, 1.5)
  for (const side of [-1, 1]) {
    part.plate([side * width * 0.39, -0.1, 0.005], [0.37, 0.7, 1.02], c.armor, {
      rotation: [0.17, 0, -side * 0.12],
      bevel: 0.1,
    })
  }
  const headBase = 4.68 + p.head
  const top = 12 - p.hip - headBase
  const [x, z] = frame === 2 ? [0.62, 0.23] : frame === 1 ? [0.44, 0.44] : [0.49, 0.23]
  part.plate([-x, 0.58, z], [0.3, 0.55, 0.52], c.accent, { bevel: 0.085 })
  part.plate([-x, (top + 0.68) * 0.5, z], [0.105, top - 0.68, 0.14], c.secondary, { bevel: 0.047, taper: 1 })
  part.plate([-x, top - 0.14, z], [0.18, 0.28, 0.23], c.accent, { bevel: 0.037, taper: 1 })
  part.plate([x, 0.66, 0.26], [0.23, 0.73, 0.43], c.armor, { rotation: [0.26, 0, -0.16], bevel: 0.07 })
  return part.finish()
}

function shoulder(frame: Frame, side: number, p: Proportions, c: Livery, enemy: boolean, mobile: boolean) {
  const part = new Part()
  const w = p.width
  const bulky = frame === 2 || (frame === 0 && side < 0)
  const width = (bulky ? 2.12 : 1.67) * w
  // Swept layered pauldrons sit over the moving upper arm.
  const sweep = frame === 1 ? 0.63 : bulky ? 0.26 : 0.36
  const edge = side * width
  part.plate([edge * 0.65, 0.65, 0.08], [width * 0.48, 1.72, 1.87], IRON, {
    rotation: [0.15, 0, -side * sweep],
    bevel: 0.08,
  })
  part.plate([edge * 0.79, 0.56, 0.08], [width * 0.37, 1.62, 2.07], side === -1 ? c.accent : c.armor, {
    rotation: [0.21, 0, -side * sweep],
    bevel: 0.08,
  })
  part.plate([edge * 0.61, 1.31, -0.03], [width * 0.81, 0.57, 2.14], c.armor, {
    rotation: [-0.09, 0, side * 0.24],
    bevel: 0.1,
    taper: 0.64,
  })
  part.plate([edge * 0.61, 1.19, 1.02], [width * 0.47, 0.28, 0.21], VOID, { bevel: 0.035 })
  part.box([edge * 0.61, 1.19, 1.136], [width * 0.31, 0.062, 0.035], c.trim, 0.48)
  for (let j = 0; j < 3; j++)
    part.box([edge * 0.76, 0.29 + 0.15 * j, 1.14], [width * 0.24, 0.078, 0.08], IRON, 0, side * 0.12)
  part.plate([edge * 0.64, -0.22, 0.05], [width * 0.28, 0.77, 1.53], c.secondary, {
    rotation: [0.24, 0, side * 0.17],
    bevel: 0.09,
  })
  if (bulky)
    part.plate([edge * 0.66, 1.56, 0], [width * 0.39, 0.46, 1.43], c.accent, {
      rotation: [0.07, 0, side * 0.2],
      bevel: 0.09,
    })
  part.barrel([0, -0.02, 0], 0.68 * w, 1.11 * w, IRON, 'x', 10)
  part.plate([side * 0.21, 0.51, 0.04], [width, 1.46, 2.34], BLACK, { bevel: 0.24 })
  part.plate([side * 0.33, 0.72, -0.1], [width, frame === 1 ? 0.93 : 1.48, 2.44], c.armor, {
    rotation: [0.1, 0, -side * (bulky ? 0.23 : 0.34)],
    bevel: 0.26,
    taper: 0.83,
  })
  part.plate([side * (bulky ? 0.88 : 0.71), 0.19, 0.12], [0.54 * w, 0.91, 2.13], c.accent, {
    rotation: [0.12, 0, side * 0.1],
    bevel: 0.14,
  })
  part.plate([side * 0.25, 0.54, 1.1], [width * 0.87, 1.13, 0.5], c.secondary, { bevel: 0.15 })
  part.plate([side * 0.23, 0.67, 1.37], [width * 0.72, 0.79, 0.28], c.armor, { bevel: 0.094 })
  const faceZ = 1.513
  const left = side * 0.23 - width * 0.23
  const stripeGap = width * 0.106
  part.stripe([left - 0.04, 0.45, faceZ], width * 0.48, 0.2, 0.09, BLACK)
  for (let i = 0; i < 4; i++) {
    part.stripe([left + stripeGap * i, 0.458, faceZ + 0.003], stripeGap * 0.48, 0.184, 0.083, c.accent)
  }
  part.stripe([left + width * 0.325, 0.7, faceZ], width * 0.105, 0.026, 0, c.trim)
  stencil(part, ['K01', 'HY2', 'GR3'][frame], [left + 0.027, 0.956, faceZ], 0.052 * w, VOID)
  part.box([side * 0.37, 0.32, 1.544], [width * 0.3, 0.075, 0.028], c.glow, enemy ? 2.2 : 1.25)
  if (!mobile) {
    for (const bolt of [-1, 1]) {
      part.barrel([side * 0.23 + bolt * width * 0.26, 0.82, 1.522], 0.058, 0.04, METAL, 'z', 6)
    }
  }
  if (bulky) {
    part.plate([side * 0.44, 1.49, -0.13], [width * 0.8, 0.66, 1.36], c.armor, {
      rotation: [0.07, 0, -side * 0.17],
      bevel: 0.17,
    })
    part.plate([side * 0.57, 1.73, -0.49], [width * 0.62, 0.32, 1.07], c.accent, {
      rotation: [0.09, 0, -side * 0.15],
      bevel: 0.09,
    })
  } else {
    part.plate([side * 0.7, 0.89, 0.43], [0.29, 0.89, 1.61], c.accent, {
      rotation: [-0.19, 0, -side * 0.37],
      bevel: 0.09,
    })
  }
  if (frame === 2) {
    for (const offset of [-0.32, 0.32]) {
      part.barrel([side * 0.35 + offset, 1.65, -0.92], 0.25, 1.29, IRON, 'z', 8)
      part.barrel([side * 0.35 + offset, 1.65, -1.6], 0.19, 0.18, METAL, 'z', 8)
      part.barrel([side * 0.35 + offset, 1.65, -1.7], 0.097, 0.05, VOID, 'z', 8)
    }
  }
  return part.finish()
}

function arm(frame: Frame, side: number, p: Proportions, c: Livery) {
  const part = new Part()
  const w = p.width
  part.plate([0, -0.72, 0], [0.95 * w, 1.63, 1.03], IRON, { bevel: 0.21 })
  part.plate([0, -0.57, 0.43], [1.07 * w, 0.92, 0.5], c.armor, {
    rotation: [0.09, 0, side * 0.09],
    bevel: 0.14,
  })
  part.plate([side * 0.37 * w, -0.64, -0.13], [0.36, 1.0, 0.75], c.secondary, { bevel: 0.11 })
  part.barrel([0, -1.46, 0], 0.36 * w, 0.95 * w, METAL, 'x', 8)
  if (frame !== 1) part.box([0, -1.02, 0.64], [0.5, 0.13, 0.12], c.accent)
  return part.finish()
}

function forearm(side: number, p: Proportions, c: Livery) {
  const part = new Part()
  const w = p.width
  part.plate([0, -0.69, 0.02], [0.98 * w, 1.45, 1.15], IRON, { bevel: 0.19 })
  part.plate([side * 0.18, -0.6, 0.44], [1.14 * w, 1.19, 0.73], c.armor, {
    rotation: [-0.09, 0, side * 0.11],
    bevel: 0.17,
  })
  part.plate([side * 0.21, -1.1, 0.44], [0.93 * w, 0.46, 0.7], c.accent, { bevel: 0.12 })
  part.plate([0, -1.52, 0.02], [0.68 * w, 0.57, 0.65], IRON, { bevel: 0.08 })
  if (side < 0) {
    part.plate([-0.47 * w, -0.84, 0.09], [0.59, 1.99, 1.32], c.secondary, { bevel: 0.15, taper: 0.91 })
    part.plate([-0.5 * w, -0.82, 0.43], [0.59, 1.72, 0.7], c.armor, { bevel: 0.14 })
    part.plate([-0.5 * w, -1.68, 0.09], [0.49, 0.32, 0.8], VOID, { bevel: 0.08 })
    part.plate([-0.5 * w, -1.84, 0.09], [0.22, 0.08, 0.57], c.glow, { bevel: 0.022, light: 1.8 })
    part.box([-0.5 * w, -0.89, 0.8], [0.14, 0.78, 0.045], c.glow, 1.25)
  }
  return part.finish()
}

function rifle(frame: Frame, c: Livery, mobile: boolean) {
  const part = new Part()
  const width = frame === 2 ? 1.06 : 0.86
  part.plate([0.1, -1.19, -0.55], [width, 0.82, 2.63], BLACK, { bevel: 0.17, taper: 0.81 })
  part.plate([0.09, -0.82, -0.68], [width * 0.94, 0.49, 2.12], c.secondary, { bevel: 0.11 })
  part.plate([0.26, -1.16, -0.71], [width * 0.74, 0.58, 1.76], c.armor, { bevel: 0.13 })
  part.box([0.26 + width * 0.38, -1.15, -0.65], [0.041, 0.12, 0.84], c.accent)
  part.barrel([0.1, -1.18, -2.0], 0.26, 0.86, METAL, 'z', 8, 0.31)
  part.barrel([0.1, -1.18, -2.43], 0.32, 0.32, IRON, 'z', 8, 0.31)
  part.barrel([0.1, -1.18, -2.605], 0.152, 0.035, c.glow, 'z', 8, 0.152, 1.8)
  part.box([0.1, -1.18, 0.812], [0.28, 0.16, 0.025], c.glow, 1.35)
  if (!mobile) {
    for (let i = 0; i < 4; i++) {
      part.box([0.26 + width * 0.37, -1.147, -1.02 + 0.21 * i], [0.076, 0.25, 0.055], BLACK)
    }
  }
  return part.finish().translate(0, 1.3, -0.08)
}

function thigh(p: Proportions, c: Livery, mobile: boolean) {
  const part = new Part()
  const l = p.thigh
  const w = p.width
  part.barrel([0, -0.16, 0], 0.51 * w, 1.04 * w, METAL, 'x', 10)
  part.plate([0, -l * 0.46, 0], [1.12 * w, l * 0.94, 1.18], IRON, { bevel: 0.23 })
  part.plate([0, -l * 0.41, -0.46], [1.22 * w, l * 0.69, 0.79], c.armor, {
    rotation: [0.1, 0, 0],
    bevel: 0.19,
  })
  part.plate([0, -l * 0.42, 0.5], [1.06 * w, l * 0.69, 0.56], c.secondary, {
    rotation: [-0.1, 0, 0],
    bevel: 0.13,
  })
  part.plate([0, -l * 0.37, 0.7], [0.83 * w, l * 0.5, 0.36], c.armor, { rotation: [-0.1, 0, 0], bevel: 0.13 })
  part.plate([0, -l * 0.68, 0.56], [0.96 * w, 0.33, 0.52], c.accent, { bevel: 0.075 })
  part.barrel([0, -l, 0], 0.43 * w, 1.16 * w, METAL, 'x', mobile ? 8 : 12)
  for (const side of [-1, 1]) {
    part.barrel([side * 0.59 * w, -l, 0], 0.32 * w, 0.15, IRON, 'x', 8)
  }
  return part.finish()
}

function shin(frame: Frame, p: Proportions, c: Livery, mobile: boolean) {
  const part = new Part()
  const l = p.shin
  const w = p.width
  part.plate([0, -l * 0.53, 0], [1.03 * w, l * 0.94, 1.05], IRON, { bevel: 0.2 })
  part.plate([0, -l * 0.16, -0.46], [1.26 * w, 0.84, 0.86], c.accent, {
    bevel: 0.18,
    rotation: [-0.13, 0, 0],
  })
  part.plate([0, -l * 0.53, -0.39], [1.22 * w, l * 0.71, 0.91], c.armor, {
    bevel: 0.19,
    rotation: [0.09, 0, 0],
  })
  part.plate([0, -l * 0.72, -0.56], [0.93 * w, 0.46, 0.72], c.secondary, { bevel: 0.11 })
  part.plate([0, -l * 0.43, 0.36], [1.15 * w, l * 0.65, 0.83], c.secondary, {
    bevel: 0.17,
    rotation: [-0.14, 0, 0],
  })
  part.plate([0, -l * 0.42, 0.7], [0.89 * w, l * 0.47, 0.53], c.armor, {
    bevel: 0.12,
    rotation: [-0.1, 0, 0],
  })
  part.plate([0, -l * 0.41, 0.96], [0.58 * w, 0.6, 0.16], VOID, { bevel: 0.06 })
  for (let i = 0; i < (mobile ? 2 : 4); i++) {
    part.box([0, -l * 0.51 + i * (mobile ? 0.26 : 0.115), 1.061], [0.4 * w, 0.055, 0.055], METAL)
  }
  part.box([0, -l * 0.64, 0.924], [0.5 * w, 0.1, 0.034], c.glow, 1.35)
  for (const side of [-1, 1]) {
    part.barrel([side * 0.46 * w, -l * 0.6, 0.38], 0.115, l * 0.84, METAL, 'y', 8)
    part.barrel([side * 0.46 * w, -l * 0.36, 0.38], 0.18, l * 0.38, IRON, 'y', 8)
    if (frame === 2) {
      part.plate([side * 0.57 * w, -l * 0.6, 0.22], [0.45, 1.16, 0.94], c.accent, { bevel: 0.14 })
    }
  }
  return part.finish()
}

function foot(frame: Frame, p: Proportions, c: Livery, mobile: boolean) {
  const part = new Part()
  const height = p.ankle
  const w = p.width
  const toe = frame === 1 ? -0.53 : -0.67
  part.plate([0, -height + 0.16, -0.26], [1.47 * w, 0.32, 2.35], VOID, { bevel: 0.083, taper: 1 })
  part.plate([0, -height + 0.4, toe], [1.36 * w, 0.56, 1.51], c.armor, { bevel: 0.14, taper: 0.9 })
  part.plate([0, -height + 0.37, 0.6], [1.21 * w, 0.53, 0.79], c.secondary, { bevel: 0.12 })
  part.plate([0, -height + 0.52, 0.53], [0.9 * w, 0.46, 0.83], c.armor, { bevel: 0.13 })
  part.plate([0, -0.07, 0.08], [0.89 * w, 0.48, 1.02], IRON, { bevel: 0.13 })
  part.box([0, -height + 0.38, 1.006], [0.57 * w, 0.09, 0.031], c.accent)
  for (const side of [-1, 1]) {
    part.box([side * 0.35 * w, -height + 0.43, toe - 0.755], [0.19, 0.11, 0.029], c.accent)
    if (!mobile) {
      for (let i = 0; i < 3; i++) {
        part.box([side * 0.73 * w, -height + 0.13, -0.88 + i * 0.33], [0.073, 0.11, 0.14], METAL)
      }
    }
  }
  return part.finish()
}

function armorMaterial() {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.44,
    metalness: 0.51,
  })
  // Emissive markings share the same draw as the armor they sit on.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float signalStrength; varying vec3 vHull;\nvarying float vSignalStrength;',
      )
      .replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvSignalStrength = signalStrength; vHull=position;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSignalStrength; varying vec3 vHull;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 cell=fract(floor(vHull*31.0)*.1031);
        cell+=dot(cell,cell.yzx+33.33);
        float grain=fract((cell.x+cell.y)*cell.z);
        vec2 q=(vHull.xy+vec2(.42,.69)*vHull.z)*vec2(1.41,2.24);
        vec2 d=abs(fract(q)-.5);
        float line=1.0-smoothstep(.012,.047,min(d.x,d.y));
        float nearView=1.0-smoothstep(.07,.36,length(fwidth(vHull)));
        float wear=grain>.978?.58:.93+.07*grain;
        diffuseColor.rgb*=mix(1.0,wear-line*.23,nearView);
      `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vSignalStrength;',
      )
  }
  return material
}

function exhaustGeometry(mobile: boolean) {
  const profile = [
    [0.58, 0],
    [0.71, 0.08],
    [0.63, 0.26],
    [0.4, 0.56],
    [0.17, 0.84],
    [0, 1],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  return new THREE.LatheGeometry(profile, mobile ? 8 : 12).rotateX(PI / 2)
}

function exhaustMaterial(glow: Paint) {
  return new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color(glow) } },
    vertexShader: `
      varying vec3 viewNormal;
      varying vec3 viewDirection;
      varying float lengthwise;
      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        viewNormal = normalMatrix * normal;
        viewDirection = -viewPosition.xyz;
        lengthwise = position.z;
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 tint;
      varying vec3 viewNormal;
      varying vec3 viewDirection;
      varying float lengthwise;
      void main() {
        float facing = pow(abs(dot(normalize(viewNormal), normalize(viewDirection))), 0.7);
        float fade = (1.0 - smoothstep(0.05, 1.0, lengthwise)) * facing;
        vec3 core = mix(tint, vec3(0.85, 0.97, 1.0), pow(1.0 - lengthwise, 3.0));
        gl_FragColor = vec4(core, fade * 0.76);
        #include <colorspace_fragment>
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  })
}

function bladeGeometry(glow: Paint) {
  const part = new Part()
  const base: XYZ = [0, 0, 0]
  const back: XYZ = [0, 0.02, -0.3]
  const tip: XYZ = [0, -1, 0.62]
  const left: XYZ = [-0.26, -0.24, 0.19]
  const right: XYZ = [0.26, -0.24, 0.19]
  part.face([base, right, tip], 0xe8fbff)
  part.face([base, tip, left], 0xe8fbff)
  part.face([back, tip, right], glow)
  part.face([back, left, tip], glow)
  part.face([base, back, right], glow)
  part.face([base, left, back], glow)
  return part.finish()
}

function build(frame: Frame, enemy: boolean, mobile: boolean) {
  const p = proportions[frame]
  const c = livery(frame, enemy)
  const sides = [-1, 1].map((side) => ({
    shoulder: shoulder(frame, side, p, c, enemy, mobile),
    arm: arm(frame, side, p, c),
    forearm: forearm(side, p, c),
  }))
  const geometry = {
    torso: torso(frame, p, c, enemy, mobile),
    head: head(frame, p, c),
    thigh: thigh(p, c, mobile),
    shin: shin(frame, p, c, mobile),
    foot: foot(frame, p, c, mobile),
    rifle: rifle(frame, c, mobile),
    exhaust: exhaustGeometry(mobile),
    blade: bladeGeometry(c.glow),
  }
  const materials = {
    armor: armorMaterial(),
    exhaust: exhaustMaterial(c.glow),
    blade: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false }),
  }
  return { geometry, sides, materials, references: 0 }
}

type Model = ReturnType<typeof build>
const models = new Map<string, Model>()

export function acquireMechModel(frame: Frame, enemy: boolean, mobile: boolean) {
  const key = `${frame}:${enemy}:${mobile}`
  let model = models.get(key)
  if (!model) {
    model = build(frame, enemy, mobile)
    models.set(key, model)
  }
  model.references++
  return model
}

export function releaseMechModel(model: Model) {
  if (--model.references !== 0) return
  for (const [key, cached] of models) {
    if (cached !== model) continue
    models.delete(key)
    break
  }
  for (const geometry of Object.values(model.geometry)) geometry.dispose()
  for (const side of model.sides) {
    for (const geometry of Object.values(side)) geometry.dispose()
  }
  for (const material of Object.values(model.materials)) material.dispose()
}
