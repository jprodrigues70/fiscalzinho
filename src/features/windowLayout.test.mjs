import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/window'
import { resizeWindow } from './windowLayout.ts'

const fullHd = {
  scaleFactor: 1,
  workArea: { position: new PhysicalPosition(0, 0), size: new PhysicalSize(1920, 1040) },
}
const fourK = {
  scaleFactor: 1.5,
  workArea: { position: new PhysicalPosition(1920, 0), size: new PhysicalSize(3840, 2100) },
}

function fixture() {
  let position = new PhysicalPosition(100, 80)
  let size = new PhysicalSize(88, 88)
  let scale = 1
  const calls = []
  return {
    calls,
    layout: { widgetPosition: null, expandedSize: null, applied: null },
    win: {
      outerPosition: async () => position,
      innerSize: async () => size,
      scaleFactor: async () => scale,
      setMinSize: async () => {},
      setResizable: async () => {},
      setSize: async next => { size = next; calls.push(['size', next.width, next.height]) },
      setPosition: async next => { position = next; calls.push(['position', next.x, next.y]) },
    },
    move(x, y, dpi) { position = new PhysicalPosition(x, y); scale = dpi },
    size(width, height) { size = new PhysicalSize(width, height) },
  }
}

test('abre na escala do monitor de destino mesmo antes de a janela atualizar o DPI', async () => {
  const app = fixture()
  app.move(5600, 2000, 1)
  await resizeWindow('panel', app.layout, app.win, async () => null, async () => fourK)
  assert.deepEqual(app.calls, [['position', 5109, 1350], ['size', 651, 750]])
  app.move(5109, 1350, 1.5)
  await resizeWindow('widget', app.layout, app.win, async () => fourK, async () => fourK)
  assert.deepEqual(app.calls.slice(-2), [['position', 5600, 2000], ['size', 132, 132]])
})

test('restaura a posição e escala originais mesmo após arrastar o painel aberto', async () => {
  const app = fixture()
  await resizeWindow('panel', app.layout, app.win, async () => fullHd, async () => fullHd)
  app.move(2200, 300, 1.5)
  await resizeWindow('widget', app.layout, app.win, async () => fullHd, async () => fourK)
  assert.deepEqual(app.calls.slice(-2), [['position', 100, 80], ['size', 88, 88]])
  assert.equal(app.layout.expandedSize, null)
})

test('mantém o tamanho escolhido pelo usuário ao reabrir em outro monitor', async () => {
  const app = fixture()
  await resizeWindow('panel', app.layout, app.win, async () => fullHd, async () => fullHd)
  app.size(500, 550)
  await resizeWindow('widget', app.layout, app.win, async () => fullHd, async () => fullHd)
  app.move(2200, 300, 1.5)
  await resizeWindow('panel', app.layout, app.win, async () => fourK, async () => fourK)
  assert.deepEqual(app.calls.at(-1), ['size', 750, 825])
})
