import { test, expect } from 'bun:test'
import { afterCuts, packImpact, unpackImpact } from '../src/game/impacts'
import { blocks } from '../src/game/map'
import { Arena } from '../src/game/sim'
import { idle } from '../src/game/types'

test('one hit carves only the struck patch and leaves adjacent windows and opposite facade solid', () => {
  const b = blocks[0]
  const contact = { x: b.x + 4, y: 9, z: b.z + b.d / 2 }
  const shot = { x: 0, y: 0, z: -1 }
  const code = packImpact(b, contact, 2.6)
  const c = unpackImpact(b, code)
  expect(Math.abs(c.x - contact.x)).toBeLessThan(0.13)
  expect(c.radius).toBe(2.6)
  const start = { ...contact, z: contact.z + 10 }
  expect(afterCuts(b, [code], start, shot, 10, 80)).toBeCloseTo(12.6, 1)
  expect(afterCuts(b, [code], { ...start, x: b.x - 6 }, shot, 10, 80)).toEqual(10)
  expect(afterCuts(b, [code], { ...start, y: 15 }, shot, 10, 80)).toEqual(10)
  const back = { ...contact, z: b.z - b.d / 2 - 10 }
  expect(afterCuts(b, [code], back, { ...shot, z: 1 }, 10, 80)).toEqual(10)
})
test('roof impact and multiple disjoint hits never open the space between holes', () => {
  const b = blocks[0]
  const codes = [-10, 10].map((x) => packImpact(b, { x: b.x + x, y: b.h, z: b.z }, 3.4))
  const top = { x: b.x, y: b.h + 20, z: b.z },
    down = { x: 0, y: -1, z: 0 }
  expect(afterCuts(b, codes, top, down, 20, 60)).toBe(20)
  for (const x of [-10, 10])
    expect(afterCuts(b, codes, { ...top, x: top.x + x }, down, 20, 60)).toBeCloseTo(23.4, 1)
})
test('repeated fire bores through a facade and a fresh aim can still strike the same building', () => {
  const a = new Arena()
  a.add('human', 'P', 0)
  const start = a.snapshot().pilots[0]
  const wall = blocks.find((b) => b.x === 22 && b.z === 190)!
  const yaw = Math.atan2(wall.x - start.x, start.z - wall.z)
  a.input('human', { ...idle(), fire: true, yaw })
  a.step(0.05)
  const one = a.snapshot()
  expect(one.impacts[wall.id].length).toEqual(1)
  expect(one.events.some((e) => e.kind === 'crack' && e.block === wall.id)).toBe(true)
  expect(one.damage[wall.id]).toBeLessThan(0.12)
  a.step(2.3)
  const next = a.snapshot()
  expect(one.impacts[wall.id].length).toEqual(1)
  expect(next.damage[wall.id]).toBeLessThan(1)
  expect(next.events.some((e) => e.kind === 'shot' && e.owner === 'human' && e.z > wall.z + wall.d / 2)).toBe(
    true,
  )
  a.input('human', { ...idle(), yaw: yaw + 0.25, fire: true })
  a.step(0.25)
  const fresh = a.snapshot()
  expect(fresh.events.some((e) => e.kind === 'shot' && e.block === wall.id && e.owner === 'human')).toBe(true)
})
