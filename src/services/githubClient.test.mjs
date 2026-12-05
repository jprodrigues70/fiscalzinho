import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GitHubClient } from './githubClient.ts'
import { ActivityMonitor } from './activityMonitor.ts'
import { evaluate } from '../rules/evaluate.ts'
import { emptyGitHub, parseRepositories } from '../storage/settings.ts'

const repository = 'equipe/projeto'
const base = '/repos/' + repository
const sha = 'a'.repeat(40)
const owner = { id: 1, login: 'autor' }
const reviewer = { id: 2, login: 'revisor' }
const issue = { id: 14, number: 12, title: 'Ajuste', user: owner, html_url: 'https://github.com/' + repository + '/issues/12' }
const pull = { ...issue, id: 34, number: 3, draft: false, html_url: 'https://github.com/' + repository + '/pull/3',
  requested_reviewers: [reviewer], head: { sha, ref: 'feature' } }

test('paginação, separação entre PRs e issues, ETags e status dos checks', async () => {
  let build = 'in_progress'
  let secondCheck = 'queued'
  const request = async (path, token, etag) => {
    assert.equal(token, 'fixture')
    const page = path.endsWith('page=2') ? 2 : 1
    if (path === '/user') return etag ? { unchanged: true } : { data: reviewer, etag: 'user' }
    if (path === base) return { data: { id: 42, full_name: repository } }
    if (path.startsWith(base + '/pulls?')) return { data: page === 1 ? [pull] : [], next: page === 1 }
    if (path.startsWith(base + '/issues?')) return { data: [{ ...pull, pull_request: {} }, issue] }
    if (path.startsWith(base + '/commits/' + sha + '/check-runs?')) return { data: { check_runs: [
      { id: 8, name: 'build', status: build, conclusion: build === 'completed' ? 'failure' : null },
      { id: 9, name: 'lint', status: secondCheck, conclusion: null },
    ] } }
    if (path.startsWith(base + '/commits/' + sha + '/statuses?')) return { data: [
      { id: 2, context: 'externo', state: 'success' },
      { id: 1, context: 'externo', state: 'failure' },
    ] }
    throw new Error(path)
  }
  const github = new GitHubClient([repository], 'fixture', request)
  const first = await github.snapshot()
  assert.deepEqual(first.issues.map(item => item.iid), [12])
  assert.equal(first.mergeRequests[0].needsReview, true)
  assert.equal(first.mergeRequests[0].isMine, false)
  assert.equal(first.mergeRequests[0].checks.status, 'running')
  assert.equal(first.mergeRequests[0].checks.jobs.length, 3)
  assert.equal(first.mergeRequests[0].checks.jobs.at(-1).status, 'success')

  const data = new Map()
  const monitor = new ActivityMonitor({ getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) })
  const connection = { ...emptyGitHub, repositories: [repository] }
  assert.deepEqual(monitor.observe(connection, first, evaluate(first)), [])
  build = 'completed'
  const failed = await github.snapshot()
  assert.equal(failed.mergeRequests[0].pipelineFailed, true)
  const actions = evaluate(failed, new Date(), true)
  assert.ok(actions.some(action => action.reference === 'PR #3' && action.severity === 'critical'))
  assert.ok(actions.some(action => action.reference === 'Issue #12' && action.section === 'issues'))
  const [notice] = monitor.observe(connection, failed, actions)
  assert.equal(notice.tone, 'critical')
  assert.equal(notice.reference, 'PR #3')
  assert.equal(notice.pipeline.id, pull.id)
  secondCheck = 'in_progress'
  const changed = await github.snapshot()
  assert.equal(monitor.observe(connection, changed, evaluate(changed))[0].event, 'mr_pipeline')
})

test('normaliza repositórios do GitHub e rejeita URLs ou caminhos incompletos', () => {
  assert.deepEqual(parseRepositories('Equipe/Projeto, equipe/projeto outra/app'), ['equipe/projeto', 'outra/app'])
  for (const input of ['', 'github.com/equipe/projeto', 'equipe/..', 'repo']) {
    assert.throws(() => parseRepositories(input))
  }
})

test('marca issues e PRs de terceiros com labels seguidas sem duplicar PRs', async () => {
  const marked = [{ name: 'Prioridade alta' }, { name: 'backlog' }]
  const request = async path => {
    if (path === '/user') return { data: { id: 10, login: 'dev' } }
    if (path === base) return { data: { id: 42, full_name: repository } }
    if (path.startsWith(base + '/pulls?')) return { data: [{ ...pull, requested_reviewers: [] }] }
    if (path.startsWith(base + '/issues?')) return { data: [
      { ...pull, pull_request: {}, labels: marked },
      { ...issue, labels: marked },
      { ...issue, id: 15, number: 13, labels: [{ name: 'prioridade alta futura' }] },
    ] }
    if (path.includes('/check-runs?')) return { data: { check_runs: [] } }
    if (path.includes('/statuses?')) return { data: [] }
    throw new Error(path)
  }
  const github = new GitHubClient([repository], 'fixture', request, ['prioridade alta'])
  const snapshot = await github.snapshot()
  assert.equal(snapshot.mergeRequests[0].isMine, false)
  assert.equal(snapshot.mergeRequests[0].needsReview, false)
  const followed = evaluate(snapshot, new Date(), true).filter(item => item.followedLabels?.length)
  assert.deepEqual(followed.map(item => [item.reference, item.followedLabels]), [
    ['PR #3', ['Prioridade alta']], ['Issue #12', ['Prioridade alta']],
  ])
})
