import { createElement, type IconNode } from 'lucide'
import type { Frame } from './game/types'

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector<T>(sel)!
export const icon = (node: IconNode, size = 22) =>
  createElement(node, { width: size, height: size, 'stroke-width': 1.8, 'aria-hidden': 'true' }).outerHTML
export const touch = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 1
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))
export type Options = {
  name: string
  volume: number
  frame: Frame
  sensitivity: number
  quality: 'auto' | 'low' | 'high'
  shake: boolean
  assist: boolean
}
export const settings: Options = {
  name: 'PILOT-' + (100 + Math.floor(Math.random() * 900)),
  volume: 55,
  frame: 0,
  sensitivity: 1,
  quality: 'auto',
  shake: true,
  assist: true,
}
try {
  const saved = JSON.parse(localStorage.getItem('collapse.v1') || '{}')
  for (const k of Object.keys(settings) as (keyof Options)[])
    if (typeof saved[k] === typeof settings[k]) Object.assign(settings, { [k]: saved[k] })
} catch {}
export function save() {
  try {
    localStorage.setItem('collapse.v1', JSON.stringify(settings))
  } catch {}
}
export const lowQuality = () => settings.quality === 'low' || (settings.quality === 'auto' && touch)
export const titleOf = ['汎用二脚', '高機動二脚', '重装二脚']
export function cleanRoom(v: string) {
  return v
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8)
}
