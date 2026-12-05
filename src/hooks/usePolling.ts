import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ActionItem, SourcedActionItem, WorkSnapshot } from '../domain/actions'
import { notificationAction, notificationBanner, notificationEnabled, notificationStream, updateNoticeHistory,
  type ActivityNotice, type NotificationEntry } from '../domain/notifications'
import { combineConnectionActions } from '../rules/connectionActions'
import { evaluate } from '../rules/evaluate'
import { GitLabClient } from '../services/gitlab/client'
import { GitHubClient } from '../services/githubClient'
import { demoFollowedLabels, mockSnapshot } from '../services/gitlab/mock'
import { ActivityMonitor } from '../services/activityMonitor'
import { emptyConnection, pollingDelay, type Connection, type Settings } from '../storage/settings'

export const mock = import.meta.env.VITE_USE_MOCK_GITLAB === 'true'
const pauseKey = 'fiscalzinho.pauseUntil'
const historyKey = 'fiscalzinho.notifications'
function loadHistory(): NotificationEntry[] {
  try {
    const history = JSON.parse(localStorage.getItem(historyKey) ?? 'null') as
      (NotificationEntry[] | { entries: { text: string; at: number }[]; unread: number }) | null
    if (Array.isArray(history)) return history
    if (Array.isArray(history?.entries)) return history.entries.map(({ text, at }, index) => ({
      kind: 'update', tone: 'neutral', title: 'Atualização do GitLab', detail: text,
      at, id: 'legacy:' + at + ':' + index, read: index >= history.unread,
    }))
  } catch {
    // The app can continue with an empty history.
  }
  return []
}
const issueKey = (item: ActionItem) => item.issue ? item.issue.projectId + ':' + item.issue.iid : ''

export const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function sendActivity(changes: ActivityNotice[], postMerge: ActivityNotice[]) {
  if (!isTauri()) return
  for (const notice of [...postMerge, ...changes]) {
    if (!notice.url) continue
    const context = [notice.project, notice.reference].filter(Boolean).join(' · ')
    void invoke('notify_activity', {
      title: notice.title, body: notice.detail, context,
      url: notice.url, button: notificationAction(notice.kind, notice.url),
      stream: notificationStream(notice), silent: !notificationBanner(notice),
    }).catch(console.error)
  }
}

