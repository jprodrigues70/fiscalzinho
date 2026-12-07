import assert from 'node:assert/strict'
import { it } from 'node:test'
import { jobsByStage } from '../../domain/pipeline.ts'
import { evaluate } from '../../rules/evaluate.ts'
import { GitLabClient } from './client.ts'

it('retorna MRs quando as issues falham e retorna issues quando os MRs falham', async () => {
  const item = { id: 1, iid: 2, project_id: 10, title: 'Item monitorado' }
  const failure = 'GitLab retornou HTTP 503.'
  let issuesFail = true
  globalThis.window = { __TAURI_INTERNALS__: {
    async invoke(_command, { path }) {
      if (path === '/user') return { data: { id: 42, username: 'dev' } }
      if (path.startsWith('/issues?')) {
        if (issuesFail) throw failure
        return { data: [item] }
      }
      if (path.startsWith('/merge_requests?')) {
        if (!issuesFail) throw failure
        return { data: [{ ...item, source_branch: 'feature/conciliacao' }] }
      }
      if (path === '/projects/10/merge_requests/2') return { data: { ...item, draft: true } }
      assert.fail(path)
    },
  } }
  try {
    const client = new GitLabClient({ base: 'https://gitlab.example.com', projectIds: [10], groupIds: [] })
    const withMergeRequests = await client.snapshot()
    assert.deepEqual(withMergeRequests.failures, { issues: failure })
    assert.deepEqual(withMergeRequests.mergeRequests.map(mr => mr.id), [1])
    assert.equal(evaluate(withMergeRequests, new Date(), true)[0].mergeRequest.sourceBranch, 'feature/conciliacao')

    issuesFail = false
    const withIssues = await client.snapshot()
    assert.deepEqual(withIssues.failures, { mergeRequests: failure })
    assert.deepEqual(withIssues.issues.map(issue => issue.id), [1])
  } finally {
    delete globalThis.window
  }
})

it('repete a consulta de issues com o filtro legado após HTTP 400 em qualquer instância', async () => {
  const paths = []
  const assigned = '/issues?state=opened&scope=assigned_to_me&per_page=100&page=1'
  const legacy = '/issues?state=opened&scope=all&assignee_id=42&per_page=100&page=1'
  globalThis.window = { __TAURI_INTERNALS__: {
    async invoke(_command, { path }) {
      paths.push(path)
      if (path === assigned) throw 'GitLab retornou HTTP 400.'
      assert.equal(path, legacy)
      return { data: [] }
    },
  } }
  try {
    for (const base of ['https://gitlab.com', 'https://gitlab.example.com']) {
      paths.length = 0
      const instance = new GitLabClient({ base })
      assert.deepEqual(await instance.getMyAssignedIssues({ id: 42 }), [])
      assert.deepEqual(paths, [assigned, legacy])
    }
  } finally {
    delete globalThis.window
  }
})

it('busca as páginas de jobs no projeto do pipeline e lê gatilhos de instâncias antigas', async () => {
  const paths = []
  const job = (id, stage) => ({
    id, stage, name: 'job-' + id, status: 'success', allow_failure: false,
    web_url: 'https://gitlab.example.com/team/repo/-/jobs/' + id,
  })
  const responses = new Map([
    ['/projects/10/merge_requests/42', { data: { head_pipeline: { id: 12, project_id: 20, status: 'running' } } }],
    ['/projects/20/pipelines/12/jobs?per_page=100&page=1', { data: [job(3, 'test')], nextPage: 2 }],
    ['/projects/20/pipelines/12/jobs?per_page=100&page=2', { data: [job(1, 'build')] }],
    ['/projects/20/pipelines/12/bridges?per_page=100&page=1', { data: [job(2, 'test')] }],
  ])
  globalThis.window = {
    __TAURI_INTERNALS__: {
      async invoke(command, { path }) {
        assert.equal(command, 'gitlab_request')
        paths.push(path)
        if (path.includes('/trigger_jobs?')) throw 'GitLab retornou HTTP 404.'
        assert.ok(responses.has(path), path)
        return responses.get(path)
      },
    },
  }
  try {
    const pipeline = await new GitLabClient({ base: 'https://gitlab.example.com' }).getPipeline({ projectId: 10, iid: 42 })
    assert.equal(pipeline.status, 'running')
    assert.deepEqual(jobsByStage(pipeline.jobs).map(([stage, jobs]) => [stage, jobs.map(job => job.id)]),
      [['build', [1]], ['test', [2, 3]]])
    assert.equal(pipeline.jobs.find(job => job.id === 3).url, 'https://gitlab.example.com/team/repo/-/jobs/3')
    assert.equal(paths.length, 5)
  } finally {
    delete globalThis.window
  }
})

it('encaminha as ações ao GitLab e ao projeto corretos', async () => {
  const calls = []
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, args) { calls.push([command, args]) } } }
  try {
    const base = 'https://gitlab.example.com/code'
    const client = new GitLabClient({ base })
    await client.closeIssue({ projectId: 17, iid: 9 })
    await client.requestReview(base + '/group/subgroup/repo/-/merge_requests/8', 8, 33)
    assert.deepEqual(calls, [
      ['gitlab_close_issue', { base, projectId: 17, iid: 9 }],
      ['gitlab_request_review', { base, projectPath: 'group/subgroup/repo', iid: 8, reviewerId: 33 }],
    ])
    assert.throws(() => client.requestReview('https://other.example.com/group/repo/-/merge_requests/8', 8, 33))
  } finally {
    delete globalThis.window
  }
})

