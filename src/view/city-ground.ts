import * as THREE from 'three'
import { avenueX, avenueZ, canal } from '../game/map'
import { LIMIT } from '../game/types'
import { type CityArt, type Part, part, random } from './city-batch'

const riverNorth = canal.z - canal.width / 2
const riverSouth = canal.z + canal.width / 2
const westEast = [-LIMIT, LIMIT] as const
const northSouth = [
  [-LIMIT, riverNorth],
  [riverSouth, LIMIT],
] as const

const asphalt = 0x41454a
const lightAsphalt = 0x484a4c
const concrete = 0x92918a
const stone = 0x787c7c
const paint = 0xb8b8a9
const yellow = 0xb49c6c

export function addGround(art: CityArt) {
  const soil: Part[] = []
  const markings: Part[] = []
  const metal: Part[] = []
  const foliage: Part[] = []
  const lamps: Part[] = []
  const next = random(583)
  const terrainSize = 2800

  for (const [min, max] of [
    [-terrainSize, riverNorth],
    [riverSouth, terrainSize],
  ]) {
    soil.push(part(0, -0.49, (min + max) / 2, terrainSize * 2, 0.86, max - min, asphalt))
  }
  for (const bank of [riverNorth, riverSouth]) {
    const inland = bank < canal.z ? -1 : 1
    soil.push(part(0, -1.04, bank + inland * 0.46, terrainSize * 2, 2.08, 0.92, 0x686c6e))
    soil.push(part(0, -0.01, bank + inland * 5.2, 1010, 0.1, 9.6, stone))
    soil.push(part(0, 0.03, bank + inland * 1.12, 1010, 0.11, 0.85, concrete))
    for (let x = -495; x < 500; x += 4.8) {
      if (canal.bridges.some((bridge) => Math.abs(x - bridge) < 16)) continue
      metal.push(part(x, 0.6, bank + inland * 0.7, 0.1, 1.19, 0.12, 0x414b4e))
      metal.push(part(x + 2.4, 1.08, bank + inland * 0.7, 4.8, 0.08, 0.09, 0x485256))
      metal.push(part(x + 2.4, 0.56, bank + inland * 0.7, 4.8, 0.05, 0.06, 0x475051))
    }
  }

  function flat(x: number, z: number, w: number, d: number, color: number, y = 0.016) {
    soil.push(part(x, y, z, w, 0.07, d, color))
  }

  // Large parcels receive a common paving layer with recessed, dark traffic lanes.
  const roadsX = [[-LIMIT, 0], ...avenueX, [LIMIT, 0]] as const
  const roadsZ = [[-LIMIT, 0], ...avenueZ, [riverNorth - 10, 0], [riverSouth + 10, 0], [LIMIT, 0]].sort(
    ([a], [b]) => a - b,
  )
  for (let j = 1; j < roadsZ.length; j++) {
    const [a, aw] = roadsZ[j - 1]
    const [b, bw] = roadsZ[j]
    if (a < canal.z && b > canal.z) continue
    const top = a + aw / 2
    const bottom = b - bw / 2
    for (let i = 1; i < roadsX.length; i++) {
      const [c, cw] = roadsX[i - 1]
      const [d, dw] = roadsX[i]
      const left = c + cw / 2
      const right = d - dw / 2
      flat((left + right) / 2, (top + bottom) / 2, right - left, bottom - top, concrete)
      flat(
        (left + right) / 2,
        (top + bottom) / 2,
        right - left - 6,
        bottom - top - 6,
        [0x797c79, 0x80837d, 0x8d8c83, 0x747a7a][Math.floor(next() * 4)],
        0.024,
      )
    }
  }
  flat(0, 10, 103, 102, 0x92948c, 0.037)
  flat(9, 45, 172, 19, 0xa09d91, 0.046)
  flat(119, 62, 65, 18, 0x9f9d92, 0.046)
  for (let x = -50; x <= 50; x += 5) markings.push(part(x, 0.085, 11, 0.07, 0.013, 101, 0x686d6c))
  for (let z = -37; z <= 61; z += 5) markings.push(part(0, 0.085, z, 103, 0.013, 0.07, 0x666c6b))

  function stripe(c: number, u: number, w: number, d: number, tint: number, alongZ: boolean) {
    markings.push(alongZ ? part(c, 0.063, u, w, 0.014, d, tint) : part(u, 0.063, c, d, 0.014, w, tint))
  }

  function road(c: number, w: number, alongZ: boolean) {
    const crossRoads = alongZ ? avenueZ : avenueX
    const intervals = alongZ ? northSouth : [westEast]
    for (const [min, max] of intervals) {
      for (let u = min + 8; u < max - 5; u += 10) {
        if (crossRoads.some(([position, width]) => Math.abs(u - position) < width / 2 + 8)) continue
        if (w >= 24) {
          for (const offset of [-w * 0.24, w * 0.24]) stripe(c + offset, u, 0.15, 4.2, paint, alongZ)
          stripe(c - 0.23, u, 0.18, 9.98, yellow, alongZ)
          stripe(c + 0.23, u, 0.18, 9.98, yellow, alongZ)
        } else {
          stripe(c, u, 0.17, 4.3, paint, alongZ)
        }
      }
      for (const edge of [-1, 1]) {
        let start = min + 1
        for (const [position, width] of [...crossRoads, [max, 0]]) {
          if (position < min || position > max) continue
          const end = position - width / 2 - 5
          if (end - start > 1)
            stripe(c + edge * (w / 2 - 1.2), (start + end) / 2, 0.13, end - start, paint, alongZ)
          start = position + width / 2 + 5
        }
      }
    }
  }
  for (const [x, w] of avenueX) road(x, w, true)
  for (const [z, w] of avenueZ) road(z, w, false)

  function lamp(x: number, z: number, direction: number, signal = false) {
    metal.push(part(x, 3.9, z, 0.15, 7.8, 0.15, 0x51595b))
    metal.push(part(x + direction * 1.26, 7.7, z, 2.53, 0.12, 0.12, 0x565c5e))
    metal.push(part(x + direction * 2.6, 7.61, z, 0.78, 0.23, 0.34, 0x444d52))
    lamps.push(part(x + direction * 2.6, 7.49, z, 0.65, 0.04, 0.29, 0xd2cdc0))
    if (signal) {
      metal.push(part(x + direction * 1.7, 5.5, z, 3.45, 0.09, 0.09, 0x505659))
      metal.push(part(x + direction * 3.28, 5.34, z, 1.05, 0.44, 0.34, 0x282d2e))
      lamps.push(part(x + direction * 3.61, 5.35, z + 0.18, 0.19, 0.19, 0.04, 0xae3933))
      lamps.push(part(x + direction * 2.97, 5.35, z - 0.18, 0.19, 0.19, 0.04, 0x5e998b))
    }
  }

  for (let i = 0; i < avenueX.length; i++) {
    const [x, w] = avenueX[i]
    for (let j = 0; j < avenueZ.length; j++) {
      const [z, d] = avenueZ[j]
      for (const sign of [-1, 1]) {
        for (let xMark = -w / 2 + 1.8; xMark < w / 2 - 1; xMark += 1.42) {
          stripe(x + xMark, z + sign * (d / 2 + 2.2), 0.71, 3.0, paint, true)
        }
        for (let zMark = -d / 2 + 1.8; zMark < d / 2 - 1; zMark += 1.42) {
          stripe(z + zMark, x + sign * (w / 2 + 2.2), 0.71, 3.0, paint, false)
        }
        stripe(x - sign * w * 0.27, z + sign * (d / 2 + 5.1), w * 0.43, 0.2, paint, true)
      }
      lamp(x - w / 2 - 1.1, z + d / 2 + 1.7, 1, (i + j) % 2 === 0)
      if (!art.mobile || (i + j) % 2 === 0) lamp(x + w / 2 + 1.1, z - d / 2 - 1.7, -1, false)
    }
  }

  for (const [index, x] of canal.bridges.entries()) {
    const plazaBridge = x === 0
    const width = (avenueX.find(([centre]) => centre === x)?.[1] ?? 17) + 0.4
    soil.push(part(x, -0.39, canal.z, width + 3.2, 0.88, canal.width + 4, 0x757a7c))
    soil.push(
      part(x, 0.016, canal.z, width - 2.6, 0.07, canal.width + 5.2, plazaBridge ? 0x878981 : lightAsphalt),
    )
    if (plazaBridge) {
      flat(x, 66, width - 2.6, 18, 0x8d8e84, 0.047)
      flat(x, 132, width - 2.6, 56, 0x8d8e84, 0.047)
      for (let z = riverNorth - 1; z < riverSouth + 1; z += 3.4) stripe(x, z, width - 2.6, 0.065, stone, true)
    } else stripe(x, canal.z, 0.15, canal.width + 5, yellow, true)
    for (const side of [-1, 1]) {
      const edge = x + side * (width / 2 + 0.92)
      for (let z = riverNorth - 1; z <= riverSouth + 1; z += 3.2) {
        metal.push(part(edge, 0.59, z, 0.17, 1.17, 0.16, 0x4c5658))
      }
      metal.push(part(edge, 1.15, canal.z, 0.15, 0.1, canal.width + 3.7, 0x5b6668))
      metal.push(part(edge, 0.58, canal.z, 0.07, 0.17, canal.width + 3.7, 0x4d585a))
      if (index % 2 === 0) {
        soil.push(part(edge, -1.35, canal.z, 0.68, 1.85, canal.width + 2, 0x5c686b))
      }
    }
  }

  for (let x = -464; x < 475; x += 17 + next() * 10) {
    if (canal.bridges.some((bridge) => Math.abs(x - bridge) < 21)) continue
    for (const bank of [-1, 1]) {
      const z = canal.z + bank * (canal.width / 2 + 7.1)
      const h = 4.6 + next() * 2.4
      soil.push(part(x, 0.05, z, 2.6, 0.14, 2.3, 0x575f53))
      metal.push(part(x, h * 0.35, z, 0.27, h * 0.7, 0.29, 0x554e43))
      foliage.push({
        ...part(
          x,
          h * 0.8,
          z,
          h * 0.64,
          h * 0.87,
          h * 0.64,
          [0x535f49, 0x4f6250, 0x637056][Math.floor(next() * 3)],
        ),
        ry: next() * 6,
      })
      if (!art.mobile) foliage.push(part(x + 0.91, h * 0.77, z - 0.2, 2.2, 2.5, 2, 0x65735b))
    }
  }

  // Alternating sleepers and double rails mark the west station approach.
  for (let x = -487; x <= -145; x += 4.5) {
    soil.push(part(x, 0.018, 66, 0.34, 0.095, 4.1, 0x62615b))
  }
  for (const z of [64.8, 67.2]) metal.push(part(-316, 0.095, z, 345, 0.07, 0.11, 0x666b6b))
  for (const z of [62.3, 69.4]) soil.push(part(-315.5, 0.02, z, 345, 0.09, 1.2, 0x949184))

  art.staticParts('Terrain and street paving', art.paintedStone(), soil)
  const roadPaint = art.own(new THREE.PlaneGeometry().rotateX(-Math.PI / 2))
  art.staticParts('Lane markings and crosswalks', art.standard(0xffffff, 0.96), markings, false, roadPaint)
  art.staticParts('Streetlights, railings and railway', art.standard(0xffffff, 0.67, 0.15), metal, true)
  art.staticParts('Streetlight lenses', art.own(new THREE.MeshBasicMaterial({ color: 0xffffff })), lamps)
  art.staticParts(
    'Riverbank trees',
    art.standard(0xffffff, 0.91),
    foliage,
    true,
    art.own(new THREE.IcosahedronGeometry(0.5, art.mobile ? 0 : 1)),
  )

  const waterGeo = art.own(new THREE.PlaneGeometry(terrainSize * 2, canal.width))
  const waterMat = art.standard(0x4f686b, 0.26, 0.18)
  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.canalTime = { value: 0 }
    shader.vertexShader = `varying vec2 vCanalUv;\n${shader.vertexShader}`.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\nvCanalUv = uv;',
    )
    shader.fragmentShader =
      `uniform float canalTime; varying vec2 vCanalUv;\n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      vec2 q = vCanalUv * vec2(820.0, 33.0);
      float wave = sin(q.y * 4.3 + sin(q.x * 0.23 + canalTime * 0.8) * 1.5 + canalTime * 0.9);
      float chop = cos(q.x * 0.85 - q.y * 2.8 - canalTime * 1.4) * sin(q.y * 3.7 + q.x * 0.19);
      float sparkle = pow(max(0.0, wave * 0.5 + chop * 0.5), 4.0);
      float bankShade = smoothstep(0.0, 0.12, min(vCanalUv.y, 1.0 - vCanalUv.y));
      diffuseColor.rgb *= 0.56 + 0.52 * bankShade + wave * 0.09;
      diffuseColor.rgb += vec3(0.19, 0.22, 0.23) * sparkle * bankShade;`,
      )
    water.userData.canalTime = shader.uniforms.canalTime
  }
  const water = art.add(new THREE.Mesh(waterGeo, waterMat), 'Kitajukken River')
  water.rotation.x = -Math.PI / 2
  water.position.set(0, -0.82, canal.z)
  water.receiveShadow = !art.mobile
  let time = 0
  return (dt: number) => {
    time = (time + dt) % 10000
    if (water.userData.canalTime) water.userData.canalTime.value = time
  }
}

