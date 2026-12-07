import type { WorkSnapshot } from '../../domain/actions'
import { matchingLabels } from '../../domain/labels.ts'
import type { Pipeline } from '../../domain/pipeline'

const reviewLabels = ['prioridade alta']
const issueLabels = ['segurança']
export const demoFollowedLabels = [...reviewLabels, ...issueLabels]

export const demoIssueByMergeRequest = new Map([[812, 210], [831, 192]])

export function mockSnapshot(followedLabels: string[] = []): WorkSnapshot {
  const reviewMatches = matchingLabels(reviewLabels, followedLabels)
  const issueMatches = matchingLabels(issueLabels, followedLabels)
  const yesterday = new Date(Date.now() - 86_400_000)
  const due = new Date()
  return {
    username: 'demo',
    mergeRequests: [
      { id: 812, iid: 812, projectId: 7, title: 'Validar retorno de conciliação', project: 'financeiro/core',
        sourceBranch: 'feature/validar-conciliacao',
        author: { name: 'Marina Souza', username: 'marina.souza' },
        reviewers: [{ id: 10, name: 'Alex Lima' }, { id: 12, name: 'Rafa Santos' }],
        url: 'https://gitlab.com/gitlab-org/gitlab/-/merge_requests/812', createdAt: yesterday.toISOString(),
        isMine: false, draft: false, hasConflicts: true, needsReview: true, changes: null, pipelineFailed: false },
      { id: 804, iid: 804, projectId: 7, title: 'Corrigir importação de notas', project: 'financeiro/core',
        sourceBranch: 'fix/importacao-de-notas',
        author: { name: 'Alex Lima' },
        reviewers: [{ id: 11, name: 'Marina Souza' }],
        url: 'https://gitlab.com/gitlab-org/gitlab/-/merge_requests/804', createdAt: yesterday.toISOString(),
        isMine: true, draft: false, needsReview: false, changes: null, pipelineFailed: true },
      { id: 831, iid: 831, projectId: 8, title: 'Padronizar o log de auditoria', project: 'financeiro/ops',
        sourceBranch: 'feat/log-de-auditoria', author: { name: 'Rafa Santos' },
        url: 'https://gitlab.com/gitlab-org/gitlab/-/merge_requests/831', createdAt: yesterday.toISOString(),
        isMine: false, draft: false, needsReview: true, changes: null, pipelineFailed: false },
      { id: 819, iid: 819, projectId: 7, title: 'Rascunho de conciliação', project: 'financeiro/core',
        sourceBranch: 'feature/rascunho-conciliacao',
        url: 'https://gitlab.com/gitlab-org/gitlab/-/merge_requests/819', createdAt: yesterday.toISOString(),
        isMine: false, draft: true, needsReview: true, changes: null, pipelineFailed: false },
      ...(reviewMatches.length ? [{ id: 825, iid: 825, projectId: 7, title: 'Conferir regras de exportação', project: 'financeiro/core',
        author: { name: 'Marina Souza' }, followedLabels: reviewMatches,
        url: 'https://gitlab.com/gitlab-org/gitlab/-/merge_requests/825', createdAt: yesterday.toISOString(),
        isMine: false, draft: false, needsReview: false, changes: null, pipelineFailed: false }] : []),
    ],
    issues: [{
      id: 192, iid: 192, projectId: 8, title: 'Revisar o prazo do relatório', project: 'financeiro/ops',
      author: { name: 'Rafa Santos' },
      url: 'https://gitlab.com/gitlab-org/gitlab/-/issues/192', createdAt: yesterday.toISOString(),
      dueDate: [due.getFullYear(), String(due.getMonth() + 1).padStart(2, '0'), String(due.getDate()).padStart(2, '0')].join('-'),
    }, {
      id: 210, iid: 210, projectId: 7, title: 'Revisar classificação fiscal dos produtos', project: 'financeiro/core',
      author: { name: 'Marina Souza' }, url: 'https://gitlab.com/gitlab-org/gitlab/-/issues/210',
      createdAt: yesterday.toISOString(),
      dueDate: [due.getFullYear(), String(due.getMonth() + 1).padStart(2, '0'), String(due.getDate()).padStart(2, '0')].join('-'),
    }, ...(issueMatches.length ? [{ id: 205, iid: 205, projectId: 8, title: 'Investigar diferenças no fechamento', project: 'financeiro/ops',
      author: { name: 'Marina Souza' }, followedLabels: issueMatches,
      url: 'https://gitlab.com/gitlab-org/gitlab/-/issues/205', createdAt: yesterday.toISOString(), dueDate: null }] : [])],
  }
}

export function mockPipeline(iid: number): Pipeline {
  const failed = iid === 804
  return {
    id: iid + 3000, status: failed ? 'failed' : 'running',
    jobs: [
      { id: 1, name: 'build', stage: 'build', status: 'success', allowFailure: false },
      { id: 2, name: 'lint', stage: 'test', status: 'success', allowFailure: false },
      { id: 3, name: 'unit-tests', stage: 'test', status: failed ? 'failed' : 'running', allowFailure: false },
      { id: 4, name: 'deploy-preview', stage: 'deploy', status: failed ? 'skipped' : 'created', allowFailure: false },
    ],
  }
}
