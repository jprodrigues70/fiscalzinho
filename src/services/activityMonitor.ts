import type { ActionItem, ProjectItemRef, SourcedActionItem, WorkSnapshot } from '../domain/actions'
import type { Connection } from '../storage/settings'
import type { ActivityNotice } from '../domain/notifications'

interface Entry extends ProjectItemRef {
  kind: 'mr' | 'issue'
  title: string
  project: string
  signature: string
  pipelineStatus?: string | null
  provider?: 'github'
  checkSignature?: string
  pipelineUrl?: string
  pipelineId?: number
  pipelineProjectId?: number
  draft?: boolean
  attention?: boolean
  url?: string
}

interface WatchedMerge extends ProjectItemRef {
  title: string
  project: string
  url?: string
  base: string
  since: number
  confirmed: boolean
  announced?: boolean
  target?: ProjectItemRef & { branch: string; sha: string }
  pipeline?: { id: number; status: string }
  done?: boolean
}

interface MonitorData {
  snapshots: Record<string, Entry[]>
  merges: Record<string, WatchedMerge>
}

interface PostMergeClient {
  getMergeOutcome(ref: ProjectItemRef): Promise<{
    merged: boolean
    projectId: number
    branch?: string
    sha?: string
    url?: string
  }>
  getTargetPipeline(projectId: number, branch: string, sha: string): Promise<{ id: number; status: string; url?: string } | null>
}

const storageKey = 'fiscalzinho.activity.v1'
const retention = 7 * 24 * 60 * 60_000
const keyOf = ({ projectId, iid }: ProjectItemRef) => projectId + ':' + iid
const itemKey = (entry: Entry) => entry.kind + ':' + keyOf(entry)
const mergeKey = (base: string, ref: ProjectItemRef) => base + ':' + keyOf(ref)

const pipelineLabels: Partial<Record<string, string>> = {
  created: 'criado', pending: 'na fila', running: 'em execução', success: 'concluído com sucesso',
  failed: 'falhou', canceled: 'cancelado', skipped: 'ignorado', manual: 'aguardando ação manual',
  scheduled: 'agendado', waiting_for_resource: 'aguardando recurso', preparing: 'preparando execução',
}

function itemNotice(entry: Pick<Entry, 'kind' | 'iid' | 'project' | 'title' | 'url' | 'provider'>,
  event: ActivityNotice['event'], title: string, tone: ActivityNotice['tone'] = 'neutral'): ActivityNotice {
  return {
    event, kind: entry.kind, title, tone, detail: entry.title, project: entry.project, url: entry.url,
    reference: (entry.kind === 'mr' ? entry.provider === 'github' ? 'PR #' : 'MR !' : 'Issue #') + entry.iid,
  }
}

function pipelineNotice(entry: Pick<Entry, 'iid' | 'project' | 'title' | 'url' | 'provider'>, status: string,
  event: 'mr_pipeline' | 'target_pipeline'): ActivityNotice {
  return {
    ...itemNotice({ kind: 'mr', ...entry }, event, entry.provider === 'github'
      ? 'Checks do PR · ' + (status === 'none' ? 'Sem resultados' : pipelineLabels[status] ?? status)
      : 'Pipeline ' + (pipelineLabels[status] ?? status)),
    kind: 'pipeline',
    tone: status === 'failed' ? 'critical' : status === 'success' ? 'success'
      : status === 'canceled' || status === 'manual' ? 'warning' : 'neutral',
  }
}

function previousDraft(entry: Entry) {
  if (typeof entry.draft === 'boolean') return entry.draft
  try {
    const legacy = JSON.parse(entry.signature) as unknown[]
    return typeof legacy[2] === 'boolean' ? legacy[2] : undefined
  } catch {
    return undefined
  }
}

function read(storage: Storage): MonitorData {
  try {
    const saved = JSON.parse(storage.getItem(storageKey) ?? 'null') as MonitorData | null
    if (saved?.snapshots && saved.merges) return saved
  } catch {
    // Rebuild the baseline if the previous data is unavailable.
  }
  return { snapshots: {}, merges: {} }
}

