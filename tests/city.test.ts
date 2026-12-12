import { expect, test } from 'bun:test'
import * as THREE from 'three'
import { avenueX, avenueZ, blocks, canal, TOWER_HEIGHT, TOWER_RADIUS } from '../src/game/map'
import { LIMIT } from '../src/game/types'
import { packImpact } from '../src/game/impacts'
import { City } from '../src/view/city'

test('the arena has stable block IDs and open main approaches', () => {
  expect(blocks.length).toBeGreaterThan(200)
  expect(blocks.length).toBeLessThan(300)
  expect(TOWER_RADIUS).toBe(22)
  expect(TOWER_HEIGHT).toBe(634)
  for (const [index, block] of blocks.entries()) {
    expect(block.id).toBe(index)
    expect(Math.abs(block.x) + block.w / 2).toBeLessThan(LIMIT)
    expect(Math.abs(block.z) + block.d / 2).toBeLessThan(LIMIT)
    const dx = Math.max(0, Math.abs(block.x) - block.w / 2)
    const dz = Math.max(0, Math.abs(block.z) - block.d / 2)
    expect(Math.hypot(dx, dz)).toBeGreaterThan(TOWER_RADIUS)
    expect(Math.abs(block.z - canal.z)).toBeGreaterThan((block.d + canal.width) / 2)
    expect(avenueX.some(([x, w]) => Math.abs(block.x - x) < (w + block.w) / 2)).toBe(false)
    expect(avenueZ.some(([z, w]) => Math.abs(block.z - z) < (w + block.d) / 2)).toBe(false)
    for (let i = 0; i < index; i++) {
      const other = blocks[i]
      const overlap =
        Math.abs(block.x - other.x) < (block.w + other.w) / 2 &&
        Math.abs(block.z - other.z) < (block.d + other.d) / 2
      expect(overlap).toBe(false)
    }
  }
})

for (const mobile of [false, true]) {
  test(`city progresses through cracks, exposed floors, falling debris and reset (${mobile ? 'mobile' : 'desktop'})`, () => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(122, 17, 60)
    const city = new City(scene, mobile)
    const batch = (name: string) => scene.getObjectByName(name) as THREE.InstancedMesh
    const cracks = batch('Fractures in the building skin')
    const floors = batch('Exposed floors, columns and cores')
    const falling = batch('Tilting and falling storeys')
    const chunks = batch('Airborne concrete and steel debris')
    const rubble = batch('Settled concrete and rubble')
    const dust = scene.getObjectByName('Rolling concrete dust') as THREE.Points
    const facade = batch('Building facades 6')
    const before = new THREE.Matrix4()
    const current = new THREE.Matrix4()
    facade.getMatrixAt(0, before)

    try {
      city.update(0.016, {}, camera)
      expect(cracks.count).toBe(0)
      expect(floors.visible).toBe(false)
      const hit = packImpact(blocks[0], { x: 117, y: 10, z: 36.5 }, 2.6)
      const second = packImpact(blocks[0], { x: 98, y: 15, z: 36.5 }, 2.6)
      city.update(0.016, { 0: 0.074 }, camera, { 0: [hit] })
      const firstCount = cracks.count
      expect(cracks.count).toBeGreaterThan(0)
      expect(floors.visible).toBe(true)
      facade.getMatrixAt(0, current)
      expect(current.equals(before)).toBe(true)
      expect(falling.count).toBe(0)
      city.update(0.016, { 0: 0.148 }, camera, { 0: [hit, second] })
      expect(cracks.count).toBeGreaterThan(firstCount)
      expect(floors.visible).toBe(true)
      expect(floors.count).toBeGreaterThan(0)
      expect(floors.count).toBeLessThan(floors.instanceMatrix.count)
      expect(rubble.count).toBe(0)

      for (let i = 0; i < 5; i++) city.update(0.12, { 0: 1 }, camera)
      facade.getMatrixAt(0, current)
      expect(current.equals(before)).toBe(false)
      expect(falling.count).toBeGreaterThan(0)
      expect(chunks.count).toBeGreaterThan(0)
      expect(dust.geometry.drawRange.count).toBeGreaterThan(0)

      for (let i = 0; i < 25; i++) city.update(0.12, { 0: 1 }, camera)
      expect(falling.count).toBe(0)
      expect(chunks.count).toBe(0)
      expect(rubble.count).toBeGreaterThan(8)
      camera.position.set(450, 170, 460)
      city.update(0.016, { 0: 1 }, camera)
      expect(rubble.count).toBe(8)

      city.update(0.016, {}, camera)
      facade.getMatrixAt(0, current)
      expect(current.equals(before)).toBe(true)
      expect(rubble.count).toBe(0)
      expect(dust.geometry.drawRange.count).toBe(0)
      expect(floors.visible).toBe(false)
      expect(cracks.count).toBe(0)
    } finally {
      city.dispose()
    }
    expect(scene.children).toHaveLength(0)
    city.dispose()
  })
}

test('bulk damage snapshots stay within animation capacity and can be reset immediately', () => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const city = new City(scene, true)
  try {
    city.update(0.12, Object.fromEntries(blocks.map(({ id }) => [id, 1])), camera)
    const falling = scene.getObjectByName('Tilting and falling storeys') as THREE.InstancedMesh
    expect(falling.count).toBeGreaterThan(0)
    expect(falling.count).toBeLessThanOrEqual(falling.instanceMatrix.count)
    city.update(0.016, {}, camera)
    expect(falling.count).toBe(0)
  } finally {
    city.dispose()
  }
})

test('reset cancels the dust and glass of a partial hit even without a full collapse', () => {
  const scene = new THREE.Scene()
  const city = new City(scene, false)
  const camera = new THREE.PerspectiveCamera()
  const b = blocks[0],
    point = { x: b.x, y: 11, z: b.z + b.d / 2 }
  const dust = scene.getObjectByName('Rolling concrete dust') as THREE.Points
  const glass = scene.getObjectByName('Airborne glass shards') as THREE.InstancedMesh
  const chunks = scene.getObjectByName('Airborne concrete and steel debris') as THREE.InstancedMesh
  city.update(0.05, { 0: 0.075 }, camera, { 0: [packImpact(b, point, 2.6)] }, [
    { ...point, kind: 'crack', block: 0, power: 1 },
  ])
  expect(dust.geometry.drawRange.count).toBeGreaterThan(0)
  expect(glass.count).toBeGreaterThan(0)
  expect(chunks.count).toBeGreaterThan(0)
  city.update(0.05, {}, camera)
  expect(dust.geometry.drawRange.count + glass.count + chunks.count).toBe(0)
  city.dispose()
})
