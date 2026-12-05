import { matchingLabels } from '../domain/labels.ts'
import type { ActionItem } from '../domain/actions'

export type MrFilter = 'ready' | 'draft' | 'all'

function searchable(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR')
}

export function matchesItem(item: ActionItem, mrFilter: MrFilter, query: string, labels: string[] = []) {
  if (labels.length && !matchingLabels(item.followedLabels, labels).length) return false
  if (item.mergeRequest && mrFilter !== 'all' && item.mergeRequest.draft !== (mrFilter === 'draft'))
    return false
  const words = searchable(query.trim()).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = searchable([
    item.title, item.reference, item.project, item.author?.name, item.reason, item.url,
    ...(item.followedLabels ?? []),
    ...(item.mergeRequest?.reviewers.map(reviewer => reviewer.name) ?? []),
  ].join(' '))
  return words.every(word => text.includes(word))
}
