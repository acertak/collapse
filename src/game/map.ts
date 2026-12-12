import type { Block } from './types'

export const TOWER_RADIUS = 22
export const TOWER_HEIGHT = 634

// Road positions are centre lines. Ground plans use the same centres and widths.
export const avenueX = [
  [-390, 22],
  [-278, 16],
  [-161, 27],
  [-68, 17],
  [66, 30],
  [178, 20],
  [287, 27],
  [394, 20],
] as const
export const avenueZ = [
  [-421, 21],
  [-322, 18],
  [-224, 27],
  [-125, 21],
  [-49, 18],
  [155, 28],
  [255, 20],
  [355, 26],
  [442, 17],
] as const
export const canal = { z: 92, width: 30, bridges: [-390, -161, 0, 66, 287, 394] } as const

// x/z are the footprint centre, w/d are the full extent, and the base is y=0.
// Keep ids in insertion order: collision and damage snapshots share this table.
export const blocks: Block[] = []

function add(x: number, z: number, w: number, d: number, h: number, style: number) {
  blocks.push({ id: blocks.length, x, z, w, d, h, style })
}

let seed = 0x534b5954
function next() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}

// Central plaza, the two station fronts, and open access to the tower from both banks.
add(120, 18, 63, 37, 23, 5)
add(121, -22, 61, 24, 28, 1)
add(139, 49, 42, 16, 17, 5)
add(-117, 19, 51, 30, 16, 5)
add(-120, -22, 46, 24, 20, 3)
add(-204, 22, 43, 35, 26, 0)
add(212, 31, 38, 29, 32, 3)
add(258, 31, 31, 25, 20, 4)

const xEdges = [[-486, 0], ...avenueX, [486, 0]] as const
const zEdges = [[-486, 0], ...avenueZ, [486, 0]] as const

for (let row = 0; row < zEdges.length - 1; row++) {
  const [z0, roadNorth] = zEdges[row]
  const [z1, roadSouth] = zEdges[row + 1]
  const bank = z0 === -49
  for (let col = 0; col < xEdges.length - 1; col++) {
    const [x0, roadWest] = xEdges[col]
    const [x1, roadEast] = xEdges[col + 1]
    if (bank && x0 >= -278 && x1 <= 287) continue
    const west = x0 + roadWest / 2 + 6
    const east = x1 - roadEast / 2 - 6
    const north = z0 + roadNorth / 2 + 6
    const south = bank ? 68 : z1 - roadSouth / 2 - 6
    const columns = east - west > 55 ? 2 : 1
    const rows = south - north > 50 ? 2 : 1
    const cellW = (east - west) / columns
    const cellD = (south - north) / rows
    for (let dz = 0; dz < rows; dz++) {
      for (let dx = 0; dx < columns; dx++) {
        const roll = next()
        if (roll < 0.13) continue
        const x = Math.round(west + cellW * (dx + 0.5) + (next() - 0.5) * 4)
        const z = Math.round(north + cellD * (dz + 0.5) + (next() - 0.5) * 4)
        const w = Math.floor(cellW * (0.68 + next() * 0.2))
        const d = Math.floor(cellD * (0.66 + next() * 0.21))
        const innerDistrict = Math.abs(x) < 330 && Math.abs(z) < 420
        const height = 10 + Math.floor(next() ** 1.65 * (innerDistrict ? 52 : 33))
        const style = Math.floor(next() * 5)
        const highRise = innerDistrict && roll > 0.94 && w >= 23 && d >= 21
        add(x, z, w, d, highRise ? height + 30 : height, highRise ? 1 : style)
      }
    }
  }
}
