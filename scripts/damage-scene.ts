// Browser-only fixture, bundled by render-test and never shipped to players.
import * as T from 'three'
import { City } from '../src/view/city'
import { blocks } from '../src/game/map'
import { packImpact } from '../src/game/impacts'
import type { Fx } from '../src/game/types'

const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(900, 510)
renderer.shadowMap.enabled = true
document.body.replaceChildren(renderer.domElement)
document.body.style.margin = '0'
const scene = new T.Scene()
scene.background = new T.Color(0xbcd2ec)
scene.fog = new T.FogExp2(0xb9c5cf, 0.002)
const sun = new T.DirectionalLight(0xffebd4, 2.6)
sun.position.set(-161, 85, 96)
sun.target.position.set(-117, 0, 20)
sun.castShadow = true
Object.assign(sun.shadow.camera, { left: -56, right: 56, bottom: -56, top: 56, far: 300 })
sun.shadow.mapSize.set(1024, 1024)
sun.shadow.normalBias = 0.12
scene.add(sun, sun.target, new T.HemisphereLight(0xe0e8ff, 0x998877, 1.5))
const camera = new T.PerspectiveCamera(39, 900 / 510, 0.4, 1300)
camera.position.set(-117, 14, 85)
camera.lookAt(-117, 8, 34)
const city = new City(scene, false)
const b = blocks[3],
  z = b.z + b.d / 2
const cuts: number[] = []
let damage = 0
const ctx = document.createElement('canvas')
ctx.width = 900
ctx.height = 510
const g = ctx.getContext('2d', { willReadFrequently: true })!
function capture() {
  renderer.render(scene, camera)
  g.drawImage(renderer.domElement, 0, 0)
  return g.getImageData(0, 0, 900, 510).data
}
const intact = capture()
function render(step: string) {
  let frames = 1
  let events: Fx[] = []
  function hit(x: number, y: number) {
    const point = { x, y, z }
    cuts.push(packImpact(b, point, 2.6))
    damage += 0.075
    if (step !== 'single') events.push({ ...point, kind: 'crack', power: 1, block: b.id })
  }
  if (step === 'single') hit(-132, 10)
  if (step === 'chips') hit(-102, 10)
  if (step === 'spray') frames = 10
  if (step === 'clear') frames = 230
  if (step === 'collapse') {
    damage = 1
    frames = 14
  }
  if (step === 'dust') frames = 25
  if (step === 'rubble') frames = 280
  if (step === 'restore') {
    damage = 0
    cuts.length = 0
  }
  for (let i = 0; i < frames; i++) {
    city.update(1 / 30, { [b.id]: damage }, camera, { [b.id]: cuts }, events)
    events = []
  }
  const data = capture()
  let left = 0,
    right = 0
  for (let y = 120; y < 365; y++)
    for (let x = 36; x < 865; x++) {
      const start = (y * 900 + x) * 4
      if (
        Math.abs(data[start] - intact[start]) +
          Math.abs(data[start + 1] - intact[start + 1]) +
          Math.abs(data[start + 2] - intact[start + 2]) >
        55
      ) {
        if (x < 385) left++
        if (x > 516) right++
      }
    }
  return { left, right }
}
Object.assign(window, { render })
