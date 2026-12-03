import assert from 'node:assert/strict'
import { it } from 'node:test'
import { matchesItem } from './itemFilters.ts'

const mr = {
  title: 'Conciliação', reference: 'MR !42', project: 'financeiro',
  mergeRequest: { draft: false, reviewers: [{ id: 7, name: 'João Souza' }] },
}

it('filtra MRs por Draft e Ready sem ocultar issues', () => {
  const draft = { ...mr, mergeRequest: { ...mr.mergeRequest, draft: true } }
  assert.equal(matchesItem(mr, 'ready', ''), true)
  assert.equal(matchesItem(mr, 'draft', ''), false)
  assert.equal(matchesItem(draft, 'ready', ''), false)
  assert.equal(matchesItem(draft, 'draft', ''), true)
  assert.equal(matchesItem(draft, 'all', ''), true)
  assert.equal(matchesItem({ title: 'Issue' }, 'draft', ''), true)
})

it('busca por texto sem distinguir acentos e combina termos', () => {
  assert.equal(matchesItem(mr, 'ready', 'conciliacao !42'), true)
  assert.equal(matchesItem(mr, 'ready', 'joao financeiro'), true)
  assert.equal(matchesItem(mr, 'ready', 'joao inexistente'), false)
})
