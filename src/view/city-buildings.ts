import { CutAtlas } from './city-cuts'
import { unpackImpact } from '../game/impacts'
import * as THREE from 'three'
import { blocks } from '../game/map'
import type { Block, Point } from '../game/types'
import { type CityArt, type Part, part, random } from './city-batch'

type Slot = { mesh: THREE.InstancedMesh; index: number; pose: Part; visible: boolean }
type Panel = Slot & { id: number; uv: [number, number, number, number] }

export type Building = {
  block: Block
  storeys: number
  panel: Panel[]
  roof: Slot[]
  interior: Part[]
  cracks: Part[]
  damage: number
  contact?: Point
}

type Style = {
  masonry: [number, number, number]
  glass: [number, number, number]
  roof: number
  gap: number
  bottom: number
  top: number
}
const styles: Style[] = [
  { masonry: [166, 166, 154], glass: [89, 111, 123], roof: 0x858881, gap: 0.17, bottom: 0.27, top: 0.13 },
  { masonry: [132, 143, 150], glass: [101, 130, 151], roof: 0x838e94, gap: 0.05, bottom: 0.14, top: 0.05 },
  { masonry: [143, 120, 109], glass: [92, 112, 116], roof: 0x817871, gap: 0.2, bottom: 0.29, top: 0.1 },
  { masonry: [180, 175, 161], glass: [90, 121, 127], roof: 0x8b8b81, gap: 0.26, bottom: 0.2, top: 0.08 },
  { masonry: [147, 154, 148], glass: [94, 111, 118], roof: 0x787f7e, gap: 0.17, bottom: 0.38, top: 0.16 },
  { masonry: [156, 163, 164], glass: [91, 122, 141], roof: 0x81898a, gap: 0.095, bottom: 0.2, top: 0.08 },
]

function facade(art: CityArt, style: Style, index: number) {
  const size = 192
  const pixels = new Uint8Array(size * size * 4)
  const noise = random(700 + index)
  const bayTints = Array.from({ length: 16 }, () => noise())
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x / size) * 4) % 1
      const v = ((y / size) * 4) % 1
      const bay = Math.floor((x / size) * 4) + 4 * Math.floor((y / size) * 4)
      const variation = bayTints[bay]
      const window = u > style.gap && u < 1 - style.gap && v > style.bottom && v < 1 - style.top
      const edge = Math.min(u - style.gap, 1 - style.gap - u, v - style.bottom, 1 - style.top - v)
      const mullion =
        window && (edge < 0.03 || Math.abs(u - 0.5) < 0.019 || (index === 1 && Math.abs(v - 0.55) < 0.018))
      let tone = (noise() - 0.5) * 13
      if (window) {
        tone += mullion ? -33 : (v - 0.39) * 29 + (variation - 0.52) * 66
        if (!mullion && (variation > 0.8 || (v > 0.71 && variation > 0.49))) {
          tone += Math.sin(y * 1.48) * 6 + 20
        }
        if (variation < 0.22 && v < 0.52 + Math.sin(u * 12 + bay) * 0.13) tone -= 15
      } else {
        if (index === 2 && (y % 6 === 0 || (x + 5 * Math.floor(y / 6)) % 14 === 0)) tone -= 16
        if ((index === 0 || index === 3 || index === 5) && v < 0.047) tone -= 18
        if (index === 4 && x % 4 === 0) tone -= 13
        if (Math.abs(v - style.bottom) < 0.023) tone += 15
      }
      const base = window ? style.glass : style.masonry
      const p = (y * size + x) * 4
      for (let c = 0; c < 3; c++) pixels[p + c] = THREE.MathUtils.clamp(base[c] + tone, 0, 255)
      pixels[p + 3] = window && !mullion ? 255 : 0
    }
  }
  const map = art.own(new THREE.DataTexture(pixels, size, size))
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.anisotropy = art.mobile ? 2 : 8
  map.needsUpdate = true
  const material = art.own(
    new THREE.MeshStandardMaterial({
      map,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.08,
    }),
  )
  material.shadowSide = THREE.DoubleSide
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute vec4 cityWindowTile;\n${shader.vertexShader}`.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\nvMapUv = vMapUv * cityWindowTile.xy + cityWindowTile.zw;',
    )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.27, diffuseColor.a);',
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec3 skyRay = transformDirectionByInverseViewMatrix(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float viewFresnel = pow(1.0 - max(0.0, dot(normalize(vViewPosition), normal)), 3.0);
        vec3 skyReflection = mix(vec3(0.15, 0.19, 0.23), vec3(0.40, 0.49, 0.61), smoothstep(-0.09, 0.72, skyRay.y));
        if(gl_FrontFacing) totalEmissiveRadiance += skyReflection * diffuseColor.a * (0.035 + 0.20 * viewFresnel);
        else diffuseColor.rgb*=.065;`,
      )
  }
  return material
}

