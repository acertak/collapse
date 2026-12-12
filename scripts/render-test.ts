import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
const bundle = await Bun.build({
  entrypoints: ['scripts/damage-scene.ts'],
  target: 'browser',
  format: 'iife',
})
if (!bundle.success) throw new Error(bundle.logs.join('\n'))
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
try {
  await mkdir('test-results', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 900, height: 510 } })
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
      console.error(msg.text().slice(0, 2500))
    }
  })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.addScriptTag({ content: await bundle.outputs[0].text() })
  for (const step of [
    'intact',
    'single',
    'chips',
    'spray',
    'clear',
    'collapse',
    'dust',
    'rubble',
    'restore',
  ]) {
    const pixels = await page.evaluate(
      (name) =>
        (window as unknown as { render: (s: string) => { left: number; right: number } }).render(name),
      step,
    )
    console.log(step, pixels)
    await page.screenshot({ path: 'test-results/damage-' + step + '.jpg', quality: 93 })
    if (step === 'single') {
      assert.ok(pixels.left > 1000, 'the struck bay must change visibly')
      assert.ok(pixels.right < 150, 'unstruck bays must remain intact')
    }
    if (step === 'clear') assert.ok(pixels.left > 1000 && pixels.right > 1000)
    if (step === 'restore') assert.ok(pixels.left + pixels.right < 200, 'restored exterior')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
