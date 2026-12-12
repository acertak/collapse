import * as THREE from 'three'
import { TOWER_HEIGHT, TOWER_RADIUS } from '../game/map'
import { type CityArt, type Part, part } from './city-batch'

const TAU = Math.PI * 2

export function addTower(art: CityArt) {
  const steel: Part[] = []
  const fittings: Part[] = []
  const up = new THREE.Vector3(0, 1, 0)
  const quaternion = new THREE.Quaternion()
  const euler = new THREE.Euler()
  const axis = new THREE.Vector3()
  const midpoint = new THREE.Vector3()
  const white = 0xc9cccb
  const bright = 0xe0ded4
  const cool = 0xaebbc3
  const grey = 0x87959f
  const lights: Part[] = []
  const metal = art.standard(0xffffff, 0.62, 0.24)
  const glass = art.standard(0x637f90, 0.24, 0.46)
  glass.emissive.setHex(0x1b2630)
  glass.emissiveIntensity = 0.62

  function bar(a: THREE.Vector3, b: THREE.Vector3, diameter: number, color: number) {
    axis.subVectors(b, a)
    midpoint.addVectors(a, b).multiplyScalar(0.5)
    const length = axis.length()
    euler.setFromQuaternion(quaternion.setFromUnitVectors(up, axis.normalize()))
    steel.push({
      ...part(midpoint.x, midpoint.y, midpoint.z, diameter, length, diameter, color),
      rx: euler.x,
      ry: euler.y,
      rz: euler.z,
    })
  }

  function ring(lo: number, hi: number, bottom: number, top: number, material: THREE.Material, name: string) {
    const geo = art.own(new THREE.CylinderGeometry(top, bottom, hi - lo, art.mobile ? 28 : 56))
    const mesh = art.add(new THREE.Mesh(geo, material), name)
    mesh.position.y = (lo + hi) / 2
    mesh.castShadow = !art.mobile && hi < 140
    mesh.receiveShadow = !art.mobile
    return mesh
  }

  function circle(radius: number, y: number, angle: number) {
    return new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
  }

  const levels = [
    0, 12, 27, 43, 61, 80, 100, 122, 143, 165, 187, 209, 229, 250, 273, 296, 319, 338, 361, 380, 399, 419,
    438, 454, 473, 492, 502,
  ]
  const radii = [
    TOWER_RADIUS - 0.9,
    21,
    20.8,
    20.3,
    19.6,
    18.8,
    18.1,
    17.4,
    16.7,
    16.0,
    15.4,
    14.9,
    14.4,
    13.9,
    13.4,
    12.9,
    12.4,
    12.0,
    11.7,
    11.4,
    11.2,
    10.9,
    10.5,
    9.2,
    7.9,
    6.4,
    5.5,
  ]
  const phase = -Math.PI / 2
  const faceBays = art.mobile ? 4 : 6
  const bays = faceBays * 3

  function latticePoint(level: number, i: number) {
    const y = levels[level]
    const radius = radii[level]
    const side = i / faceBays
    const corner = Math.floor(side)
    const a = circle(radius, y, phase + (corner * TAU) / 3)
    const b = circle(radius, y, phase + ((corner + 1) * TAU) / 3)
    const round = THREE.MathUtils.smoothstep(y, 30, 300)
    return a.lerp(b, side % 1).lerp(circle(radius, y, phase + (i * TAU) / bays), round)
  }

  for (let level = 0; level < levels.length - 1; level++) {
    for (let i = 0; i < bays; i++) {
      const a = latticePoint(level, i)
      const b = latticePoint(level, i + 1)
      const c = latticePoint(level + 1, i)
      const d = latticePoint(level + 1, i + 1)
      const chord = i % faceBays === 0
      const heavy = chord ? Math.max(0.88, 2.2 - level * 0.041) : Math.max(0.42, 0.96 - level * 0.019)
      bar(a, c, heavy, chord ? bright : white)
      bar(a, b, level % 3 === 0 ? 0.94 : 0.6, level % 3 === 0 ? white : cool)
      bar((i + level) % 2 ? a : b, (i + level) % 2 ? d : c, chord ? 0.92 : 0.58, cool)
      if (!art.mobile && level < 15 && i % 2 === 0)
        bar((i + level) % 2 ? b : a, (i + level) % 2 ? c : d, 0.48, white)
      if (chord && level < 20) {
        fittings.push({
          ...part(a.x, a.y + 0.46, a.z, heavy * 1.34, 0.91, heavy * 1.34),
          ry: (TAU * i) / bays,
        })
      }
    }
  }

  const pale = art.standard(0xc8cccb, 0.63, 0.21)
  const dark = art.standard(0x697882, 0.78, 0.13)
  const base = art.standard(0x7a8181, 0.86)
  ring(0, 2.5, 20.2, 20.0, base, 'Tower foundation')
  ring(0, 8.75, 10.3, 10.3, pale, 'Tower entry core')
  ring(8.75, 323, 4.35, 3.9, dark, 'Tower central column')
  ring(323, 460, 4.0, 3.4, pale, 'Upper tower core')

  ring(329, 338, 12.1, 17.4, pale, 'Lower observation deck underbody')
  ring(338, 341, 17.4, 20.3, dark, 'Lower observation deck lower rim')
  ring(341, 351.5, 20.3, 22.0, glass, 'Lower observation deck glazing')
  ring(351.5, 355, 22.0, 21.8, pale, 'Lower observation deck fascia')
  ring(355, 361, 21.8, 12.0, pale, 'Lower observation deck roof')
  ring(362, 365, 12.0, 11.7, dark, 'Lower observation deck technical ring')
  ring(439, 445, 10.4, 15.1, pale, 'Upper observation deck lower rim')
  ring(445, 450.8, 15.1, 14.7, glass, 'Upper observation deck glazing')
  ring(450.8, 453, 14.7, 12.9, pale, 'Upper observation deck fascia')
  ring(453, 459, 12.9, 8.9, pale, 'Upper observation deck roof')
  for (let i = 0; i < (art.mobile ? 32 : 56); i++) {
    const angle = ((i + 0.5) * TAU) / (art.mobile ? 32 : 56)
    bar(circle(20.37, 341.1, angle), circle(22.07, 351.9, angle), i % 4 === 0 ? 0.23 : 0.13, bright)
    bar(circle(15.2, 445.15, angle), circle(14.83, 451.0, angle), 0.12, white)
  }
  for (const [y, r] of [
    [343, 20.65],
    [347.4, 21.31],
    [350.6, 21.88],
    [447.4, 14.99],
  ]) {
    const curve = new THREE.CatmullRomCurve3(
      Array.from({ length: 48 }, (_, i) => circle(r, y, (TAU * i) / 48)),
      true,
    )
    const geo = art.own(new THREE.TubeGeometry(curve, art.mobile ? 36 : 72, 0.17, 5, true))
    art.add(new THREE.Mesh(geo, pale), 'Observation deck mullion ring')
  }

  const corridor = new THREE.CatmullRomCurve3(
    Array.from({ length: 49 }, (_, i) => {
      const t = i / 48
      return circle(15.1 + 1.5 * Math.sin(Math.PI * t), 442.4 + 8.2 * t, phase + t * TAU * 0.93)
    }),
  )
  const coveredWalkway = art.own(new THREE.TubeGeometry(corridor, art.mobile ? 38 : 72, 1.65, 8, false))
  art.add(new THREE.Mesh(coveredWalkway, glass), 'Glass spiral skywalk')
  for (let i = 0; i < 32; i++) {
    const t = i / 31
    const anchor = corridor.getPoint(t)
    const radial = new THREE.Vector3(anchor.x, 0, anchor.z).normalize()
    for (let j = 0; j < 8; j++) {
      const a = (j * TAU) / 8
      const b = ((j + 1) * TAU) / 8
      const p = anchor
        .clone()
        .addScaledVector(radial, 1.71 * Math.cos(a))
        .addScaledVector(up, 1.71 * Math.sin(a))
      const q = anchor
        .clone()
        .addScaledVector(radial, 1.71 * Math.cos(b))
        .addScaledVector(up, 1.71 * Math.sin(b))
      bar(p, q, 0.11, bright)
    }
  }

  ring(482, 506, 3.95, 3.55, dark, 'Transmission mast base')
  ring(506, 549, 3.55, 2.47, pale, 'Lower antenna mast')
  ring(549, 592, 2.47, 1.74, pale, 'Middle antenna mast')
  ring(592, 619, 1.74, 0.91, pale, 'Upper antenna mast')
  ring(619, TOWER_HEIGHT - 0.44, 0.91, 0.33, pale, 'Antenna spire')
  for (let y = 501; y < 615; y += 3.7) {
    const radius = Math.max(1.11, 4 - (y - 501) * 0.023)
    const n = art.mobile ? 6 : 10
    for (let i = 0; i < n; i++) {
      const angle = (i * TAU) / n
      const p = circle(radius, y, angle)
      fittings.push({
        ...part(p.x, p.y, p.z, 0.52, 2.86, 0.29, y > 592 ? 0x92706a : white),
        ry: Math.PI / 2 - angle,
      })
      if (i % 2 === 0)
        bar(circle(radius - 0.6, y - 1.45, angle), circle(radius + 0.14, y - 1.45, angle), 0.15, grey)
    }
  }
  for (const [y, radius] of [
    [338.1, 18.5],
    [354.2, 21.72],
    [451.7, 13.6],
    [497.1, 5.15],
    [549, 2.9],
    [594, 1.84],
  ]) {
    for (let i = 0; i < 6; i++) {
      const p = circle(radius, y, (i * TAU) / 6)
      lights.push(part(p.x, p.y, p.z, 0.93, 0.76, 0.93))
    }
  }
  lights.push(part(0, TOWER_HEIGHT - 0.37, 0, 0.8, 0.74, 0.8))

  const poleGeo = art.own(new THREE.CylinderGeometry(0.5, 0.5, 1, art.mobile ? 5 : 8, 1, true))
  art.staticParts('Tower tubular steel lattice', metal, steel, true, poleGeo)
  art.staticParts('Tower fittings and aerials', metal, fittings)
  const warning = art.standard(0xa9302a, 0.4)
  warning.emissive.setHex(0xff2115)
  art.staticParts(
    'Aviation warning lights',
    warning,
    lights,
    false,
    art.own(new THREE.SphereGeometry(0.5, 6, 4)),
  )
  let phaseTime = 0
  return (dt: number) => {
    phaseTime = (phaseTime + dt) % 3.2
    warning.emissiveIntensity = 0.52 + 2.3 * Math.pow(Math.max(0, Math.cos((phaseTime * TAU) / 3.2)), 10)
  }
}
