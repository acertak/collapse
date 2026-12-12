import type { Fx } from '../game/types'
import { type Cuts } from '../game/impacts'
import * as THREE from 'three'
import { CityArt } from './city-batch'
import { Buildings, type Building } from './city-buildings'
import { Destruction } from './city-destruction'
import { addGround, addSkyline } from './city-ground'
import { addTower } from './city-tower'

export class City {
  private readonly art: CityArt
  private readonly buildings: Buildings
  private readonly destruction: Destruction
  private readonly updateWater: (dt: number) => void
  private readonly updateTower: (dt: number) => void
  private readonly cameraPosition = new THREE.Vector3()
  private readonly newFalls: Building[] = []
  private disposed = false

  constructor(scene: THREE.Scene, mobile: boolean) {
    this.art = new CityArt(scene, mobile)
    this.updateWater = addGround(this.art)
    addSkyline(this.art)
    this.updateTower = addTower(this.art)
    this.buildings = new Buildings(this.art)
    this.destruction = new Destruction(this.art, this.buildings.list.length)
  }

  update(
    dt: number,
    damage: Record<number, number>,
    camera: THREE.Camera,
    impacts: Cuts = {},
    events: readonly Fx[] = [],
  ) {
    if (this.disposed) return
    const step = Number.isFinite(dt) ? THREE.MathUtils.clamp(dt, 0, 0.12) : 0
    this.updateWater(step)
    this.updateTower(step)
    camera.getWorldPosition(this.cameraPosition)
    const { x, y, z } = this.cameraPosition
    const distance = ({ block }: Building) => Math.hypot(block.x - x, y - block.h * 0.5, block.z - z)
    for (const e of events) {
      if (e.kind === 'crack' && e.block !== undefined) {
        const building = this.buildings.list[e.block]
        if (distance(building) < (this.art.mobile ? 220 : 360))
          this.destruction.chip(building, e, e.power ?? 1)
      }
    }
    for (const building of this.buildings.list) {
      const value = damage[building.block.id]
      const next = Number.isFinite(value) ? THREE.MathUtils.clamp(value, 0, 1) : 0
      if (next === building.damage) continue
      if (next === 1) this.newFalls.push(building)
      else if (next === 0 || building.damage === 1) this.destruction.cancel(building.block.id)
      this.buildings.setDamage(building, next, impacts[building.block.id] ?? [])
    }
    if (this.newFalls.length > 1) this.newFalls.sort((a, b) => distance(a) - distance(b))
    for (const building of this.newFalls) this.destruction.start(building, distance(building))
    this.newFalls.length = 0
    this.buildings.flush()
    this.destruction.update(step, this.cameraPosition, this.buildings.list)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.destruction.clear()
    this.buildings.list.length = 0
    this.art.dispose()
  }
}
