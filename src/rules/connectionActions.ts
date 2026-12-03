import type { ActionItem, SourcedActionItem } from '../domain/actions'

export function combineConnectionActions(sources: ReadonlyMap<string, ActionItem[]>): SourcedActionItem[] {
  return [...sources].flatMap(([sourceBase, items]) => items.map(item => ({
    ...item, sourceBase, id: sourceBase + ':' + item.id,
  }))).sort((a, b) => weight[b.severity] - weight[a.severity])
}

const weight = { critical: 2, attention: 1, neutral: 0 }