function panelPose(block: Block, face: number, u: number, y: number, w: number, h: number, offset = 0): Part {
  switch (face) {
    case 0:
      return { ...part(block.x + u, y, block.z + block.d / 2 + offset, w, h, 1), ry: 0 }
    case 1:
      return { ...part(block.x + block.w / 2 + offset, y, block.z - u, w, h, 1), ry: Math.PI / 2 }
    case 2:
      return { ...part(block.x - u, y, block.z - block.d / 2 - offset, w, h, 1), ry: Math.PI }
    default:
      return { ...part(block.x - block.w / 2 - offset, y, block.z + u, w, h, 1), ry: -Math.PI / 2 }
  }
}

const hidden = new THREE.Matrix4().makeScale(0, 0, 0)

type Pending = { id: number; pose: Part; slots: Slot[] }

export class Buildings {
  readonly list: Building[] = []
  private readonly dirty = new Set<THREE.InstancedMesh>()
  private readonly crackBatch: THREE.InstancedMesh
  private readonly interiorBatch: THREE.InstancedMesh
  private readonly atlas: CutAtlas
  private readonly row: THREE.InstancedBufferAttribute
  private interiorsDirty = false
  private cracksDirty = false

  constructor(private readonly art: CityArt) {
    const roof: Pending[] = []
    let interiorCapacity = 0
    const panels: Panel[][] = styles.map(() => [])
    const unit = art.own(new THREE.PlaneGeometry())
    this.atlas = new CutAtlas(art)
    for (const b of blocks) {
      const rng = random(44721 + b.id * 1039)
      const style = styles[b.style]
      const storeys = Math.max(2, Math.round((b.h - 1.18) / 3.65))
      const wall = b.h - 1.15
      const floor = wall / storeys
      const building: Building = {
        block: b,
        storeys,
        panel: [],
        roof: [],
        interior: [],
        cracks: [],
        damage: 0,
      }
      this.list.push(building)
      const tileU = Math.floor(rng() * 4) * 0.25
      const tileY = Math.floor(rng() * 4) * 0.25
      const color = new THREE.Color().setScalar(0.79 + rng() * 0.21).getHex()
      for (let face = 0; face < 4; face++) {
        const span = face % 2 === 0 ? b.w : b.d
        const bays = Math.max(3, Math.round(span / (b.style === 1 ? 3.15 : 3.8)))
        const bands = Math.ceil(storeys / (art.mobile ? 4 : 3))
        const sectors = bays > 12 ? 4 : 3
        const line = panels[b.style]

        for (let j = 0; j < bands; j++) {
          const lo = Math.floor((j * storeys) / bands)
          const hi = Math.floor(((j + 1) * storeys) / bands)
          const y = ((lo + hi) * floor) / 2
          for (let k = 0; k < sectors; k++) {
            const left = Math.floor((k * bays) / sectors)
            const right = Math.floor(((k + 1) * bays) / sectors)
            const u = ((right + left) / bays / 2 - 0.5) * span
            const pose = panelPose(
              b,
              face,
              u,
              y,
              (span * (right - left)) / bays + 0.015,
              (hi - lo) * floor + 0.015,
            )
            pose.color = color
            const panel = {
              mesh: null as unknown as THREE.InstancedMesh,
              index: line.length,
              pose,
              visible: true,
              id: b.id,
              uv: [(right - left) * 0.25, (hi - lo) * 0.25, tileU + left * 0.25, tileY + lo * 0.25],
            } satisfies Panel
            line.push(panel)
            building.panel.push(panel)
          }
        }
      }

      function roofPart(p: Part) {
        roof.push({ id: b.id, pose: p, slots: building.roof })
      }
      function internal(p: Part) {
        building.interior.push(p)
        interiorCapacity++
      }
      roofPart(part(b.x, wall + 0.3, b.z, b.w, 0.6, b.d, style.roof))
      roofPart(part(b.x, wall + 0.58, b.z - b.d * 0.2, b.w * 0.24, 1.12, b.d * 0.24, 0x848988))
      for (const edge of [-1, 1]) {
        roofPart(part(b.x, wall + 0.78, b.z + edge * (b.d / 2 - 0.25), b.w, 0.67, 0.5, style.roof))
        roofPart(part(b.x + edge * (b.w / 2 - 0.25), wall + 0.78, b.z, 0.5, 0.67, b.d - 0.5, style.roof))
      }
      if (b.h > 21 || rng() > 0.52) {
        const housing = 0.11 * b.w
        for (let n = 0; n < (art.mobile ? 2 : 4); n++) {
          const dx = (n - 0.9) * housing * 1.26
          roofPart(part(b.x + dx, wall + 0.8, b.z + b.d * 0.23, housing, 0.94, 1.44, 0xa2a7a5))
          if (!art.mobile)
            roofPart(part(b.x + dx, wall + 1.16, b.z + b.d * 0.23, housing * 0.68, 0.17, 0.87, 0x555e61))
        }
      }
      for (let n = 1; n <= storeys; n++) {
        const tone = [0xa19b8e, 0x8d8a80, 0xa6a295][Math.floor(rng() * 3)]
        internal(part(b.x, n * floor - 0.33, b.z, b.w - 0.22, 0.47, b.d - 0.23, tone))
        if (n % 2 === 0)
          internal(part(b.x, n * floor - 0.79, b.z + b.d * 0.24, b.w - 0.5, 0.37, 0.54, 0x5d6263))
      }
      internal(
        part(b.x - b.w * 0.13, wall * 0.49, b.z + b.d * 0.07, b.w * 0.34, wall * 0.98, b.d * 0.28, 0x717370),
      )
      for (const x of [-1, 1])
        for (const z of [-1, 1]) {
          internal(
            part(
              b.x + x * (b.w / 2 - 1.05),
              wall / 2,
              b.z + z * (b.d / 2 - 1.05),
              0.68,
              wall,
              0.68,
              0x989789,
            ),
          )
        }
    }

    for (const [index, list] of panels.entries()) {
      const geometry = art.own(unit.clone())
      geometry.setAttribute(
        'cityWindowTile',
        new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((p) => p.uv)), 4),
      )
      const mesh = art.batch(
        `Building facades ${index + 1}`,
        geometry,
        facade(art, styles[index], index),
        list.length,
        true,
      )
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.atlas.bind(
        mesh,
        list.map((p) => p.id),
      )
      for (const p of list) {
        p.mesh = mesh
        art.write(mesh, p.index, p.pose)
      }
      mesh.computeBoundingSphere()
      this.dirty.add(mesh)
    }
    this.makeSlots('Building roofs and ventilation plant', roof, art.paintedStone(), true)
    this.interiorBatch = art.batch(
      'Exposed floors, columns and cores',
      art.own(art.box.clone()),
      art.paintedStone(),
      interiorCapacity,
      true,
    )
    this.row = this.atlas.bind(this.interiorBatch, [])
    ;(this.interiorBatch.material as THREE.MeshStandardMaterial).color.setScalar(0.39)
    this.interiorBatch.count = 0
    this.interiorBatch.visible = false
    this.interiorBatch.frustumCulled = false
    this.interiorBatch.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.crackBatch = art.batch(
      'Fractures in the building skin',
      art.box,
      art.standard(0xffffff, 0.95),
      blocks.length * 112,
    )
    this.crackBatch.frustumCulled = false
    this.crackBatch.count = 0
    this.crackBatch.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.signs(unit)
    this.flush()
  }

  private makeSlots(
    name: string,
    definitions: Pending[],
    material: THREE.Material,
    cast: boolean,
    geometry = this.art.box as THREE.BufferGeometry,
  ) {
    const mesh = this.art.batch(
      name,
      geometry === this.art.box ? this.art.own(geometry.clone()) : geometry,
      material,
      definitions.length,
      cast,
    )
    this.atlas.bind(
      mesh,
      definitions.map((d) => d.id),
    )
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    definitions.forEach(({ pose, slots }, index) => {
      this.art.write(mesh, index, pose)
      slots.push({ mesh, index, pose, visible: true })
    })
    mesh.computeBoundingSphere()
    this.dirty.add(mesh)
    return mesh
  }

  private signs(unit: THREE.BufferGeometry) {
    if (typeof document === 'undefined') return
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 640
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const signs = [
      ['押上駅', 'OSHIAGE STATION', '#394d56'],
      ['東京ソラマチ', 'TOKYO SOLAMACHI', '#44555c'],
      ['とうきょうスカイツリー駅', 'TOKYO SKYTREE STATION', '#344b54'],
      ['すみだ珈琲', 'SUMIDA COFFEE', '#725b4a'],
      ['押上通り', 'OSHIAGE DORI', '#4a5f57'],
      ['北十間川', 'KITAJUKKEN RIVER', '#435c67'],
      ['東都ビル', 'TOHTO BUILDING', '#67645b'],
      ['業平商店街', 'NARIHIRA', '#76544c'],
    ] as const
    signs.forEach(([title, english, color], i) => {
      const x = (i % 2) * 512
      const y = Math.floor(i / 2) * 160
      ctx.fillStyle = color
      ctx.fillRect(x, y, 512, 160)
      ctx.fillStyle = '#acb0a6'
      ctx.fillRect(x + 5, y + 5, 502, 3)
      ctx.fillRect(x + 5, y + 151, 502, 3)
      ctx.fillStyle = '#e0e1d9'
      ctx.textAlign = 'center'
      ctx.font = 'bold 46px sans-serif'
      ctx.fillText(title, x + 256, y + 76, 476)
      ctx.fillStyle = '#c8d1cc'
      ctx.font = '22px sans-serif'
      ctx.fillText(english, x + 256, y + 117, 468)
    })
    const tile: number[] = []
    const definitions: Pending[] = []
    const entries = [
      [0, 0, 0],
      [1, 1, 0],
      [3, 2, 0],
      [4, 2, 2],
      [5, 3, 0],
      [6, 4, 1],
      [7, 5, 0],
      [77, 6, 0],
      [167, 7, 2],
    ]
    for (const [id, index, face] of entries) {
      const building = this.list[id]
      if (!building) continue
      const pose = panelPose(
        building.block,
        face,
        0,
        index < 3 ? 7.6 : 4.4,
        index < 3 ? 20.0 : 9.2,
        index < 3 ? 4.4 : 2.8,
        0.072,
      )
      definitions.push({ id, pose, slots: building.roof })
      tile.push((index % 2) * 0.5, (3 - Math.floor(index / 2)) * 0.25)
    }
    const map = this.art.own(new THREE.CanvasTexture(canvas))
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = this.art.mobile ? 2 : 8
    const geometry = this.art.own(unit.clone())
    geometry.setAttribute('citySignTile', new THREE.InstancedBufferAttribute(new Float32Array(tile), 2))
    const material = this.art.own(new THREE.MeshStandardMaterial({ map, roughness: 0.79 }))
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = `attribute vec2 citySignTile;\n${shader.vertexShader}`.replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\nvMapUv = vMapUv * vec2(0.494, 0.244) + citySignTile + vec2(0.003);',
      )
    }
    this.makeSlots('Station and shop signs', definitions, material, false, geometry)
  }

  private toggle(slot: Slot, visible: boolean) {
    if (slot.visible === visible) return
    slot.visible = visible
    if (visible) this.art.write(slot.mesh, slot.index, slot.pose)
    else slot.mesh.setMatrixAt(slot.index, hidden)
    this.dirty.add(slot.mesh)
  }

  private fracture(building: Building, codes: readonly number[]) {
    const b = building.block
    building.cracks.length = 0
    const cuts = codes.map((code) => unpackImpact(b, code))
    for (const [index, c] of cuts.entries()) {
      const rng = random(38197 + b.id * 487 + index * 67)
      for (let face = 0; face < 4; face++) {
        const normal = face % 2 ? c.x - b.x : c.z - b.z
        const inset = (face % 2 ? b.w : b.d) * 0.5 - (face >= 2 ? -normal : normal)
        if (inset > c.radius) continue
        const extent = (face % 2 ? b.d : b.w) / 2
        const centerU = [c.x - b.x, b.z - c.z, b.x - c.x, c.z - b.z][face]
        const r = Math.sqrt(c.radius * c.radius - inset * inset)
        if (r < 0.45) continue
        for (let i = 0; i < 13; i++) {
          const heading = (i * 6.283) / 13 + rng() * 0.29
          let u = centerU + Math.cos(heading) * (r + 0.04),
            y = c.y + Math.sin(heading) * (r + 0.04)
          const splinter = i % 3 === 0
          // Jagged returns give a breach thickness from oblique angles.
          const lip = panelPose(b, face, u, y, 0.29 + rng() * 0.48, 0.37 + rng() * 0.69, -0.12)
          lip.d = 0.32 + rng() * 0.63
          lip.rz = heading + rng() * 0.48
          lip.rx = (rng() - 0.5) * 0.4
          lip.color = [0x554f46, 0x776e61, 0x383734, 0x494441][i % 4]
          if (
            y > 0.35 &&
            y < b.h - 1.18 &&
            Math.abs(u) < extent - 0.3 &&
            !cuts.some(
              (other, k) =>
                k !== index &&
                Math.hypot(other.x - lip.x, other.y - lip.y, other.z - lip.z) < other.radius + 0.4,
            )
          )
            building.cracks.push(lip)
          for (let j = 0; j < (splinter ? 1 : 3); j++) {
            const angle = heading + (rng() - 0.5) * 0.8
            const length = splinter ? 0.54 + rng() * 0.69 : 0.17 + rng() * 0.64
            const vx = Math.cos(angle) * length * (splinter ? -1 : 1),
              vy = Math.sin(angle) * length * (splinter ? -1 : 1)
            if (Math.abs(u + vx) > extent || y + vy < 0.1 || y + vy > b.h - 1.16) break
            const pose = panelPose(
              b,
              face,
              u + vx / 2,
              y + vy / 2,
              splinter ? 0.088 : 0.073 - j * 0.018,
              length + 0.043,
              0.052,
            )
            pose.color = splinter ? 0x50433a : 0x211e1c
            pose.rz = Math.atan2(-vx, vy)
            pose.d = splinter ? 0.17 : 0.051
            if (splinter) pose.rx = (rng() - 0.5) * 0.57
            if (
              !cuts.some(
                (other, k) =>
                  k !== index &&
                  Math.hypot(other.x - pose.x, other.y - pose.y, other.z - pose.z) < other.radius + 0.12,
              )
            )
              building.cracks.push(pose)
            u += vx
            y += vy
          }
        }
      }
    }
  }

  setDamage(building: Building, damage: number, codes: readonly number[]) {
    const wasExposed = building.damage > 0 && building.damage < 1
    const exposed = damage > 0 && damage < 1
    if (exposed !== wasExposed) this.interiorsDirty = true
    building.damage = damage
    building.contact = codes.length ? unpackImpact(building.block, codes[codes.length - 1]) : undefined
    this.atlas.update(building.block.id, exposed ? codes : [])
    if (exposed) this.fracture(building, codes)
    else building.cracks.length = 0
    for (const panel of building.panel) this.toggle(panel, damage < 1)
    for (const slot of building.roof) this.toggle(slot, damage < 1)
    this.cracksDirty = true
  }

  flush() {
    if (this.interiorsDirty) {
      let count = 0
      for (const b of this.list) {
        if (b.damage <= 0 || b.damage >= 1) continue
        for (const pose of b.interior) {
          this.row.setX(count, b.block.id)
          this.art.write(this.interiorBatch, count++, pose)
        }
      }
      this.row.needsUpdate = true
      this.interiorBatch.count = count
      this.interiorBatch.visible = count > 0
      this.dirty.add(this.interiorBatch)
      this.interiorsDirty = false
    }
    if (this.cracksDirty) {
      let count = 0
      for (const b of this.list) {
        for (const pose of b.cracks) {
          if (count >= this.crackBatch.instanceMatrix.count) break
          this.art.write(this.crackBatch, count++, pose)
        }
      }
      this.crackBatch.count = count
      this.dirty.add(this.crackBatch)
      this.cracksDirty = false
    }
    for (const mesh of this.dirty) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    this.dirty.clear()
  }
}
