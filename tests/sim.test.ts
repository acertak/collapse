import { expect, test } from 'bun:test'
import { blocks } from '../src/game/map'
import { Arena, MAX_PLAYERS, parseControls } from '../src/game/sim'
import { DURATION, FRAMES, GOAL, idle } from '../src/game/types'
import type { Controls, Pilot, Point, State } from '../src/game/types'

function fullArena(): Arena {
  const arena = new Arena()
  for (let i = 1; i <= MAX_PLAYERS; i++) arena.add('p' + i, 'Pilot ' + i, 0)
  // Move from the open plaza to the narrow street used by collision fixtures.
  drive(arena, { move: -1 }, 36 / FRAMES[0].speed)
  drive(arena, {}, 0.6)
  return arena
}

function pilot(snapshot: State, id = 'p1'): Pilot {
  const result = snapshot.pilots.find((p) => p.id === id)
  if (!result) throw new Error('Missing pilot ' + id)
  return result
}

function drive(arena: Arena, input: Partial<Controls>, seconds: number, id = 'p1'): State {
  arena.input(id, { ...idle(), ...input })
  arena.step(seconds)
  return arena.snapshot()
}

function heading(from: Point, to: Pick<Point, 'x' | 'z'>): number {
  return Math.atan2(to.x - from.x, from.z - to.z)
}

function bringEnemyIntoStreet(arena: Arena): State {
  // Bring the sixth spawn from the east avenue into the first spawn's northbound street.
  drive(arena, { move: 1 }, 2.26, 'p6')
  drive(arena, { move: 1, yaw: -Math.PI / 2 }, 1.44, 'p6')
  return drive(arena, {}, 0.3, 'p6')
}