function summarize(snapshot: WorkSnapshot, actions: ActionItem[]): Entry[] {
  const reasons = new Map<string, string[]>()
  for (const action of actions) {
    const ref = action.mergeRequest ?? action.issue
    if (!ref) continue
    const key = (action.mergeRequest ? 'mr:' : 'issue:') + keyOf(ref)
    const types = reasons.get(key) ?? []
    types.push(action.type)
    reasons.set(key, types)
  }

  return [
    ...snapshot.mergeRequests.map(mr => ({
      kind: 'mr' as const, projectId: mr.projectId, iid: mr.iid, project: mr.project, title: mr.title,
      pipelineStatus: mr.pipelineStatus, pipelineUrl: mr.pipelineUrl, pipelineId: mr.pipelineId,
      provider: mr.provider, checkSignature: mr.checkSignature,
      pipelineProjectId: mr.pipelineProjectId, draft: mr.draft, attention: mr.needsReview, url: mr.url,
      signature: JSON.stringify([mr.title, mr.updatedAt, mr.draft, mr.isMine, mr.needsReview, mr.changes,
        mr.reviewers?.map(reviewer => reviewer.id).sort((a, b) => a - b), reasons.get('mr:' + keyOf(mr))]),
    })),
    ...snapshot.issues.map(issue => ({
      kind: 'issue' as const, projectId: issue.projectId, iid: issue.iid, project: issue.project, title: issue.title,
      attention: reasons.get('issue:' + keyOf(issue))?.includes('issue_overdue'),
      url: issue.url, signature: JSON.stringify([issue.title, issue.updatedAt, issue.dueDate, reasons.get('issue:' + keyOf(issue))]),
    })),
  ]
}

export class ActivityMonitor {
  private data: MonitorData
  private storage: Storage

  constructor(storage: Storage) {
    this.storage = storage
    this.data = read(storage)
  }

  private save() {
    try {
      this.storage.setItem(storageKey, JSON.stringify(this.data))
    } catch {
      // Monitoring still works in this session if local persistence is unavailable.
    }
  }

  recordMerge(item: SourcedActionItem) {
    if (!item.mergeRequest) return
    this.watch(item.sourceBase, item.mergeRequest, item.title, item.project, true, item.url)
    this.save()
  }

  private watch(base: string, ref: ProjectItemRef, title: string, project: string, confirmed: boolean, url?: string) {
    const key = mergeKey(base, ref)
    const existing = this.data.merges[key]
    if (existing) {
      existing.confirmed ||= confirmed
      existing.url ??= url
      return
    }
    this.data.merges[key] = {
      base, projectId: ref.projectId, iid: ref.iid, title, project, since: Date.now(), confirmed, url,
    }
  }

  observe(connection: Connection, snapshot: WorkSnapshot, actions: ActionItem[]): ActivityNotice[] {
    const key = JSON.stringify([connection.base, snapshot.username,
      [...connection.projectIds].sort((a, b) => a - b), [...connection.groupIds].sort((a, b) => a - b),
      ...(connection.provider === 'github' ? [[...(connection.repositories ?? [])].sort()] : [])])
    const current = summarize(snapshot, actions)
    const available = (entry: Entry) => !(entry.kind === 'mr' ? snapshot.failures?.mergeRequests : snapshot.failures?.issues)
    const previous = this.data.snapshots[key]
    this.data.snapshots[key] = [...current, ...(previous ?? []).filter(entry => !available(entry))]
    const notices: ActivityNotice[] = []
    if (previous) {
      const old = new Map(previous.filter(available).map(entry => [itemKey(entry), entry]))
      for (const entry of current) {
        const before = old.get(itemKey(entry))
        old.delete(itemKey(entry))
        if (!before) {
          notices.push({
            ...(entry.kind === 'mr' ? itemNotice(entry, 'mr_added', entry.provider === 'github' ? 'Novo PR na lista' : 'Novo MR na lista')
              : itemNotice(entry, 'issue_changed', 'Nova issue na lista')),
            banner: entry.attention,
          })
        } else {
          const draft = previousDraft(before)
          const stateChanged = entry.kind === 'mr' && draft !== undefined && entry.draft !== undefined && draft !== entry.draft
          const pipelineChanged = entry.provider === 'github'
            ? (entry.pipelineStatus || before.pipelineStatus) && before.checkSignature !== entry.checkSignature
            : entry.pipelineStatus && (before.pipelineStatus !== entry.pipelineStatus || before.pipelineId !== entry.pipelineId)
          if (stateChanged) notices.push({
            ...itemNotice(entry, entry.draft ? 'mr_draft' : 'mr_ready', entry.draft ? 'Ready → Draft' : 'Draft → Ready',
              entry.draft ? 'warning' : 'success'),
            banner: !entry.draft && entry.attention,
          })
          if (pipelineChanged) notices.push({
            ...pipelineNotice(entry, entry.pipelineStatus ?? 'none', 'mr_pipeline'), url: entry.pipelineUrl ?? entry.url,
            pipeline: entry.pipelineId && entry.url ? {
              base: connection.base, projectId: entry.pipelineProjectId ?? entry.projectId,
              id: entry.pipelineId, mrIid: entry.iid, mrUrl: entry.url,
            } : undefined,
          })
          if (!stateChanged && !pipelineChanged && before.signature !== entry.signature)
            notices.push({
              ...(entry.kind === 'issue' ? itemNotice(entry, 'issue_changed', 'Issue atualizada')
                : itemNotice(entry, 'mr_updated', entry.provider === 'github' ? 'PR atualizado' : 'MR atualizado')),
              banner: entry.attention && !before.attention,
            })
        }
      }
      for (const entry of old.values()) {
        if (entry.kind === 'mr' && entry.provider === 'github')
          notices.push(itemNotice(entry, 'mr_updated', 'Saiu da lista de PRs abertos'))
        else if (entry.kind === 'mr') this.watch(connection.base, entry, entry.title, entry.project, false, entry.url)
        else notices.push(itemNotice(entry, 'issue_changed', 'Saiu da lista de issues abertas'))
      }
    }
    this.save()
    return notices
  }

