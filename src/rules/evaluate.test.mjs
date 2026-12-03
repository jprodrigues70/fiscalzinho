import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { evaluate } from './evaluate.ts'

const now = new Date(2026, 11, 3, 23, 45)
const mr = {
  id: 812, iid: 812, projectId: 7, project: 'demo/core', title: 'Importação',
  author: { name: 'Ada Lima', avatarUrl: 'https://gitlab.example.com/avatar/ada.png' },
  url: 'https://gitlab.example.com/demo/core/-/merge_requests/812', createdAt: '2026-12-01T10:00:00Z',
  isMine: false, needsReview: true, changes: null, pipelineFailed: false, draft: false,
}
const issue = {
  id: 192, iid: 192, projectId: 7, project: 'demo/core', title: 'Relatório',
  url: 'https://gitlab.example.com/demo/core/-/issues/192', createdAt: '2026-12-01T10:00:00Z', dueDate: null,
}

function run(mergeRequests = [], issues = []) {
  return evaluate({ username: 'ada', mergeRequests, issues }, now)
}

describe('regras de itens acionáveis', () => {
  it('sinaliza revisão pendente', () => {
    const [item] = run([mr])
    assert.equal(item.type, 'review_required')
    assert.equal(item.actionOwner, 'ada')
    assert.equal(item.severity, 'attention')
    assert.equal(item.url, mr.url)
    assert.deepEqual(item.mergeRequest, { projectId: 7, iid: 812, draft: false, reviewers: [] })
    assert.deepEqual(item.author, mr.author)
  })
  it('ignora revisão já aprovada ou em rascunho', () => {
    assert.deepEqual(run([{ ...mr, needsReview: false }, { ...mr, draft: true }]), [])
  })
  it('mostra o conflito na lista de MRs mesmo sem revisão pendente', () => {
    const author = { ...mr.author, username: 'ada.lima' }
    const [item] = evaluate({ username: 'ada', issues: [], mergeRequests: [
      { ...mr, author, needsReview: false, hasConflicts: true },
    ] }, now, true)
    assert.equal(item.mergeRequest.hasConflicts, true)
    assert.equal(item.reason, 'Aguardando resolução do conflito')
    assert.equal(item.author.username, 'ada.lima')
  })
  for (const changes of ['requested', 'discussions']) {
    it('sinaliza mudanças por ' + changes, () => {
      assert.equal(run([{ ...mr, needsReview: false, changes }])[0].type, 'changes_requested')
    })
  }
  it('prioriza falha de pipeline', () => {
    const items = run([{ ...mr, pipelineFailed: true }])
    assert.deepEqual(items.map(item => item.type), ['pipeline_failed', 'review_required'])
    assert.equal(items[0].severity, 'critical')
  })
  it('marca issue vencida', () => {
    const [item] = run([], [{ ...issue, dueDate: '2026-12-02' }])
    assert.equal(item.type, 'issue_overdue')
    assert.equal(item.severity, 'critical')
  })
  for (const dueDate of ['2026-12-03', '2026-12-06']) {
    it('inclui vencimento próximo ' + dueDate, () => {
      assert.equal(run([], [{ ...issue, dueDate }])[0].type, 'issue_due_soon')
    })
  }
  it('ignora issue distante ou sem prazo', () => {
    assert.deepEqual(run([], [{ ...issue, dueDate: '2026-12-07' }, issue]), [])
  })
  it('retorna vazio quando não há trabalho', () => {
    assert.deepEqual(run(), [])
  })
  it('separa itens pela autoria do MR e pelo tipo de recurso', () => {
    const mine = { ...mr, id: 813, isMine: true, needsReview: false, pipelineFailed: true }
    const due = { ...issue, dueDate: '2026-12-03' }
    const items = run([mr, mine], [due])
    assert.deepEqual(items.map(item => item.section), ['my_merge_requests', 'other_merge_requests', 'issues'])
  })
  it('lista rascunhos e issues sem prazo sem elevar o contador de pendências', () => {
    const items = evaluate({ username: 'ada', mergeRequests: [{ ...mr, draft: true }], issues: [issue] }, now, true)
    assert.deepEqual(items.map(item => [item.type, item.severity]), [['mr_open', 'neutral'], ['issue_open', 'neutral']])
    assert.equal(items[0].mergeRequest.draft, true)
    assert.deepEqual(items[1].issue, { projectId: 7, iid: 192 })
  })
})
