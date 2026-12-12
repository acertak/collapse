// Metres, +Y up, +X east, -Z north. Yaw=0 north, positive turns east, pitch up positive.
export type Block = { id: number; x: number; z: number; w: number; d: number; h: number; style: number }
export type Frame = 0 | 1 | 2
export type Controls = {
  move: number
  strafe: number
  yaw: number
  pitch: number
  boost: boolean
  ascend: boolean
  fire: boolean
  burst: boolean
  blade: boolean
  lock: string
}
export type Pilot = {
  id: string
  name: string
  frame: Frame
  bot: boolean
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  yaw: number
  pitch: number
  hp: number
  energy: number
  kills: number
  deaths: number
  respawn: number
  shield: number
  boost: boolean
  burstCD: number
  bladeCD: number
}
export type Point = { x: number; y: number; z: number }
export type Fx = Point & {
  kind: 'shot' | 'burst' | 'blade' | 'hit' | 'down' | 'crack' | 'collapse' | 'dash'
  from?: Point
  owner?: string
  target?: string
  block?: number
  power?: number
}
export type State = {
  round: number
  t: number
  left: number
  intermission: number
  pilots: Pilot[]
  damage: Record<number, number>
  impacts: Record<number, number[]>
  events: Fx[]
}
export const idle = (): Controls => ({
  move: 0,
  strafe: 0,
  yaw: 0,
  pitch: 0,
  boost: false,
  ascend: false,
  fire: false,
  burst: false,
  blade: false,
  lock: '',
})
export const FRAMES = [
  { name: 'KAGERŌ', hp: 3200, speed: 46, boost: 115 },
  { name: 'HAYATE', hp: 2400, speed: 58, boost: 145 },
  { name: 'GŌRA', hp: 4400, speed: 37, boost: 92 },
] as const
export const LIMIT = 500
export const DURATION = 180
export const GOAL = 8
