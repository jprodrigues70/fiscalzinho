import assert from 'node:assert/strict'
import { it } from 'node:test'
import { ActivityMonitor } from './activityMonitor.ts'

const connection = { base: 'https://gitlab.example.test', projectIds: [42], groupIds: [] }
const mr = {
  projectId: 42, iid: 8, title: 'Ajuste de cobranças', project: 'financeiro/core', pipelineStatus: 'running',
  url: connection.base + '/financeiro/core/-/merge_requests/8',
  pipelineUrl: connection.base + '/financeiro/core/-/pipelines/22',
}
const issue = { projectId: 42, iid: 9, title: 'Pendência', project: mr.project, dueDate: null,
  url: connection.base + '/financeiro/core/-/issues/9' }
const snapshot = (mergeRequests, issues = []) => ({ username: 'fiscal', mergeRequests, issues })

function memory() {
  const data = new Map()
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
}

it('estabelece uma base silenciosa e avisa uma vez sobre mudanças de MRs, issues e pipelines', () => {
  const monitor = new ActivityMonitor(memory())
  assert.deepEqual(monitor.observe(connection, snapshot([mr], [issue]), []), [])
  const updated = snapshot([{ ...mr, pipelineStatus: 'failed' }], [{ ...issue, title: 'Novo título' }])
  const notices = monitor.observe(connection, updated, [])
  assert.deepEqual(notices.map(({ title, kind, url }) => ({ title, kind, url })), [
    { title: 'Pipeline falhou', kind: 'pipeline', url: mr.pipelineUrl },
    { title: 'Issue atualizada', kind: 'issue', url: issue.url },
  ])
  assert.deepEqual(monitor.observe(connection, updated, []), [])
})

it('detecta um merge fora do app e acompanha o pipeline mesmo após reiniciar', async () => {
  const storage = memory()
  const monitor = new ActivityMonitor(storage)
  monitor.observe(connection, snapshot([mr]), [])
  monitor.observe(connection, snapshot([]), [])
  let status
  const client = {
    async getMergeOutcome(ref) {
      assert.equal(ref.iid, 8)
      return { merged: true, projectId: 50, branch: 'master', sha: 'a'.repeat(40) }
    },
    async getTargetPipeline(projectId, branch, sha) {
      assert.deepEqual([projectId, branch, sha], [50, 'master', 'a'.repeat(40)])
      return status ? { id: 91, status, url: connection.base + '/financeiro/core/-/pipelines/91' } : null
    },
  }
  assert.equal((await monitor.checkMerges(connection.base, client))[0].title, 'MR mesclado em master')
  const reopened = new ActivityMonitor(storage)
  status = 'running'
  const running = (await reopened.checkMerges(connection.base, client))[0]
  assert.equal(running.event, 'target_pipeline')
  assert.equal(running.title, 'Pipeline em execução')
  assert.equal(running.url, connection.base + '/financeiro/core/-/pipelines/91')
  assert.match(running.detail, /^master/)
  assert.deepEqual(await reopened.checkMerges(connection.base, client), [])
  status = 'failed'
  assert.equal((await reopened.checkMerges(connection.base, client))[0].tone, 'critical')
  status = 'success'
  assert.equal((await reopened.checkMerges(connection.base, client))[0].title, 'Pipeline concluído com sucesso')
  assert.deepEqual(await reopened.checkMerges(connection.base, client), [])
})

it('não perde um merge confirmado no app antes do GitLab refletir a mudança', async () => {
  const storage = memory()
  const monitor = new ActivityMonitor(storage)
  monitor.recordMerge({ sourceBase: connection.base, title: mr.title, project: mr.project, mergeRequest: mr })
  let merged = false
  const client = {
    async getMergeOutcome() { return { merged, projectId: 42, branch: 'main', sha: 'b'.repeat(40) } },
    async getTargetPipeline() { return { id: 90, status: 'success' } },
  }
  assert.deepEqual(await monitor.checkMerges(connection.base, client), [])
  merged = true
  const reopened = new ActivityMonitor(storage)
  assert.equal((await reopened.checkMerges(connection.base, client)).length, 2)
})

it('anuncia Draft → Ready e a mudança de pipeline na mesma consulta', () => {
  const storage = memory()
  const monitor = new ActivityMonitor(storage)
  monitor.observe(connection, snapshot([{ ...mr, draft: true }]), [])
  const saved = JSON.parse(storage.getItem('fiscalzinho.activity.v1'))
  // Previous releases kept the draft state only in the serialized signature.
  delete Object.values(saved.snapshots)[0][0].draft
  storage.setItem('fiscalzinho.activity.v1', JSON.stringify(saved))
  const updated = new ActivityMonitor(storage)
  assert.deepEqual(updated.observe(connection, snapshot([{ ...mr, draft: false, pipelineStatus: 'success' }]), [])
    .map(notice => [notice.event, notice.title, notice.url]), [
    ['mr_ready', 'Draft → Ready', mr.url],
    ['mr_pipeline', 'Pipeline concluído com sucesso', mr.pipelineUrl],
  ])
  assert.equal(updated.observe(connection, snapshot([{ ...mr, draft: true, pipelineStatus: 'success' }]), [])[0].title,
    'Ready → Draft')
})