it('consulta o pipeline de push pelo commit do merge e pela branch de destino', async () => {
  const sha = 'a'.repeat(40)
  const branch = 'release/2026.12'
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, { path }) {
    assert.equal(command, 'gitlab_request')
    if (path === '/projects/42/merge_requests/8') {
      return { data: { state: 'merged', target_project_id: 50, target_branch: branch, merge_commit_sha: sha, sha: 'b'.repeat(40) } }
    }
    const url = new URL('https://gitlab.example.com' + path)
    assert.equal(url.pathname, '/projects/50/pipelines')
    assert.equal(url.searchParams.get('ref'), branch)
    assert.equal(url.searchParams.get('sha'), sha)
    return { data: [
      { id: 13, source: 'push', ref: 'other', sha, status: 'success' },
      { id: 12, source: 'web', ref: branch, sha, status: 'success' },
      { id: 11, source: 'push', ref: branch, sha, status: 'failed' },
    ] }
  } } }
  try {
    const client = new GitLabClient({ base: 'https://gitlab.example.com' })
    const merge = await client.getMergeOutcome({ projectId: 42, iid: 8 })
  assert.deepEqual(merge, { merged: true, projectId: 50, branch, sha, url: undefined })
    assert.equal((await client.getTargetPipeline(merge.projectId, merge.branch, merge.sha)).id, 11)
  } finally {
    delete globalThis.window
  }
})

it('abre uma discussão com menção somente enquanto o MR estiver aberto e em conflito', async () => {
  const base = 'https://gitlab.example.com/code'
  const target = { projectId: 17, iid: 8 }
  const writes = []
  const mr = { state: 'opened', detailed_merge_status: 'conflict', author: { username: 'marina.souza' } }
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, args) {
    if (command === 'gitlab_request') {
      assert.equal(args.base, base)
      assert.equal(args.path, '/projects/17/merge_requests/8')
      return { data: mr }
    }
    writes.push([command, args])
  } } }
  try {
    const client = new GitLabClient({ base })
    await client.commentOnConflict(target, 'marina.souza', 'Pode resolver o conflito?')
    await assert.rejects(client.commentOnConflict(target, 'outro.author', 'Teste'), /autor do MR mudou/)
    mr.detailed_merge_status = 'mergeable'
    await assert.rejects(client.commentOnConflict(target, 'marina.souza', 'Teste'), /não confirma um conflito/)
    assert.deepEqual(writes, [[
      'gitlab_create_mr_discussion', { base, ...target, body: '@marina.souza Pode resolver o conflito?' },
    ]])
  } finally {
    delete globalThis.window
  }
})

it('acompanha qualquer label do GitLab dentro do escopo, sem duplicar itens', async () => {
  const item = { id: 1, iid: 1, project_id: 10, title: 'Item de outra pessoa', labels: ['prioridade alta', 'segurança'] }
  const paths = []
  globalThis.window = { __TAURI_INTERNALS__: {
    async invoke(_command, { path }) {
      paths.push(path)
      if (path === '/user') return { data: { id: 42, username: 'dev' } }
      if (path === '/projects/10/merge_requests/1') return { data: item }
      const query = new URL('https://gitlab.example.com' + path).searchParams
      if (!query.has('labels')) return { data: [] }
      assert.equal(query.get('scope'), 'all')
      const data = query.get('labels') === 'prioridade alta'
        ? [item, { ...item, id: 2, project_id: 20 }]
        : [item, { ...item, id: 3, iid: 3, labels: ['segurança'] }]
      return { data: path.startsWith('/merge_requests') ? data.filter(mr => mr.id !== 3) : data }
    },
  } }
  try {
    const client = new GitLabClient({ base: 'https://gitlab.example.com', projectIds: [10], groupIds: [],
      followedLabels: ['prioridade alta', 'segurança'] })
    const snapshot = await client.snapshot()
    assert.deepEqual(snapshot.failures, {})
    assert.deepEqual(snapshot.mergeRequests.map(mr => mr.id), [1])
    assert.deepEqual(snapshot.issues.map(issue => issue.id), [1, 3])
    assert.equal(snapshot.mergeRequests[0].isMine, false)
    assert.equal(snapshot.mergeRequests[0].needsReview, false)
    assert.equal(paths.filter(path => path.includes('&labels=')).length, 4)
    const actions = evaluate(snapshot, new Date(), true)
    assert.equal(actions.length, 3)
    assert.ok(actions.every(action => action.severity === 'neutral'))
    assert.deepEqual(actions[0].followedLabels, item.labels)
  } finally {
    delete globalThis.window
  }
})

it('busca o menor prazo de uma issue aberta mesmo quando o vínculo não traz a data', async () => {
  const calls = []
  globalThis.window = { __TAURI_INTERNALS__: {
    async invoke(_command, { path }) {
      calls.push(path)
      if (path.startsWith('/projects/10/merge_requests/2/related_issues?')) {
        return { data: [
          { state: 'closed', project_id: 10, iid: 1, due_date: '2026-12-01' },
          { state: 'opened', project_id: 10, iid: 3, due_date: '2026-12-12', web_url: 'https://gitlab.example.com/team/one/-/issues/3' },
          { state: 'opened', project_id: 20, iid: 4 },
        ] }
      }
      if (path === '/projects/20/issues/4') {
        return { data: { state: 'opened', iid: 4, due_date: '2026-12-08', web_url: 'https://gitlab.example.com/team/two/-/issues/4' } }
      }
      assert.fail(path)
    },
  } }
  try {
    const client = new GitLabClient({ base: 'https://gitlab.example.com', projectIds: [10], groupIds: [] })
    assert.deepEqual(await client.getRelatedIssueDeadline({ projectId: 10, iid: 2 }), {
      iid: 4, dueDate: '2026-12-08', url: 'https://gitlab.example.com/team/two/-/issues/4',
    })
    assert.equal(calls.length, 2)
  } finally {
    delete globalThis.window
  }
})
