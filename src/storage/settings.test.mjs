import assert from 'node:assert/strict'
import { it } from 'node:test'
import { combineConnectionActions } from '../rules/connectionActions.ts'
import { decodeSettings, parseGitLabScope, parsePollingSeconds, pollingDelay } from './settings.ts'
import { notificationBanner, notificationEnabled, notificationGroups, updateNoticeHistory } from '../domain/notifications.ts'

it('migra uma conexão antiga sem alterar a chave do token nem o modelo do Codex', () => {
  const old = {
    base: 'https://gitlab.interno.example/git', projectIds: [19, 42], groupIds: [4],
    reviewTemplate: 'Revise {{mr_url}}',
  }
  const settings = decodeSettings(JSON.stringify(old))
  assert.deepEqual(settings, {
    connections: [{ base: old.base, projectIds: [19, 42], groupIds: [4] }],
    reviewTemplate: old.reviewTemplate,
  })
})

it('mantém os filtros independentes para cada URL base', () => {
  const settings = {
    connections: [
      { base: 'https://gitlab.com', projectIds: [42], groupIds: [] },
      { base: 'https://gitlab.interno.example', projectIds: [42], groupIds: [7] },
    ],
  }
  assert.deepEqual(decodeSettings(JSON.stringify(settings)).connections, settings.connections)
})

it('aceita URLs e IDs na mesma lista e respeita o caminho base da instância', () => {
  const base = 'https://gitlab.interno.example/git'
  assert.deepEqual(parseGitLabScope(`42, ${base}/grupo/subgrupo/projeto/?ref=main, 42`, base),
    [42, 'grupo/subgrupo/projeto'])
  assert.deepEqual(parseGitLabScope(`${base}/grupo/subgrupo`, base), ['grupo/subgrupo'])
  for (const invalid of ['https://gitlab.com/grupo/projeto', `${base}lab/grupo`, `${base}/grupo/projeto/-/issues/1`]) {
    assert.throws(() => parseGitLabScope(invalid, base))
  }
})

it('distingue IDs iguais em instâncias diferentes e prioriza a ação crítica', () => {
  const baseA = 'https://gitlab.com'
  const baseB = 'https://gitlab.interno.example'
  const item = { id: 'review_required:42', severity: 'attention' }
  const actions = combineConnectionActions(new Map([
    [baseA, [item]],
    [baseB, [{ ...item, severity: 'critical' }]],
  ]))
  assert.deepEqual(actions.map(action => action.sourceBase), [baseB, baseA])
  assert.equal(new Set(actions.map(action => action.id)).size, 2)
})

it('usa cinco minutos como padrão e respeita o mínimo de 30 segundos', () => {
  assert.equal(pollingDelay(decodeSettings('{"connections":[]}')), 300_000)
  assert.equal(pollingDelay(decodeSettings('{"connections":[],"pollingSeconds":30}')), 30_000)
  assert.equal(pollingDelay(decodeSettings('{"connections":[],"pollingSeconds":29}')), 300_000)
  assert.equal(pollingDelay(decodeSettings('{"connections":[],"pollingSeconds":2147484}')), 300_000)
  assert.equal(parsePollingSeconds('90'), 90)
  for (const invalid of ['29', '', '30.5', 'Infinity', '2147484']) {
    assert.throws(() => parsePollingSeconds(invalid))
  }
})

it('preserva preferências por evento e mantém ativos os eventos sem preferência', () => {
  const enabledByDefault = decodeSettings('{"connections":[]}')
  const setup = decodeSettings('{"connections":[],"notificationEvents":{"mr_ready":false,"mr_pipeline":false,"target_pipeline":true}}')
  const events = notificationGroups.flatMap(group => group.events.map(event => event.id))
  assert.ok(events.every(event => notificationEnabled(enabledByDefault.notificationEvents, event)))
  assert.deepEqual(events.filter(event => !notificationEnabled(setup.notificationEvents, event)), ['mr_ready', 'mr_pipeline'])
  assert.equal(notificationEnabled(setup.notificationEvents, 'target_pipeline'), true)
})

it('substitui o aviso do mesmo pipeline e reserva banner para o que precisa de atenção', () => {
  const pipeline = { base: 'https://gitlab.example', projectId: 42, id: 7 }
  const running = { pipeline, title: 'Em execução', tone: 'neutral', read: true }
  const failed = { pipeline, title: 'Falhou', tone: 'critical', read: false }
  const different = { ...running, pipeline: { ...pipeline, base: 'https://other.example' } }
  assert.deepEqual(updateNoticeHistory([running, different], [failed]), [failed, different])
  assert.equal(notificationBanner(running), false)
  assert.equal(notificationBanner(failed), true)
  assert.equal(notificationBanner({ tone: 'success', banner: true }), true)
})
