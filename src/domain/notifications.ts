export const notificationGroups = [
  { title: 'Merge requests e pull requests', events: [
    { id: 'mr_added', label: 'Novo MR ou PR na lista' },
    { id: 'mr_updated', label: 'Atualizações e saídas da lista' },
    { id: 'mr_ready', label: 'Draft → Ready' },
    { id: 'mr_draft', label: 'Ready → Draft' },
    { id: 'mr_merged', label: 'MR mesclado' },
  ] },
  { title: 'Issues', events: [
    { id: 'issue_changed', label: 'Issues novas, atualizadas ou removidas da lista' },
  ] },
  { title: 'Pipelines e checks', events: [
    { id: 'mr_pipeline', label: 'Pipeline do MR ou checks do PR' },
    { id: 'target_pipeline', label: 'Pipeline após o merge' },
  ] },
] as const

export type NotificationEvent = typeof notificationGroups[number]['events'][number]['id']
export type NotificationPreferences = Partial<Record<NotificationEvent, boolean>>

export function notificationEnabled(preferences: NotificationPreferences | undefined, event: NotificationEvent) {
  return preferences?.[event] !== false
}

export interface ActivityNotice {
  event: NotificationEvent
  kind: 'mr' | 'issue' | 'pipeline' | 'update'
  tone: 'neutral' | 'success' | 'warning' | 'critical'
  title: string
  detail: string
  project?: string
  reference?: string
  url?: string
  pipeline?: PipelineReference
  banner?: boolean
}

export interface NotificationEntry extends Omit<ActivityNotice, 'event'> {
  event?: NotificationEvent
  id: string
  at: number
  read: boolean
}

export function notificationAction(kind: ActivityNotice['kind'], url?: string) {
  const github = url?.startsWith('https://github.com/')
  if (kind === 'mr') return github ? 'Abrir PR' : 'Abrir MR'
  if (kind === 'issue') return 'Abrir issue'
  if (kind === 'pipeline') return github ? 'Abrir checks' : url?.includes('/merge_requests/') ? 'Abrir MR' : 'Abrir pipeline'
  return 'Abrir no GitLab'
}
import type { PipelineReference } from './pipeline'


export function notificationStream(notice: Pick<ActivityNotice, 'pipeline'>) {
  const target = notice.pipeline
  return target ? JSON.stringify([target.base, target.projectId, target.id]) : undefined
}

export function notificationBanner(notice: Pick<ActivityNotice, 'tone' | 'banner'>) {
  return notice.tone === 'critical' || notice.banner === true
}

export function updateNoticeHistory(previous: NotificationEntry[], incoming: NotificationEntry[]) {
  const streams = new Set<string>()
  return [...incoming, ...previous].filter(entry => {
    const key = notificationStream(entry)
    if (!key) return true
    if (streams.has(key)) return false
    streams.add(key)
    return true
  }).slice(0, 30)
}
