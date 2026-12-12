import * as THREE from 'three'
import type { Point } from '../game/types'
import { type CityArt, type Part, part, random } from './city-batch'
import type { Building } from './city-buildings'

type Particle = Point & {
  id: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  size: number
  seed: number
  density: number
  spread: number
}

type Fragment = {
  id: number
  pose: Part
  vx: number
  vy: number
  vz: number
  age: number
  rest: number
  size: number
  spin: number
  glass: boolean
  collapse: boolean
  puff: boolean
}

type Storey = {
  height: number
  release: number
  tilt: number
  twist: number
  slide: number
  frame: Part[]
  walls: Part[]
  landed: number
  split: boolean
}

type Fall = {
  building: Building
  age: number
  driftX: number
  driftZ: number
  storeys: Storey[]
  random: () => number
}

const stoneTints = [0xa5a094, 0x817d73, 0xaaa396, 0x929793, 0x6f6d66]
const glassTints = [0x6f8b99, 0xa7b9c0, 0x425c69, 0x88a1ae]
const wallTints = [0xa0a094, 0x868f95, 0x977e71, 0xaca79a, 0x929992, 0x9da4a7]
const maxStoreys = 28
const maxFrameParts = 6

function uploadPrefix(attribute: THREE.BufferAttribute, count: number) {
  attribute.clearUpdateRanges()
  attribute.addUpdateRange(0, count * attribute.itemSize)
  attribute.needsUpdate = true
}

function dustTexture(art: CityArt) {
  const size = 64
  const next = random(5187)
  const noise = Array.from({ length: 16 * 16 }, () => next())
  const pixels = new Uint8Array(size * size)
  const fade = (n: number) => n * n * (3 - 2 * n)
  const sample = (x: number, y: number, frequency: number) => {
    const u = (x * frequency) / size
    const v = (y * frequency) / size
    const i = Math.floor(u)
    const j = Math.floor(v)
    const at = (dx: number, dy: number) => noise[((j + dy) % frequency) * 16 + ((i + dx) % frequency)]
    const a = THREE.MathUtils.lerp(at(0, 0), at(1, 0), fade(u - i))
    const b = THREE.MathUtils.lerp(at(0, 1), at(1, 1), fade(u - i))
    return THREE.MathUtils.lerp(a, b, fade(v - j))
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      pixels[y * size + x] = 255 * (sample(x, y, 4) * 0.55 + sample(y, x, 8) * 0.3 + sample(x, y, 16) * 0.15)
    }
  }
  const texture = art.own(new THREE.DataTexture(pixels, size, size, THREE.RedFormat))
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

class Dust {
  private readonly geometry: THREE.BufferGeometry
  private readonly positions: THREE.BufferAttribute
  private readonly shape: THREE.BufferAttribute
  private readonly pool: Particle[] = []
  private readonly viewport = new THREE.Vector2()
  private readonly capacity: number
  private cursor = 0