test('fills solo with three bots, replaces them for humans, and stops empty matches', () => {
  const arena = new Arena()
  arena.add('p1', 'Pilot', 1)
  const solo = arena.snapshot()
  const first = pilot(solo)
  expect(solo.pilots.filter(({ bot }) => bot)).toHaveLength(3)
  expect(first.hp).toBe(FRAMES[1].hp)
  expect(first.yaw).toBeCloseTo(heading(first, { x: 0, z: 0 }))

  first.hp = 1
  arena.step(0.5)
  const moving = arena.snapshot()
  expect(pilot(moving).hp).toBe(FRAMES[1].hp)
  expect(moving.pilots.some(({ bot, vx, vz }) => bot && Math.hypot(vx, vz) > 1)).toBe(true)

  for (let i = 2; i <= MAX_PLAYERS + 1; i++) arena.add('p' + i, 'Pilot ' + i, 0)
  expect(arena.snapshot().pilots.map(({ id }) => id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
  arena.remove('p6')
  expect(arena.snapshot().pilots.filter(({ bot }) => bot)).toHaveLength(1)

  for (let i = 1; i < MAX_PLAYERS; i++) arena.remove('p' + i)
  arena.step(60)
  const empty = arena.snapshot()
  expect(empty.pilots).toEqual([])
  expect(empty.t).toBe(0)
  expect(empty.left).toBe(DURATION)
})

test('moves north and right in yaw-relative controls and stops at the tower', () => {
  const arena = fullArena()
  const start = pilot(arena.snapshot())
  const forward = pilot(drive(arena, { move: 1, boost: true }, 2))
  expect(forward.z).toBeGreaterThan(22)
  expect(forward.z).toBeLessThan(27)
  expect(forward.z).toBeLessThan(start.z)
  expect(forward.y).toBe(0)

  const shot = drive(arena, { fire: true }, 0.03).events.find(({ kind }) => kind === 'shot')
  expect(shot?.z).toBeCloseTo(22)
  expect(shot?.block).toBeUndefined()
  const right = pilot(drive(arena, { strafe: 1 }, 0.2))
  expect(right.x).toBeGreaterThan(forward.x + 3)
})

test('manual fire damages a wall, lock respects the wall, and collapse opens its footprint', () => {
  const arena = fullArena()
  arena.step(2.1)
  const before = arena.snapshot()
  const p = pilot(before)
  const enemy = pilot(before, 'p6')
  const yaw = heading(p, enemy)
  const first = drive(arena, { yaw, fire: true }, 0.03)
  const trail = first.events.find(({ kind }) => kind === 'shot')
  expect(trail?.block).toBeDefined()
  expect(trail!.from!.x).toBeCloseTo(p.x)
  expect(trail!.from!.z).toBeCloseTo(p.z)
  expect(arena.snapshot().events).toHaveLength(0)

  const wall = blocks[trail!.block!]
  expect(first.damage[wall.id]).toBeGreaterThan(0)
  const assisted = drive(arena, { yaw, fire: true, lock: enemy.id }, 0.2)
  expect(assisted.events.find(({ kind }) => kind === 'shot')?.block).toBe(wall.id)
  expect(pilot(assisted, enemy.id).hp).toBe(enemy.hp)

  const walkToWall = heading(p, wall)
  const blocked = pilot(drive(arena, { yaw: walkToWall, move: 1 }, 0.55))
  expect(blocked.x).toBeLessThan(wall.x - wall.w / 2)
  const demolished = drive(arena, { yaw: heading(blocked, wall), fire: true }, 2.65)
  expect(demolished.damage[wall.id]).toBe(1)
  expect(demolished.events.some((event) => event.kind === 'collapse' && event.block === wall.id)).toBe(true)
  const inside = pilot(drive(arena, { yaw: heading(pilot(demolished), wall), move: 1 }, 0.42))
  expect(Math.abs(inside.x - wall.x)).toBeLessThan(wall.w / 2)
  expect(Math.abs(inside.z - wall.z)).toBeLessThan(wall.d / 2)
})

test('aim assist corrects an open shot and a defeated pilot respawns with a shield', () => {
  const arena = fullArena()
  const before = bringEnemyIntoStreet(arena)
  const aim = heading(pilot(before), pilot(before, 'p6')) + 0.24
  const miss = drive(arena, { fire: true, yaw: aim }, 0.03)
  expect(miss.events.some(({ target }) => target === 'p6')).toBe(false)
  const down = drive(arena, { fire: true, yaw: aim, lock: 'p6' }, 2.4)
  expect(down.events.some(({ kind, target }) => kind === 'down' && target === 'p6')).toBe(true)
  expect(pilot(down).kills).toBe(1)
  expect(pilot(down, 'p6')).toMatchObject({ hp: 0, deaths: 1 })
  expect(pilot(down, 'p6').respawn).toBeGreaterThan(0)

  const revived = pilot(drive(arena, {}, 4), 'p6')
  expect(revived).toMatchObject({ hp: FRAMES[0].hp, respawn: 0, deaths: 1 })
  expect(revived.shield).toBeGreaterThan(0)
})

test('spends energy to gain altitude and lands with feet on a roof', () => {
  const arena = fullArena()
  const start = pilot(arena.snapshot())
  const roof = blocks.find((b) => b.x === 22 && b.z === 190)
  if (!roof) throw new Error('Missing rooftop on the first spawn street')

  const climb = pilot(drive(arena, { ascend: true }, 1.22))
  expect(climb.y).toBeGreaterThan(roof.h)
  expect(climb.energy).toBeLessThan(100)
  const yaw = heading(start, roof)
  drive(arena, { yaw, move: 1 }, 0.51)
  const landed = pilot(drive(arena, { yaw }, 1.5))
  expect(Math.abs(landed.x - roof.x)).toBeLessThan(roof.w / 2)
  expect(Math.abs(landed.z - roof.z)).toBeLessThan(roof.d / 2)
  expect(landed.y).toBe(roof.h)
  expect(landed.vy).toBe(0)
  expect(landed.energy).toBe(100)
})

test('short burst and blade inputs survive a tick and produce complete trails once', () => {
  const arena = fullArena()
  const before = bringEnemyIntoStreet(arena)
  const p = pilot(before)
  const foe = pilot(before, 'p6')
  const aim = { yaw: heading(p, foe), lock: foe.id }
  arena.input(p.id, { ...idle(), ...aim, burst: true, blade: true })
  const attack = drive(arena, aim, 0.05)
  for (const kind of ['burst', 'blade']) {
    const event = attack.events.find((fx) => fx.kind === kind)
    expect(event?.from).toBeDefined()
    expect([event?.x, event?.y, event?.z].every(Number.isFinite)).toBe(true)
  }
  expect(attack.events.filter(({ kind, target }) => kind === 'hit' && target === foe.id)).toHaveLength(2)
  expect(pilot(attack, foe.id).hp).toBeLessThan(foe.hp)
  expect(pilot(attack).z).toBeLessThan(p.z - 10)
  expect(pilot(attack).energy).toBeLessThan(55)
  expect(pilot(attack).burstCD).toBeGreaterThan(1)
  expect(pilot(attack).bladeCD).toBeGreaterThan(1)
  const next = drive(arena, { ...aim, burst: true, blade: true }, 0.2)
  expect(next.events.some(({ kind }) => kind === 'burst' || kind === 'blade')).toBe(false)
})

test('the kill goal ends a round before the time limit', () => {
  const arena = new Arena()
  arena.add('p1', 'Pilot', 0)
  let state = arena.snapshot()
  while (!state.intermission && state.t < DURATION) {
    arena.step(0.12)
    state = arena.snapshot()
  }
  expect(state.intermission).toBeGreaterThan(0)
  expect(state.left).toBeGreaterThan(0)
  expect(Math.max(...state.pilots.map(({ kills }) => kills))).toBeGreaterThanOrEqual(GOAL)
})

test('time limit freezes play until the next round restores the arena', () => {
  const arena = fullArena()
  const damaged = drive(arena, { yaw: Math.PI / 2, fire: true }, 0.1)
  expect(Object.keys(damaged.damage)).toHaveLength(1)
  const finish = drive(arena, {}, damaged.left)
  expect(finish.left).toBe(0)
  expect(finish.intermission).toBeGreaterThan(0)
  const still = drive(arena, { move: 1, ascend: true, fire: true }, 1)
  expect(pilot(still)).toMatchObject({ x: pilot(finish).x, y: pilot(finish).y, z: pilot(finish).z })
  expect(still.events).toHaveLength(0)
  const restart = drive(arena, {}, still.intermission)
  expect(restart.round).toBe(finish.round + 1)
  expect(restart.left).toBe(DURATION)
  expect(restart.intermission).toBe(0)
  expect(restart.damage).toEqual({})
  expect(
    restart.pilots.every(
      ({ kills, deaths, hp, frame }) => kills === 0 && deaths === 0 && hp === FRAMES[frame].hp,
    ),
  ).toBe(true)
})

test('normalizes finite axes and rejects invalid inputs', () => {
  expect(parseControls({ ...idle(), move: 2, strafe: -3, yaw: 7, pitch: 4 })).toMatchObject({
    move: 1,
    strafe: -1,
    yaw: 7 - 2 * Math.PI,
    pitch: Math.PI / 2,
  })
  expect(parseControls({ ...idle(), yaw: Infinity })).toBeUndefined()
  expect(parseControls({ ...idle(), lock: 'a'.repeat(65) })).toBeUndefined()
  expect(parseControls({ ...idle(), blade: 'true' })).toBeUndefined()
  expect(parseControls(null)).toBeUndefined()
})