export function addSkyline(art: CityArt) {
  const next = random(64029)
  const skyline: Part[] = []
  const roof: Part[] = []
  for (let band = 0; band < 3; band++) {
    const step = band === 0 ? 62 : 95
    const edge = 554 + band * 270
    for (const direction of [0, 1, 2, 3]) {
      for (let n = -edge; n < edge; n += step) {
        if (next() < 0.14) continue
        const across = n + 15 * next()
        const out = edge + next() * 132
        const x = direction < 2 ? across : direction === 2 ? out : -out
        const z = direction >= 2 ? across : direction === 0 ? out : -out
        const w = 19 + next() * 36
        const d = 19 + next() * 43
        const h = 15 + next() ** 2 * (direction === 3 ? 124 : 87) + band * 6
        const tone = [0x848d92, 0x707c84, 0x727c7e, 0x8d9392, 0x7b858b][Math.floor(next() * 5)]
        skyline.push(part(x, h / 2 - 0.13, z, w, h, d, tone))
        roof.push(part(x, h + 2.4, z, w * 0.67, 4.9, d * 0.68, tone))
      }
    }
  }
  art.staticParts('Outer Tokyo skyline', art.standard(0xffffff, 0.91), skyline)
  art.staticParts('Outer Tokyo roofline', art.standard(0xffffff, 0.89), roof)
}
