import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accentText, contrast, defaultAppearance, parseAppearance, presets, serializeAppearance } from './appearance.ts'

test('exporta a escolha do sistema e as duas paletas editadas separadamente', () => {
  const theme = {
    ...defaultAppearance, mode: 'system', font: 'mono', fontSize: 16,
    palettes: { dark: { ...presets[1].dark, accent: '#31bcaa' }, light: presets[2].light },
  }
  assert.deepEqual(parseAppearance(serializeAppearance(theme)), theme)
})

test('rejeita cores arbitrárias, temas incompletos e tamanho de fonte fora do intervalo', () => {
  const badPalette = { ...defaultAppearance.palettes.dark, accent: 'url(https://example.test)' }
  assert.throws(() => parseAppearance(serializeAppearance({ ...defaultAppearance, palettes: { ...defaultAppearance.palettes, dark: badPalette } })))
  assert.throws(() => parseAppearance(serializeAppearance({ ...defaultAppearance, palettes: { dark: badPalette } })))
  assert.throws(() => parseAppearance(serializeAppearance({ ...defaultAppearance, fontSize: 30 })))
})

test('escolhe texto legível no destaque e mantém contraste nos temas prontos', () => {
  assert.equal(accentText('#0c1833'), '#ffffff')
  assert.equal(accentText('#fff4be'), '#14121a')
  for (const preset of presets) {
    for (const scheme of ['light', 'dark']) {
      const palette = preset[scheme]
      assert.ok(contrast(palette.ink, palette.canvas) >= 4.5)
      assert.ok(contrast(palette.ink, palette.surface) >= 4.5)
    }
  }
})