export function usePolling(settings: Settings | null) {
  const [pauseUntil, setPauseUntil] = useState(() => Number(localStorage.getItem(pauseKey)) || 0)
  const [items, setItems] = useState<SourcedActionItem[]>([])
  const cached = useRef(new Map<string, ActionItem[]>())
  const closedIssues = useRef(new Map<string, Set<string>>())
  const [activity] = useState(() => new ActivityMonitor(localStorage))
  const [history, setHistory] = useState(loadHistory)
  const [last, setLast] = useState<Date | null>(null)
  const [error, setError] = useState('')
  const [errorDismissed, setErrorDismissed] = useState(false)
  const [busy, setBusy] = useState(false)
  const refresh = useRef<() => void>(() => {})
  const paused = pauseUntil > Date.now()

  useEffect(() => {
    try {
      localStorage.setItem(historyKey, JSON.stringify(history))
    } catch {
      // Keep the history visible for the current session.
    }
  }, [history])

  const setPause = useCallback((until: number) => {
    localStorage.setItem(pauseKey, String(until))
    setPauseUntil(until)
  }, [])

  function dismissClosedIssue(item: SourcedActionItem) {
    const base = item.sourceBase
    const key = issueKey(item)
    const closed = closedIssues.current.get(base) ?? new Set<string>()
    closed.add(key)
    closedIssues.current.set(base, closed)
    cached.current.set(base, (cached.current.get(base) ?? []).filter(current => issueKey(current) !== key))
    setItems(previous => previous.filter(current => current.sourceBase !== base || issueKey(current) !== key))
  }

  useEffect(() => {
    if (!paused) return
    const timer = window.setTimeout(() => setPause(0), pauseUntil - Date.now())
    return () => window.clearTimeout(timer)
  }, [paused, pauseUntil, setPause])

  useEffect(() => {
    cached.current = new Map()
    setItems([])
    setLast(null)
    setError('')
  }, [settings])

  useEffect(() => {
    setBusy(false)
    const connections: Connection[] = settings?.connections ?? (mock ? [{ ...emptyConnection, followedLabels: demoFollowedLabels }] : [])
    const native = isTauri()
    if (paused || !connections.length) {
      if (native) void invoke('set_poll_interval', { seconds: null }).catch(console.error)
      return
    }
    let active = true
    let fetching = false
    let queued = false
    const clients = connections.map(connection => connection.provider === 'github'
      ? new GitHubClient(connection.repositories ?? [], undefined, undefined, connection.followedLabels) : new GitLabClient(connection))

    async function update() {
      if (!active) return
      if (fetching) {
        queued = true
        return
      }
      fetching = true
      setBusy(true)
      setError('')
      try {
        const results = await Promise.allSettled(clients.map(async (client, index): Promise<{ snapshot: WorkSnapshot; actions: ActionItem[] }> => {
          const snapshot = mock ? mockSnapshot(connections[index].followedLabels) : await client.snapshot()
          return { snapshot, actions: evaluate(snapshot, new Date(), true) }
        }))
        if (active) {
          const failures: string[] = []
          const notices: ActivityNotice[] = []
          let updated = false
          results.forEach((result, index) => {
            const connection = connections[index]
            const { base } = connection
            if (result.status === 'fulfilled') {
              const { snapshot, actions } = result.value
              const sectionFailures = snapshot.failures
              const previous = cached.current.get(base) ?? []
              const staleItems = previous.filter(item =>
                item.section === 'issues' ? sectionFailures?.issues : sectionFailures?.mergeRequests)
              if (sectionFailures?.mergeRequests) {
                const stale = staleItems.some(item => item.section !== 'issues') ? ' Exibindo a última consulta.' : ''
                failures.push(base + ' — MRs: ' + sectionFailures.mergeRequests + stale)
              }
              if (sectionFailures?.issues) {
                const stale = staleItems.some(item => item.section === 'issues') ? ' Exibindo a última consulta.' : ''
                failures.push(base + ' — Issues: ' + sectionFailures.issues + stale)
              }
              if (!mock) notices.push(...activity.observe(connection, snapshot, actions))
              const closed = closedIssues.current.get(base)
              if (closed && !sectionFailures?.issues) {
                const openIds = new Set(actions.map(issueKey))
                for (const id of closed) if (!openIds.has(id)) closed.delete(id)
                if (!closed.size) closedIssues.current.delete(base)
              }
              cached.current.set(base, [...actions, ...staleItems].filter(item => !closed?.has(issueKey(item))))
              updated ||= !sectionFailures?.mergeRequests || !sectionFailures?.issues
            } else {
              const stale = cached.current.has(base) ? ' Exibindo os dados da última consulta.' : ''
              failures.push(base + ' — ' + message(result.reason) + stale)
            }
          })
          setItems(combineConnectionActions(cached.current))
          setError(failures.join('\n'))
          setErrorDismissed(false)
          if (updated) setLast(new Date())
          if (!mock) {
            const pipelines = await Promise.all(clients.map((client, index) => client instanceof GitLabClient
              ? activity.checkMerges(connections[index].base, client) : []))
            if (active) {
              const allowed = (notice: ActivityNotice) => notificationEnabled(settings?.notificationEvents, notice.event)
              const postMerge = pipelines.flat().filter(allowed)
              const changes = notices.filter(allowed)
              const all = [...postMerge, ...changes]
              if (all.length) {
                const at = Date.now()
                const entries = all.map(notice => ({ ...notice, at, id: crypto.randomUUID(), read: false }))
                setHistory(previous => updateNoticeHistory(previous, entries))
                sendActivity(changes, postMerge)
              }
            }
          }
        }
      } finally {
        fetching = false
        if (active) setBusy(false)
        if (active && queued) {
          queued = false
          void update()
        }
      }
    }
    refresh.current = update
    void update()
    const tick = () => { if (!fetching) void update() }
    const delay = pollingDelay(settings)
    let timer: number | undefined
    const listener = native ? listen('poll-tick', tick) : undefined
    if (listener) {
      void listener.then(() => {
        if (active) return invoke('set_poll_interval', { seconds: delay / 1000 })
      }).catch(error => {
        console.error(error)
        if (active) timer = window.setInterval(tick, delay)
      })
    } else timer = window.setInterval(tick, delay)
    return () => {
      active = false
      refresh.current = () => {}
      window.clearInterval(timer)
      if (listener) void listener.then(unlisten => unlisten()).catch(console.error)
    }
  }, [activity, settings, paused])

  return {
    items, last, error, errorDismissed, dismissError: () => setErrorDismissed(true),
    busy, paused, setPause, refresh, dismissClosedIssue,
    trackMerged: (item: SourcedActionItem) => { if (!mock) activity.recordMerge(item) },
    history,
    markNoticeRead: (id: string) => setHistory(previous => previous.map(entry => entry.id === id ? { ...entry, read: true } : entry)),
    markNoticesRead: () => setHistory(previous => previous.map(entry => ({ ...entry, read: true }))),
  }
}
