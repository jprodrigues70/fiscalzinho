import assert from 'node:assert/strict'
import { it } from 'node:test'
import { codexIssueLink, codexJobLink, codexReviewLink } from './codexReview.ts'

it('abre um novo chat com o MR, sem parâmetros do GitLab', () => {
  const mr = 'https://gitlab.example.com/git/equipe/projeto/-/merge_requests/42'
  const link = new URL(codexReviewLink(mr + '?private_token=example#note_1'))
  assert.equal(link.protocol, 'codex:')
  assert.equal(link.host, 'threads')
  assert.equal(link.pathname, '/new')
  assert.equal(link.searchParams.get('originUrl'), 'https://gitlab.example.com/git/equipe/projeto.git')
  const prompt = link.searchParams.get('prompt')
  assert.ok(prompt.includes(mr + '\n'))
  assert.ok(prompt.includes('!42'))
  assert.ok(!prompt.includes('private_token'))
})

it('rejeita issues e URLs com credenciais', () => {
  assert.throws(() => codexReviewLink('https://gitlab.example.com/team/repo/-/issues/42'))
  assert.throws(() => codexReviewLink('https://user:secret@gitlab.example.com/team/repo/-/merge_requests/42'))
})

it('substitui os campos do modelo e acrescenta o link quando ele for omitido', () => {
  const mr = 'https://gitlab.example.com/team/repo/-/merge_requests/42'
  const complete = new URL(codexReviewLink(mr, 'Verifique !{{mr_iid}} em {{mr_url}}.'))
  assert.equal(complete.searchParams.get('prompt'), 'Verifique !42 em ' + mr + '.')
  const withoutLink = new URL(codexReviewLink(mr, 'Verifique a cobertura.'))
  assert.equal(withoutLink.searchParams.get('prompt'), 'Verifique a cobertura.\n\n' + mr)
})

it('preenche um pedido de implementação para a issue e associa o repositório', () => {
  const issue = 'https://gitlab.example.com/team/repo/-/issues/192'
  const link = new URL(codexIssueLink(issue))
  assert.equal(link.searchParams.get('originUrl'), 'https://gitlab.example.com/team/repo.git')
  assert.match(link.searchParams.get('prompt'), /Implemente a solução para a issue #192/)
  assert.ok(link.searchParams.get('prompt').includes(issue))
  assert.throws(() => codexIssueLink('https://gitlab.example.com/team/repo/-/merge_requests/42'))
})

it('preenche o diagnóstico com o job, pipeline, branch e commit', () => {
  const base = 'https://gitlab.example.com/team/repo/-/'
  const url = new URL(codexJobLink({
    mrUrl: base + 'merge_requests/42', pipelineId: 70, pipelineUrl: base + 'pipelines/70',
    jobId: 99, jobName: 'unit-tests', jobStage: 'test', jobUrl: base + 'jobs/99?token=example',
    branch: 'master', sha: 'a'.repeat(40),
  }))
  const prompt = url.searchParams.get('prompt')
  for (const value of ['unit-tests', 'Pipeline #70', 'Branch: master', 'a'.repeat(40), base + 'jobs/99', 'MR !42'])
    assert.ok(prompt.includes(value))
  assert.ok(!prompt.includes('token=example'))
})