  constructor(art: CityArt) {
    this.capacity = art.mobile ? 168 : 420
    this.geometry = art.own(new THREE.BufferGeometry())
    this.positions = new THREE.BufferAttribute(new Float32Array(this.capacity * 3), 3).setUsage(
      THREE.DynamicDrawUsage,
    )
    this.shape = new THREE.BufferAttribute(new Float32Array(this.capacity * 4), 4).setUsage(
      THREE.DynamicDrawUsage,
    )
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('dustShape', this.shape)
    this.geometry.setDrawRange(0, 0)
    const material = art.own(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: true,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          pixelScale: { value: 430 },
          maxSize: { value: art.mobile ? 105 : 190 },
          dustMap: { value: dustTexture(art) },
        },
        vertexShader: `
        attribute vec4 dustShape;
        uniform float pixelScale;
        uniform float maxSize;
        varying vec4 vDust;
        varying vec2 vGround;
        #include <fog_pars_vertex>
        void main() {
          vDust = dustShape;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float scale = pixelScale * projectionMatrix[1][1] / max(3.0, -mvPosition.z);
          gl_PointSize = clamp(dustShape.x * scale, 1.0, maxSize);
          vGround = vec2(position.y, gl_PointSize / scale * viewMatrix[1][1]);
          #include <fog_vertex>
        }`,
        fragmentShader: `
        uniform sampler2D dustMap;
        varying vec4 vDust;
        varying vec2 vGround;
        #include <fog_pars_fragment>
        void main() {
          vec2 p = (gl_PointCoord - 0.5) * 2.0;
          p.y *= vDust.w;
          float c = cos(vDust.z), s = sin(vDust.z);
          vec2 q = mat2(c, -s, s, c) * p;
          vec2 offset = fract(vDust.zz * vec2(0.34, 0.17));
          float cloud = texture2D(dustMap, q * 0.34 + offset).r;
          float detail = texture2D(dustMap, q * 0.61 - offset).r;
          float radius = length(p);
          float density = 1.0 - smoothstep(0.09, 0.91, radius + (cloud - 0.48) * 0.68);
          float edge = 1.0 - smoothstep(0.78, 0.99, radius);
          float altitude = vGround.x + (0.5 - gl_PointCoord.y) * vGround.y;
          float opacity = density * edge * smoothstep(-0.2, 1.3, altitude) * (0.61 + 0.48 * detail) * vDust.y;
          if (opacity < 0.006) discard;
          float lit = clamp(0.59 - dot(p, vec2(0.15, 0.44)) + (cloud - detail) * 0.60, 0.0, 1.0);
          vec3 color = mix(vec3(0.17, 0.15, 0.13), vec3(0.43, 0.39, 0.34), lit);
          gl_FragColor = vec4(color, opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      }),
    )
    const points = art.add(new THREE.Points(this.geometry, material), 'Rolling concrete dust')
    points.frustumCulled = false
    points.renderOrder = 3
    points.onBeforeRender = (renderer) => {
      renderer.getDrawingBufferSize(this.viewport)
      material.uniforms.pixelScale.value = this.viewport.y * 0.5
    }
  }

  emit(p: Particle) {
    if (this.pool.length < this.capacity) this.pool.push(p)
    else this.pool[this.cursor++ % this.capacity] = p
  }

  clear(id?: number) {
    if (id === undefined) {
      this.pool.length = 0
      this.cursor = 0
    } else {
      for (let i = this.pool.length - 1; i >= 0; i--) if (this.pool[i].id === id) this.pool.splice(i, 1)
    }
    if (this.pool.length === 0) this.geometry.setDrawRange(0, 0)
  }

  update(dt: number) {
    const drag = Math.exp(-dt * 0.68)
    let count = 0
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i]
      p.age += dt
      if (p.age >= p.life) {
        this.pool[i--] = this.pool[this.pool.length - 1]
        this.pool.pop()
        continue
      }
      const progress = p.age / p.life
      const roll = p.seed + p.age * 1.34
      p.x += (p.vx + Math.sin(roll) * 0.62) * dt
      p.z += (p.vz + Math.cos(roll) * 0.62) * dt
      p.y = Math.max(0.48, p.y + p.vy * dt)
      p.vx *= drag
      p.vz *= drag
      p.vy += (0.5 - progress * 1.27 - p.vy * 0.83) * dt
      const opacity = Math.min(1, p.age / 0.18) * (1 - progress) ** 1.4 * p.density
      this.positions.setXYZ(count, p.x, p.y, p.z)
      this.shape.setXYZW(
        count++,
        p.size * (0.68 + Math.sqrt(progress) * p.spread),
        opacity,
        roll,
        1 + 0.66 * progress,
      )
    }
    this.geometry.setDrawRange(0, count)
    if (count > 0) {
      uploadPrefix(this.positions, count)
      uploadPrefix(this.shape, count)
    }
  }
}

export class Destruction {
  private readonly active = new Map<number, Fall>()
  private readonly rubble = new Map<number, Part[]>()
  private readonly fragments: Fragment[] = []
  private readonly effectRandom = random(68921)
  private readonly decks: THREE.InstancedMesh
  private readonly walls: THREE.InstancedMesh
  private readonly chunks: THREE.InstancedMesh
  private readonly glass: THREE.InstancedMesh
  private readonly ruins: THREE.InstancedMesh
  private readonly footprints: THREE.InstancedMesh
  private readonly dust: Dust
  private readonly maxFalls: number
  private readonly maxFragments: number
  private readonly ruinsCamera = new THREE.Vector3(Infinity, 0, Infinity)
  private readonly rotation = new THREE.Matrix4()
  private readonly angles = new THREE.Euler()
  private readonly offset = new THREE.Vector3()
  private readonly piece = part(0, 0, 0, 1, 1, 1)
  private fragmentCursor = 0
  private rubbleDirty = false

  constructor(
    private readonly art: CityArt,
    buildingCount: number,
  ) {
    this.maxFalls = art.mobile ? 10 : 18
    this.maxFragments = art.mobile ? 190 : 450
    const chunk = art.own(new THREE.IcosahedronGeometry(0.68, 0))
    chunk.rotateY(Math.PI / 7)
    const splinter = art.own(new THREE.TetrahedronGeometry(0.8, 0))
    const stone = art.paintedStone()
    this.decks = this.dynamic(
      'Tilting and falling storeys',
      art.box,
      stone,
      this.maxFalls * maxStoreys * maxFrameParts,
      true,
    )
    const facade = art.standard(0xffffff, 0.83, 0.06)
    const edge = new THREE.Shape()
    edge.moveTo(-0.49, -0.44)
    edge.lineTo(-0.14, -0.5)
    edge.lineTo(0.1, -0.42)
    edge.lineTo(0.34, -0.49)
    edge.lineTo(0.5, -0.38)
    edge.lineTo(0.48, 0.21)
    edge.lineTo(0.4, 0.28)
    edge.lineTo(0.45, 0.44)
    edge.lineTo(0.14, 0.5)
    edge.lineTo(-0.16, 0.46)
    edge.lineTo(-0.36, 0.5)
    edge.lineTo(-0.5, 0.3)
    edge.closePath()
    const wallGeometry = art.own(new THREE.ExtrudeGeometry(edge, { depth: 1, bevelEnabled: false }))
    wallGeometry.translate(0, 0, -0.5)
    wallGeometry.clearGroups()
    facade.onBeforeCompile = (shader) => {
      shader.vertexShader = `varying vec3 vFallingWall;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float bays = max(1.0, floor(length(instanceMatrix[0].xyz) / 3.5 + 0.5));
        vFallingWall = vec3((position.x + 0.5) * bays, position.y + 0.5, abs(normal.z));`,
      )
      shader.fragmentShader = `varying vec3 vFallingWall;\n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        float bay = abs(fract(vFallingWall.x) - 0.5);
        float sill = smoothstep(0.24, 0.26, vFallingWall.y) * (1.0 - smoothstep(0.85, 0.87, vFallingWall.y));
        float windowMask = (1.0 - smoothstep(0.36, 0.39, bay)) * smoothstep(0.015, 0.030, bay);
        vec3 glassColor = vec3(0.13, 0.19, 0.22) * (0.71 + vFallingWall.y * 0.50);
        diffuseColor.rgb = mix(diffuseColor.rgb, glassColor, windowMask * sill * vFallingWall.z);`,
      )
    }
    this.walls = this.dynamic(
      'Breaking concrete and window facades',
      wallGeometry,
      facade,
      this.maxFalls * maxStoreys * 4,
      true,
    )
    this.chunks = this.dynamic('Airborne concrete and steel debris', chunk, stone, this.maxFragments, true)
    this.glass = this.dynamic(
      'Airborne glass shards',
      splinter,
      art.standard(0xffffff, 0.18, 0.48),
      this.maxFragments,
    )
    this.ruins = this.dynamic(
      'Settled concrete and rubble',
      chunk,
      stone,
      buildingCount * (art.mobile ? 90 : 169),
      true,
    )
    this.footprints = this.dynamic('Collapsed building footprints', art.box, stone, buildingCount)
    this.dust = new Dust(art)
  }

  private dynamic(
    name: string,
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
    shadow = false,
  ) {
    const mesh = this.art.batch(name, geo, material, capacity, shadow)
    mesh.count = 0
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    return mesh
  }

  chip(building: Building, point: Point, power: number): void {
    const b = building.block
    const strength = power >= 2 ? 1.48 : 1
    const dx = point.x - b.x
    const dz = point.z - b.z
    const edgeX = Math.abs(Math.abs(dx) - b.w / 2)
    const edgeZ = Math.abs(Math.abs(dz) - b.d / 2)
    const roof = b.h - point.y < Math.min(edgeX, edgeZ)
    const nx = roof || edgeZ < edgeX ? 0 : Math.sign(dx) || 1
    const nz = roof || nx !== 0 ? 0 : Math.sign(dz) || 1
    const next = this.effectRandom
    const count = Math.round((this.art.mobile ? 8 : 15) * strength)
    for (let i = 0; i < count; i++) {
      const glass = i % 3 === 2
      const grit = i % 3 === 0 || glass
      const size = (grit ? 0.065 + next() * 0.26 : 0.36 + next() ** 1.6 * 0.86) * strength
      const speed = (3.4 + next() * 8.5) * strength * (grit ? 1.42 : 0.83)
      const scatter = (next() - 0.5) * speed * 1.24
      const jitter = (next() - 0.5) * strength
      this.fragment(
        b.id,
        {
          x: point.x + nx * 0.12 - nz * jitter + (roof ? jitter : 0),
          y: point.y + (next() - 0.5) * 0.65 + (roof ? 0.25 : 0),
          z: point.z + nz * 0.12 + nx * jitter + (roof ? next() - 0.5 : 0),
        },
        size,
        nx * speed - nz * scatter + (roof ? scatter : 0),
        roof ? speed * 0.85 : (next() - 0.28) * speed * 0.94,
        nz * speed + nx * scatter + (roof ? (next() - 0.5) * speed : 0),
        glass,
        false,
      )
    }
    const puffs = Math.round((this.art.mobile ? 6 : 11) * strength)
    for (let i = 0; i < puffs; i++) {
      const side = (next() - 0.5) * 5.1 * strength
      const speed = (3.8 + next() * 6.4) * strength
      this.puff(
        b.id,
        point.x + nx * 0.28,
        point.y + 0.15,
        point.z + nz * 0.28,
        nx * speed - nz * side + (roof ? side : 0),
        roof ? speed * 0.56 : (next() - 0.32) * speed * 0.47,
        nz * speed + nx * side + (roof ? (next() - 0.5) * speed : 0),
        (1.62 + next() * 2.3) * strength,
        1.45 + next() * 1.45,
        0.62,
        1.92,
      )
    }
  }

  start(building: Building, distance: number) {
    const b = building.block
    if (this.active.has(b.id) || this.rubble.has(b.id)) return
    if (this.active.size >= this.maxFalls || distance > (this.art.mobile ? 380 : 600)) {
      this.settle(building)
      return
    }
    const next = random(21232 + b.id * 379)
    const contact = building.contact
    const direction = contact
      ? Math.atan2(contact.z - b.z, contact.x - b.x) + (next() - 0.5) * 0.46
      : next() * Math.PI * 2
    const count = Math.min(building.storeys, maxStoreys)
    const floorH = (b.h - 0.54) / count
    const storeys: Storey[] = []
    for (let n = 0; n < count; n++) {
      const height = n * floorH + 0.25
      const width = b.w * (0.92 + next() * 0.06)
      const depth = b.d * (0.93 + next() * 0.05)
      const frame = [
        part(0, 0, 0, width, n === count - 1 ? 0.82 : 0.52, depth, n % 2 ? 0x969187 : 0xa7a196),
        part(-width * 0.19, floorH * 0.41, depth * 0.08, width * 0.18, floorH * 0.83, depth * 0.18, 0x71736e),
        part(0, floorH * 0.82, -depth * 0.22, width * 0.88, 0.34, 0.54, 0x606764),
        part(
          width * 0.38,
          floorH * 0.39,
          depth * (n % 2 ? 0.36 : -0.37),
          0.69,
          floorH * 0.88,
          0.73,
          0x959187,
        ),
        part(
          -width * 0.37,
          floorH * 0.4,
          depth * (n % 2 ? -0.37 : 0.36),
          0.78,
          floorH * 0.91,
          0.66,
          0x928e83,
        ),
      ]
      if (n === count - 1) frame.push(part(0, floorH, 0, width * 1.03, 0.61, depth * 1.03, 0x8c8f89))
      const walls: Part[] = []
      for (let side = 0; side < 4; side++) {
        const yaw = (side * Math.PI) / 2
        const span = side % 2 ? depth : width
        const radial = side % 2 ? width : depth
        const wallWidth = span * (0.86 + next() * 0.12)
        const shift = (span - wallWidth) * (next() - 0.5)
        walls.push({
          ...part(
            Math.sin(yaw) * radial * 0.5 + Math.cos(yaw) * shift,
            floorH * 0.47,
            Math.cos(yaw) * radial * 0.5 - Math.sin(yaw) * shift,
            wallWidth,
            floorH * 0.94,
            0.43 + next() * 0.18,
            wallTints[b.style % wallTints.length],
          ),
          ry: yaw,
        })
      }
      storeys.push({
        height,
        release: 0.05 + n * 0.027 + next() * 0.055,
        tilt: 0.13 + next() * 0.24,
        twist: (next() - 0.5) * 0.38,
        slide: 1.9 + next() * 3.7,
        frame,
        walls,
        landed: -1,
        split: false,
      })
    }
    const fall: Fall = {
      building,
      storeys,
      age: 0,
      driftX: Math.cos(direction),
      driftZ: Math.sin(direction),
      random: next,
    }
    this.active.set(b.id, fall)
    this.emitGround(fall, 0.63)
    // Fine dust spills out of higher floors; the larger rolling cloud follows at ground impact.
    for (let n = 0; n < (this.art.mobile ? 11 : 21); n++) {
      const a = next() * Math.PI * 2
      const h = b.h * (0.05 + 0.58 * next())
      this.puff(
        b.id,
        b.x + Math.cos(a) * b.w * 0.37,
        h,
        b.z + Math.sin(a) * b.d * 0.37,
        Math.cos(a) * 5,
        1 + next() * 3,
        Math.sin(a) * 5,
        Math.min(18, 6 + next() * 9 + b.h * 0.033),
        5 + next() * 3,
        0.64,
        2.6,
      )
    }
  }

  cancel(id: number) {
    this.active.delete(id)
    if (this.rubble.delete(id)) this.rubbleDirty = true
    this.dust.clear(id)
    for (let i = this.fragments.length - 1; i >= 0; i--) {
      if (this.fragments[i].id === id) this.fragments.splice(i, 1)
    }
  }

  private fragment(
    id: number,
    origin: Point,
    size: number,
    vx: number,
    vy: number,
    vz: number,
    glass: boolean,
    collapse: boolean,
  ) {
    const next = this.effectRandom
    const tones = glass ? glassTints : stoneTints
    const pose = part(
      origin.x,
      Math.max(0.12, origin.y),
      origin.z,
      size * (0.82 + next() * 0.68),
      size * (0.46 + next() * 0.5),
      size * (glass ? 0.08 : 0.43 + next() * 0.38),
      tones[Math.floor(next() * tones.length)],
    )
    pose.ry = next() * Math.PI * 2
    pose.rx = next() * 2 - 1
    const f: Fragment = {
      id,
      pose,
      vx,
      vy,
      vz,
      age: 0,
      rest: 0,
      size,
      spin: (next() < 0.5 ? -1 : 1) * (2 + next() * (glass ? 14 : 6)),
      glass,
      collapse,
      puff: !glass && size > 0.53,
    }
    if (this.fragments.length < this.maxFragments) this.fragments.push(f)
    else this.fragments[this.fragmentCursor++ % this.maxFragments] = f
  }

  private puff(
    id: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    density: number,
    spread: number,
  ) {
    const seed = this.effectRandom() * 28
    this.dust.emit({ id, x, y, z, vx, vy, vz, size, life, density, spread, age: 0.035, seed })
  }

  private emitGround(fall: Fall, force: number) {
    const {
      building: { block: b },
      driftX,
      driftZ,
      random: next,
    } = fall
    const count = this.art.mobile ? 11 : 20
    for (let i = 0; i < count; i++) {
      const nx = i % 4 === 0 ? 1 : i % 4 === 2 ? -1 : 0
      const nz = i % 4 === 1 ? 1 : i % 4 === 3 ? -1 : 0
      const along = (next() - 0.5) * 0.94
      const x = b.x + (nx * 0.43 + nz * along) * b.w + driftX * force * 2.4
      const z = b.z + (nz * 0.43 + nx * along) * b.d + driftZ * force * 2.4
      const velocity = (6 + next() * 12) * force
      this.puff(
        b.id,
        x,
        0.8 + next() * (2.9 + force),
        z,
        nx * velocity + driftX * 3.2,
        1.5 + next() * 4.2,
        nz * velocity + driftZ * 3.2,
        (4.2 + (b.w + b.d) * (0.064 + 0.095 * next())) * (0.78 + force * 0.31),
        4.0 + next() * 3.1,
        0.73,
        2.3,
      )
    }
  }

  private breakStorey(fall: Fall, storey: Storey, x: number, y: number, z: number) {
    const {
      building: { block: b },
      random: next,
    } = fall
    const count = this.art.mobile ? 3 : 5
    for (let i = 0; i < count; i++) {
      const edge = storey.walls[(i + Math.floor(next() * 4)) % 4]
      const yaw = edge.ry ?? 0
      const along = (next() - 0.5) * edge.w * 0.8
      const origin = {
        x: x + edge.x + Math.cos(yaw) * along,
        y: y + edge.y * next(),
        z: z + edge.z - Math.sin(yaw) * along,
      }
      const speed = 2.5 + next() * 6.5
      const size = 0.38 + next() ** 1.7 * 2.45
      const vx = Math.sin(yaw) * speed + fall.driftX * 3.2
      const vz = Math.cos(yaw) * speed + fall.driftZ * 3.2
      this.fragment(b.id, origin, size, vx, -1.6 + next() * 4.5, vz, i === count - 1, true)
      if (i < 2 || (i === 2 && !this.art.mobile)) {
        this.puff(
          b.id,
          origin.x,
          origin.y,
          origin.z,
          vx * 0.65,
          0.85 + next() * 1.1,
          vz * 0.65,
          2.35 + next() * 3.2,
          2.5 + next() * 1.8,
          0.46,
          1.72,
        )
      }
    }
  }

  private settle(building: Building) {
    const b = building.block
    const next = random(92130 + b.id * 1077)
    const pile: Part[] = []
    const count = this.art.mobile ? 82 : 154
    for (let i = 0; i < count; i++) {
      const a = next() * Math.PI * 2
      const radius = Math.sqrt(next()) * (i % 5 === 0 ? 0.69 : 0.54)
      const volume = Math.sqrt((b.w * b.d) / 690) * Math.min(1.33, 0.91 + b.h * 0.009)
      const scale =
        (i < 10 ? 8 + (i % 3) : i % 3 === 0 ? 1 + next() * 1.7 : 1.5 + next() * 4.3) *
        volume *
        (this.art.mobile ? 1.15 : 1)
      const height = Math.min(3.4, (0.14 + next() * 0.38) * scale)
      const tint = stoneTints[Math.floor(next() * stoneTints.length)]
      pile.push({
        ...part(
          b.x + Math.cos(a) * b.w * radius,
          height * 0.44 + Math.max(0, 0.5 - radius) * Math.min(height, 1.25),
          b.z + Math.sin(a) * b.d * radius,
          scale * (0.9 + next() * 0.56),
          height,
          scale * (0.38 + next() * 0.56),
          tint,
        ),
        ry: a,
        rx: (next() - 0.5) * 0.47,
        rz: (next() - 0.5) * 0.43,
      })
    }
    const maxShards = this.art.mobile ? 7 : 12
    for (const f of this.fragments) {
      if (pile.length >= count + maxShards) break
      if (f.id !== b.id || !f.collapse || f.glass || f.rest === 0) continue
      if (Math.hypot(f.pose.x - b.x, f.pose.z - b.z) > Math.max(b.w, b.d) * 0.86) continue
      pile.push({ ...f.pose })
    }
    this.rubble.set(b.id, pile)
    this.rubbleDirty = true
  }

  private finish(mesh: THREE.InstancedMesh, count: number) {
    mesh.count = count
    if (count === 0) return
    uploadPrefix(mesh.instanceMatrix, count)
    if (mesh.instanceColor) uploadPrefix(mesh.instanceColor, count)
  }

  private drawStoreys(dt: number) {
    let decks = 0,
      walls = 0
    const { piece, rotation, angles, offset } = this
    for (const [id, fall] of this.active) {
      const {
        building: { block: b },
        driftX,
        driftZ,
      } = fall
      fall.age += dt
      const baseLean = Math.min(0.105, 0.36 * fall.age ** 2)
      let finished = true
      for (const [n, story] of fall.storeys.entries()) {
        const t = Math.max(0, fall.age - story.release)
        const groundAge = story.landed < 0 ? 0 : fall.age - story.landed
        finished &&= story.landed >= 0 && groundAge >= 0.53
        const crush = THREE.MathUtils.smoothstep(groundAge, 0.0, 0.58)
        const lean = (baseLean + story.tilt * Math.min(1, t * 1.45)) * (1 - crush * 0.87)
        const yaw = story.twist * Math.min(0.95, t)
        const rx = driftZ * lean
        const rz = -driftX * lean
        rotation.makeRotationFromEuler(angles.set(rx, yaw, rz))
        const drift = story.height * Math.sin(baseLean) + story.slide * t
        const x = b.x + driftX * drift - driftZ * t * story.twist * 3.4
        const z = b.z + driftZ * drift + driftX * t * story.twist * 3.4
        const drop = t * (1.55 + n * 0.055) + t * t * 10.8
        const scale = 1 - crush * 0.56
        const slab = story.frame[0]
        const ground =
          0.31 +
          crush * (0.35 + (n % 4) * 0.34) +
          (Math.abs(rotation.elements[1]) * slab.w + Math.abs(rotation.elements[9]) * slab.d) * 0.5 * scale
        const height = Math.max(ground, story.height * Math.cos(baseLean) - drop)
        if (!story.split && t >= 0.12) {
          story.split = true
          this.breakStorey(fall, story, x, height, z)
        }
        if (story.landed < 0 && height === ground && t >= 0.09) {
          story.landed = fall.age
          if (n === 0 || n % (this.art.mobile ? 4 : 3) === 1 || n === fall.storeys.length - 1) {
            this.emitGround(fall, Math.min(1.62, 0.85 + n * 0.05))
          }
        }
        for (const local of story.frame) {
          if (local !== slab && crush >= 0.99) continue
          offset.set(local.x * scale, local.y * (1 - crush * 0.81), local.z * scale).applyMatrix4(rotation)
          piece.x = x + offset.x
          piece.y = Math.max(0.18, height + offset.y)
          piece.z = z + offset.z
          piece.w = local.w * scale
          piece.h = local.h * (1 - crush * 0.65)
          piece.d = local.d * scale
          piece.rx = rx
          piece.ry = yaw
          piece.rz = rz
          piece.color = local.color
          this.art.write(this.decks, decks++, piece)
        }
        for (const [side, local] of story.walls.entries()) {
          if (crush >= 0.96) break
          const angle = local.ry ?? 0
          const peel = Math.min(1, Math.max(0, t - 0.11 - side * 0.048) * (1.1 + (n % 4) * 0.35))
          const push = peel ** 2 * (1.2 + (n % 3) * 1.65)
          offset
            .set(
              local.x * scale + Math.sin(angle) * push,
              local.y - peel * peel * 2.3,
              local.z * scale + Math.cos(angle) * push,
            )
            .applyMatrix4(rotation)
          piece.x = x + offset.x
          piece.y = Math.max(0.22, height + offset.y)
          piece.z = z + offset.z
          piece.w = local.w * scale * (1 - peel * 0.23)
          piece.h = local.h * (1 - crush * 0.66)
          piece.d = local.d
          piece.rx = rx + Math.cos(angle) * peel * 0.87
          piece.ry = angle + yaw + story.twist * peel
          piece.rz = rz - Math.sin(angle) * peel * 0.87
          piece.color = local.color
          this.art.write(this.walls, walls++, piece)
        }
      }
      if (finished) {
        this.settle(fall.building)
        this.active.delete(id)
      }
    }
    this.finish(this.decks, decks)
    this.finish(this.walls, walls)
  }

  private drawFragments(dt: number) {
    let chunks = 0,
      glass = 0
    for (let i = this.fragments.length - 1; i >= 0; i--) {
      const f = this.fragments[i]
      f.age += dt
      if ((f.collapse && !this.active.has(f.id)) || f.rest >= 3.4 || f.age >= 9) {
        this.fragments[i] = this.fragments[this.fragments.length - 1]
        this.fragments.pop()
        continue
      }
      const p = f.pose
      if (f.rest > 0) {
        f.rest += dt
        const friction = Math.exp(-dt * (f.glass ? 3.6 : 6.7))
        p.x += f.vx * dt
        p.z += f.vz * dt
        f.vx *= friction
        f.vz *= friction
        if (f.rest > 2.8) {
          const shrink = Math.exp(-dt * 3.5)
          p.w *= shrink
          p.h *= shrink
          p.d *= shrink
        }
      } else {
        const grav = 12.2 + Math.min(f.size, 2.1) * 2.1 - (f.glass ? 2.75 : 0)
        const drag = Math.exp(-dt * (f.glass ? 0.95 : 0.16 + 0.4 / (0.5 + f.size)))
        p.x += f.vx * dt
        p.z += f.vz * dt
        p.y += (f.vy - grav * dt * 0.5) * dt
        f.vx *= drag
        f.vz *= drag
        f.vy -= grav * dt
        p.rx = (p.rx ?? 0) + dt * f.spin
        p.ry = (p.ry ?? 0) + dt * f.spin * 0.58
        p.rz = (p.rz ?? 0) - dt * f.spin * 0.76
        const floor = 0.08 + (f.glass ? p.d : Math.min(p.w, p.h)) * 0.41
        if (p.y <= floor) {
          p.y = floor
          if (f.puff && f.vy < -4.1) {
            f.puff = false
            this.puff(
              f.id,
              p.x,
              p.y + 0.16,
              p.z,
              f.vx * 0.4,
              0.8,
              f.vz * 0.4,
              0.82 + f.size * 1.3,
              1.65 + f.size * 0.4,
              0.4,
              1.3,
            )
          }
          f.vy = Math.max(0, -f.vy) * (f.glass ? 0.38 : 0.23)
          f.vx *= 0.53
          f.vz *= 0.53
          f.spin *= 0.55
          if (f.vy < 0.79 || f.age > 5.7) {
            f.rest = 0.001
            if (f.glass) {
              p.rx = Math.PI * 0.5
              p.rz = 0
            }
          }
        }
      }
      if (f.glass) this.art.write(this.glass, glass++, p)
      else this.art.write(this.chunks, chunks++, p)
    }
    this.finish(this.chunks, chunks)
    this.finish(this.glass, glass)
  }

  update(dt: number, camera: THREE.Vector3, buildings: readonly Building[]) {
    this.drawStoreys(dt)
    this.drawFragments(dt)
    if (this.rubbleDirty || (this.rubble.size && this.ruinsCamera.distanceToSquared(camera) > 48 ** 2)) {
      let count = 0
      let marks = 0
      const detail = this.art.mobile ? 235 : 345
      for (const [id, pile] of this.rubble) {
        const b = buildings[id].block
        const distanceSq = (b.x - camera.x) ** 2 + (b.z - camera.z) ** 2 + camera.y ** 2
        const cap = distanceSq < detail ** 2 ? pile.length : Math.min(8, pile.length)
        for (let i = 0; i < cap; i++) this.art.write(this.ruins, count++, pile[i])
        this.art.write(
          this.footprints,
          marks++,
          part(b.x, 0.093, b.z, b.w * 0.98, 0.045, b.d * 0.98, 0x66645c),
        )
      }
      this.finish(this.ruins, count)
      this.finish(this.footprints, marks)
      this.rubbleDirty = false
      this.ruinsCamera.copy(camera)
    }
    this.dust.update(dt)
  }

  clear() {
    this.active.clear()
    this.rubble.clear()
    this.fragments.length = 0
    this.fragmentCursor = 0
    this.rubbleDirty = false
    this.dust.clear()
    for (const mesh of [this.decks, this.walls, this.chunks, this.glass, this.ruins, this.footprints])
      this.finish(mesh, 0)
  }
}