  async checkMerges(base: string, client: PostMergeClient): Promise<ActivityNotice[]> {
    const now = Date.now()
    const pending: WatchedMerge[] = []
    for (const [key, merge] of Object.entries(this.data.merges)) {
      if (now - merge.since >= retention) delete this.data.merges[key]
      else if (merge.base === base && !merge.done) pending.push(merge)
    }
    const notices: ActivityNotice[] = []
    for (let i = 0; i < pending.length; i += 4) {
      const batch = await Promise.all(pending.slice(i, i + 4).map(merge => this.checkMerge(merge, client)))
      notices.push(...batch.flat())
    }
    this.save()
    return notices
  }

  private async checkMerge(merge: WatchedMerge, client: PostMergeClient): Promise<ActivityNotice[]> {
    const notices: ActivityNotice[] = []
    try {
      if (!merge.pipeline) {
        const outcome = await client.getMergeOutcome(merge)
        merge.url ??= outcome.url
        if (!outcome.merged) {
          if (merge.confirmed) return notices
          delete this.data.merges[mergeKey(merge.base, merge)]
          return [itemNotice({ kind: 'mr', ...merge }, 'mr_updated', 'Saiu da lista de MRs abertos')]
        }
        merge.confirmed = true
        if (!merge.announced) {
          merge.announced = true
          notices.push(itemNotice({ kind: 'mr', ...merge }, 'mr_merged',
            'MR mesclado' + (outcome.branch ? ' em ' + outcome.branch : ''), 'success'))
        }
        if (!outcome.branch || !outcome.sha) return notices
        merge.target = { projectId: outcome.projectId, iid: merge.iid, branch: outcome.branch, sha: outcome.sha }
      }
      const target = merge.target
      if (!target) return notices
      const pipeline = await client.getTargetPipeline(target.projectId, target.branch, target.sha)
      if (pipeline && (merge.pipeline?.id !== pipeline.id || merge.pipeline.status !== pipeline.status)) {
        notices.push({
          ...pipelineNotice(merge, pipeline.status, 'target_pipeline'),
          detail: target.branch + ' · ' + merge.title,
          reference: 'Pipeline #' + pipeline.id + ' · MR !' + merge.iid,
          url: pipeline.url ?? merge.url,
          pipeline: merge.url ? {
            base: merge.base, projectId: target.projectId, id: pipeline.id, mrIid: merge.iid, mrUrl: merge.url,
          } : undefined,
        })
        merge.pipeline = pipeline
        merge.done = pipeline.status === 'success'
      }
    } catch {
      // Keep the last known status and retry on the next poll.
    }
    return notices
  }
}
