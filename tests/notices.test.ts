import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const normalize = (text: string) => text.trim().replace(/[ \t]+$/gm, '')
const notices = normalize(readFileSync('public/THIRD_PARTY_NOTICES.txt', 'utf8'))

for (const name of [
  'three',
  'jose',
  'lucide',
  '@fontsource/barlow-condensed',
  '@fontsource/ibm-plex-mono',
  'vite',
  'rolldown',
]) {
  test('published notices match ' + name, () => {
    const dir = join('node_modules', name)
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const file = ['vite', 'jose'].includes(name) ? 'LICENSE.md' : 'LICENSE'
    const text = readFileSync(join(dir, file), 'utf8').split('# Licenses of bundled dependencies')[0]
    expect(notices).toContain(name + ' ' + pkg.version)
    expect(notices).toContain(normalize(text))
  })
}

test('embedded dependencies and in-game credit link are covered', () => {
  const core = readFileSync('node_modules/three/build/three.core.js', 'utf8')
  const earcut = core.match(/copy of mapbox\/earcut version ([\d.]+)/)
  expect(earcut).not.toBeNull()
  expect(notices).toContain('Mapbox Earcut ' + earcut![1])
  expect(notices).toContain('Real-Time Polygonal-Light Shading with Linearly Transformed Cosines')
  expect(notices).toContain('Apache License')
  expect(readFileSync('src/main.ts', 'utf8')).toContain('href="/THIRD_PARTY_NOTICES.txt"')
})
