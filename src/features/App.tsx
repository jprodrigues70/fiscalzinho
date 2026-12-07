import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { SettingsForm } from '../components/SettingsForm'
import { LabelFilter } from '../components/LabelFilter'
import { AuthorAvatar } from '../components/AuthorAvatar'
import { ErrorNotice } from '../components/ErrorNotice'
import { NotificationCenter } from '../components/NotificationCenter'
import { MergeButton, type LoadMergeReadiness } from '../components/MergeButton'
import { PipelinePanel, PipelineTrack } from '../components/PipelinePanel'
import { InlinePipeline, type LoadPipeline } from '../components/InlinePipeline'
import { RelatedIssueDeadline, type LoadRelatedIssueDeadline } from '../components/RelatedIssueDeadline'
import { RelatedMergeRequestCount, type LoadRelatedMergeRequestCount } from '../components/RelatedMergeRequestCount'
import type { ActionItem, ActionSection, ProjectItemRef, Reviewer, SourcedActionItem } from '../domain/actions'
import type { Pipeline, PipelineJob, PipelineReference } from '../domain/pipeline'
import { message, mock, usePolling } from '../hooks/usePolling'
import { PROJECT_URL, useAppUpdate } from '../hooks/useAppUpdate'
import { codexIssueLink, codexJobLink, codexReviewLink } from '../services/codexReview'
import { conflictCommentBody, GitLabClient } from '../services/gitlab/client'
import { demoFollowedLabels, demoIssueByMergeRequest, mockPipeline, mockSnapshot } from '../services/gitlab/mock'
import { defaultConflictComment, emptyConnection, githubBase, loadSettings, saveSettings } from '../storage/settings'
import { matchesItem, type MrFilter } from './itemFilters'
import { resizeWindow, type WindowLayout } from './windowLayout'
import type { AppearancePreview } from '../components/AppearanceSettings'
import { applyAppearance, loadAppearance, saveAppearance, type Appearance, type Scheme } from '../domain/appearance'
import { FiscalzinhoAvatar } from '../components/FiscalzinhoAvatar'

type View = 'widget' | 'panel' | 'settings' | 'pipeline' | 'notifications'
const desktop = isTauri()
const hour = 3_600_000
const tabs = [
  { id: 'my_merge_requests', label: 'Meus MRs' },
  { id: 'other_merge_requests', label: 'MRs de outros' },
  { id: 'issues', label: 'Issues' },
] as const

const connectionLabel = (base: string) => base.replace(/^https?:\/\//, '')
const conflictActionKey = (base: string, mr: ProjectItemRef) => `conflict:${base}:${mr.projectId}:${mr.iid}`

export function App() {
  const [appearance, setAppearance] = useState(loadAppearance)
  const [appearancePreview, setAppearancePreview] = useState<AppearancePreview | null>(null)
  const [systemScheme, setSystemScheme] = useState<Scheme>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  const [settings, setSettings] = useState(loadSettings)
  const [view, setView] = useState<View>(() => settings?.connections.length || mock ? 'widget' : 'settings')
  const [shellError, setShellError] = useState('')
  const [section, setSection] = useState<ActionSection>('other_merge_requests')
  const [mrFilter, setMrFilter] = useState<MrFilter>('ready')
  const [query, setQuery] = useState('')
  const [selectedLabels, setSelectedLabels] = useState<string[]>([])
  const [feedback, setFeedback] = useState('')
  const [mergeCandidate, setMergeCandidate] = useState<{ item: SourcedActionItem; sha: string } | null>(null)
  const [conflictCandidate, setConflictCandidate] = useState<SourcedActionItem | null>(null)
  const conflictComment = settings?.conflictComment?.trim() || defaultConflictComment
  const [mergeRefresh, setMergeRefresh] = useState(0)
  const [mergedItems, setMergedItems] = useState<ReadonlySet<string>>(new Set())
  const [pendingActions, setPendingActions] = useState<ReadonlySet<string>>(new Set())
  const inFlight = useRef(new Set<string>())
  const [source, setSource] = useState('')
  const [pipelineTarget, setPipelineTarget] = useState<{
    base: string
    mr: ProjectItemRef
    mrUrl: string
    pipelineId?: number
    pipeline?: Pipeline
    job?: number
    back: 'panel' | 'notifications'
  } | null>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const counterButton = useRef<HTMLButtonElement>(null)
  const restoreWidgetFocus = useRef(false)
  const windowLayout = useRef<WindowLayout>({ widgetPosition: null, expandedSize: null, applied: null })
  const windowResizeQueue = useRef(Promise.resolve())
  const { items, last, error, errorDismissed, dismissError, busy, paused, setPause, refresh, dismissClosedIssue,
    trackMerged, history, markNoticeRead, markNoticesRead } = usePolling(settings)
  const unreadNotices = history.filter(notice => !notice.read).length
  const appUpdate = useAppUpdate(desktop && !import.meta.env.DEV)
  const loadPipeline = useMemo<LoadPipeline>(() => {
    const requests = new Map<string, Promise<Pipeline | null>>()
    const clients = new Map(settings?.connections.map(connection => [connection.base, new GitLabClient(connection)]))
    return (base, target) => {
      const key = base + ':' + target.projectId + ':' + target.iid
      const existing = requests.get(key)
      if (existing) return existing
      const request = mock ? Promise.resolve(mockPipeline(target.iid))
        : clients.get(base)?.getPipeline(target) ?? Promise.resolve(null)
      requests.set(key, request)
      return request
    }
  }, [last, settings])
  const relatedItemLanes = useMemo(() => [Promise.resolve(), Promise.resolve()], [])
  const loadRelatedIssueDeadline = useMemo<LoadRelatedIssueDeadline>(() => {
    const clients = new Map(settings?.connections.map(connection => [connection.base, new GitLabClient(connection)]))
    const requests = new Map<string, ReturnType<LoadRelatedIssueDeadline>>()
    let nextLane = 0
    return (base, target) => {
      const key = JSON.stringify([base, target.projectId, target.iid])
      const existing = requests.get(key)
      if (existing) return existing
      const lane = nextLane
      nextLane = (nextLane + 1) % relatedItemLanes.length
      const request = relatedItemLanes[lane].then(async () => {
        if (!mock) return await clients.get(base)?.getRelatedIssueDeadline(target) ?? null
        const issueId = demoIssueByMergeRequest.get(target.iid)
        const issue = issueId === undefined ? undefined : mockSnapshot().issues.find(issue => issue.iid === issueId)
        return issue?.dueDate ? { iid: issue.iid, url: issue.url, dueDate: issue.dueDate } : null
      }).catch(() => null)
      relatedItemLanes[lane] = request.then(() => {})
      requests.set(key, request)
      return request
    }
  }, [relatedItemLanes, last, settings])
  const loadRelatedMergeRequestCount = useMemo<LoadRelatedMergeRequestCount>(() => {
    const clients = new Map(settings?.connections.map(connection => [connection.base, new GitLabClient(connection)]))
    const requests = new Map<string, Promise<number>>()
    let nextLane = 0
    return (base, target) => {
      const key = JSON.stringify([base, target.projectId, target.iid])
      const existing = requests.get(key)
      if (existing) return existing
      const lane = nextLane
      nextLane = (nextLane + 1) % relatedItemLanes.length
      const request = relatedItemLanes[lane].then(async () => {
        if (mock) return [...demoIssueByMergeRequest.values()].filter(iid => iid === target.iid).length
        return await clients.get(base)?.countRelatedMergeRequests(target) ?? 0
      }).catch(() => 0)
      relatedItemLanes[lane] = request.then(() => {})
      requests.set(key, request)
      return request
    }
  }, [relatedItemLanes, last, settings])
  const loadMergeReadiness = useMemo<LoadMergeReadiness>(() => {
    const requests = new Map<string, Promise<string | null>>()
    const clients = new Map(settings?.connections.map(connection => [connection.base, new GitLabClient(connection)]))
    return (base, target) => {
      const key = base + ':' + target.projectId + ':' + target.iid
      const existing = requests.get(key)
      if (existing) return existing
      const request = mock ? Promise.resolve('a'.repeat(40))
        : clients.get(base)?.getMergeReadiness(target) ?? Promise.resolve(null)
      requests.set(key, request)
      return request
    }
  }, [last, mergeRefresh, settings])
  const connections = settings?.connections ?? []
  const currentSource = connections.some(connection => connection.base === source) ? source : ''
  const scopedItems = items.filter(item => !mergedItems.has(item.id) && (!currentSource || item.sourceBase === currentSource))
  const selected = section
  const labelConnections = !settings && mock
    ? [{ ...emptyConnection, name: 'Demonstração', followedLabels: demoFollowedLabels }] : connections
  const labelsInScope = labelConnections.filter(connection => !currentSource || connection.base === currentSource)
    .flatMap(connection => connection.followedLabels ?? [])
  const labelOptions = [...new Map(labelsInScope.map(label => [label.toLowerCase(), label])).values()]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const activeLabels = labelOptions.filter(label => selectedLabels.includes(label.toLowerCase()))
  const filteredItems = scopedItems.filter(item => matchesItem(item, mrFilter, query, activeLabels))
  async function updateFollowedLabels(base: string, followedLabels: string[]) {
    const next = { ...settings, connections: labelConnections.map(connection => connection.base === base
      ? { ...connection, followedLabels } : connection) }
    await saveSettings(next, [])
    setSettings(next)
  }

  const visibleItems = filteredItems.filter(item => item.section === selected)
  const actionableCount = items.filter(item => item.severity !== 'neutral').length
  const status = paused ? 'Pausado' : !mock && !connections.length ? 'Sem conexão'
    : items.some(x => x.severity === 'critical')
    ? 'Crítico' : error ? 'Com erro' : actionableCount ? 'Atenção' : last ? 'Tranquilo' : 'Verificando'
  const tone = status === 'Crítico' || error && !paused ? 'critical'
    : paused ? 'muted' : status === 'Atenção' ? 'attention' : 'neutral'
  const count = paused || (!last && (busy || error)) ? '–' : actionableCount
  const updatedAt = last?.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemScheme(media.matches ? 'dark' : 'light')
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [])

  useLayoutEffect(() => {
    const preview = view === 'settings' ? appearancePreview : null
    const theme = preview?.theme ?? appearance
    const scheme = preview?.scheme ?? (theme.mode === 'system' ? systemScheme : theme.mode)
    applyAppearance(document.documentElement, theme, scheme)
  }, [appearance, appearancePreview, systemScheme, view])

  function updateAppearance(value: Appearance) {
    saveAppearance(value)
    setAppearance(value)
  }

  useEffect(() => {
    if (view !== 'panel') setMergeCandidate(null)
    if (desktop) {
      windowResizeQueue.current = windowResizeQueue.current
        .then(async () => {
          await resizeWindow(view, windowLayout.current)
          if (navigator.userAgent.includes('Windows')) await invoke('sync_webview_scale')
        })
        .catch(error => setShellError(message(error)))
    }
    if (view === 'panel') tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    if (view === 'widget' && restoreWidgetFocus.current) {
      restoreWidgetFocus.current = false
      counterButton.current?.focus({ preventScroll: true })
    }
  }, [view])

  useEffect(() => {
    if (desktop) void invoke('set_tray_count', { count: typeof count === 'number' ? count : null }).catch(console.error)
  }, [count])

  useEffect(() => {
    if (!desktop) return
    const subscription = listen<string>('tray-action', event => {
      if (event.payload === 'settings') setView('settings')
      if (event.payload === 'notifications') setView('notifications')
      if (event.payload === 'open-panel' || event.payload === 'shortcut-toggle') {
        setView(current => {
          if (current === 'settings') return current
          if (event.payload === 'shortcut-toggle' && current !== 'widget') return 'widget'
          return settings?.connections.length || mock ? 'panel' : 'settings'
        })
      }
      if (event.payload === 'refresh') refresh.current()
      if (event.payload === 'pause') setPause(Date.now() + hour)
    })
    return () => { void subscription.then(unlisten => unlisten()).catch(console.error) }
  }, [refresh, setPause, settings])

  async function copyBranch(branch: string) {
    try {
      await navigator.clipboard.writeText(branch)
      setShellError('')
      setFeedback('Branch copiado.')
    } catch {
      setFeedback('')
      setShellError('Não foi possível copiar o branch.')
    }
  }

  async function open(url: string) {
    setShellError('')
    try {
      if (!['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('Link inválido.')
      if (desktop) await openUrl(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
    } catch (error) { setShellError(message(error)) }
  }

  async function openInCodex(item: ActionItem) {
    setShellError('')
    try {
      const link = item.section === 'issues'
        ? codexIssueLink(item.url)
        : codexReviewLink(item.url, settings?.reviewTemplate)
      if (desktop) await openUrl(link)
      else window.location.assign(link)
      if (item.section !== 'issues') setView('widget')
    } catch (error) {
      setShellError('Não foi possível abrir o Codex. ' + message(error))
    }
  }

  async function investigateJob(mrUrl: string, pipeline: Pipeline, job: PipelineJob) {
    setShellError('')
    try {
      const link = codexJobLink({
        mrUrl, pipelineId: pipeline.id, pipelineUrl: pipeline.url, branch: pipeline.branch, sha: pipeline.sha,
        jobId: job.id, jobName: job.name, jobStage: job.stage, jobUrl: job.url,
      })
      if (desktop) await openUrl(link)
      else window.location.assign(link)
    } catch (error) {
      setShellError('Não foi possível abrir o Codex. ' + message(error))
    }
  }

  function openPipelineFromNotice(target: PipelineReference) {
    setShellError('')
    if (target.base === githubBase) {
      const item = items.find(item => item.provider === 'github' && item.checks?.id === target.id
        && item.mergeRequest?.projectId === target.projectId)
      if (!item?.checks || !item.mergeRequest) {
        void open(target.mrUrl.replace(/\/$/, '') + '/checks')
        return
      }
      setPipelineTarget({ base: target.base, mr: item.mergeRequest, mrUrl: item.url, pipeline: item.checks, back: 'notifications' })
      setView('pipeline')
      return
    }
    setPipelineTarget({ base: target.base, mr: { projectId: target.projectId, iid: target.mrIid },
      mrUrl: target.mrUrl, pipelineId: target.id, back: 'notifications' })
    setView('pipeline')
  }

  async function mutateItem(
    item: SourcedActionItem, key: string,
    write: (client: GitLabClient) => Promise<void>, succeeded: () => void,
  ) {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    setPendingActions(new Set(inFlight.current))
    setFeedback('')
    setShellError('')
    try {
      if (!mock) {
        const connection = connections.find(candidate => candidate.base === item.sourceBase)
        if (!connection || connection.provider === 'github') throw new Error('A conexão GitLab deste item não está configurada.')
        await write(new GitLabClient(connection))
      }
      succeeded()
    } catch (error) {
      setShellError(message(error))
    } finally {
      inFlight.current.delete(key)
      setPendingActions(new Set(inFlight.current))
    }
  }

  const hasGitHub = connections.some(connection => connection.provider === 'github')
  const hasGitLab = connections.some(connection => connection.provider !== 'github')
  const githubOnly = hasGitHub && !hasGitLab

  function closeIssue(item: SourcedActionItem) {
    const target = item.issue
    if (!target) return
    void mutateItem(item, item.id, client => client.closeIssue(target), () => {
      dismissClosedIssue(item)
      setFeedback(item.reference + ' fechada.')
    })
  }

  function requestReview(item: SourcedActionItem, reviewer: Reviewer, key: string) {
    const mr = item.mergeRequest
    if (!mr) return
    void mutateItem(item, key, client => client.requestReview(item.url, mr.iid, reviewer.id), () => {
      setMergeRefresh(value => value + 1)
      setFeedback('Nova revisão solicitada a ' + reviewer.name + '.')
    })
  }

  function confirmConflictComment() {
    const item = conflictCandidate
    const mr = item?.mergeRequest
    const username = item?.author?.username
    if (!item || !mr || !username) return
    setConflictCandidate(null)
    void mutateItem(item, conflictActionKey(item.sourceBase, mr), client => client.commentOnConflict(mr, username, conflictComment), () => {
      setFeedback((mock ? 'Discussão simulada em ' : 'Discussão criada em ') + item.reference + ' com menção a @' + username + '.')
    })
  }

  function confirmMerge() {
    if (!mergeCandidate) return
    const { item, sha } = mergeCandidate
    const mr = item.mergeRequest
    if (!mr) return
    setMergeCandidate(null)
    void mutateItem(item, 'merge:' + item.id, async client => {
      try {
        await client.merge(mr, sha)
      } finally {
        setMergeRefresh(value => value + 1)
      }
    }, () => {
      trackMerged(item)
      setMergedItems(previous => new Set([...previous, item.id]))
      setFeedback('Merge concluído para ' + item.reference + '.')
      refresh.current()
    })
  }

  function hide() {
    if (desktop) void getCurrentWindow().hide().catch(error => setShellError(message(error)))
    else setView('widget')
  }

  if (view === 'widget') return <main className={'widget ' + tone}>
    <div className="grip" data-tauri-drag-region title="Arrastar janela"><span /></div>
    {appUpdate.version && <button type="button" className="widget-update" title="Nova versão disponível"
      aria-label={'Nova versão disponível: ' + appUpdate.version} onClick={() => {
        appUpdate.show()
        setView(connections.length || mock ? 'panel' : 'settings')
      }}>↑</button>}
    {unreadNotices > 0 && <button type="button" className="widget-unread" title="Abrir notificações"
      aria-label={'Abrir notificações (' + unreadNotices + ' não lidas)'} onClick={() => setView('notifications')} />}
    <button ref={counterButton} className="counter" onClick={() => setView(connections.length || mock ? 'panel' : 'settings')}
      aria-label={count + ' ações. ' + status + '. Abrir painel'}>
      <span className="counter-main">
        <FiscalzinhoAvatar className="widget-avatar" followCursor />
        <strong>{count}</strong>
      </span>
      <span className="counter-status"><i className="dot" />{status}</span>
    </button>
  </main>

  return <main className="panel" data-view={view} onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (view === 'pipeline') setView(pipelineTarget?.back ?? 'panel')
    else if (view === 'notifications') setView('panel')
    else if (view === 'panel') {
      restoreWidgetFocus.current = true
      setView('widget')
    }
  }}>
    {desktop && <span className="resize-grip" title="Redimensionar" aria-hidden="true" onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault()
      void getCurrentWindow().startResizeDragging('SouthEast').catch(error => setShellError(message(error)))
    }} />}
    <header className="window-bar" data-tauri-drag-region>
      <FiscalzinhoAvatar className="brand-mark" />
      <b data-tauri-drag-region>Fiscalzinho</b>
      {appUpdate.version && !appUpdate.visible && <button type="button" className="icon update-reopen"
        title="Nova versão disponível" aria-label="Mostrar atualização" onClick={appUpdate.show}>↑</button>}
      <button className="icon" title="Recolher" aria-label="Recolher" onClick={() => setView(settings || mock ? 'widget' : 'settings')}>−</button>
      <button className="icon close" title="Ocultar" aria-label="Ocultar" onClick={hide}>×</button>
    </header>
    {appUpdate.visible && <section className="app-update window-feedback" aria-label="Atualização do Fiscalzinho">
      <div className="app-update-copy">
        <strong>Nova versão disponível</strong>
        <span>Fiscalzinho {appUpdate.version}</span>
      </div>
      {appUpdate.progress ? <span className="app-update-status" role="status">{appUpdate.progress}</span>
        : <div className="app-update-actions">
          <button type="button" onClick={appUpdate.dismiss}>Mais tarde</button>
          <button type="button" className="primary" onClick={() => void appUpdate.install()}>{appUpdate.installLabel}</button>
        </div>}
      {appUpdate.error && <p role="alert">{appUpdate.error}</p>}
    </section>}
    {shellError && <ErrorNotice message={shellError} onDismiss={() => setShellError('')} className="window-feedback" />}
    {view === 'panel' && feedback && <div className="success-feedback window-feedback" role="status">
      <span>{feedback}</span><button className="icon" aria-label="Dispensar mensagem" onClick={() => setFeedback('')}>×</button>
    </div>}
    {view === 'panel' && mergeCandidate && <div role="group" aria-label="Confirmar merge" className="merge-confirmation window-feedback">
      <span>Fazer merge de {mergeCandidate.item.reference} · {mergeCandidate.item.project}?</span>
      <div><button type="button" onClick={() => setMergeCandidate(null)}>Cancelar</button>
        <button type="button" className="primary" onClick={confirmMerge}>Confirmar merge</button></div>
    </div>}
    {view === 'panel' && conflictCandidate?.author?.username && <div role="group" aria-label="Confirmar comentário no GitLab"
      className="merge-confirmation window-feedback">
      <span>Abrir discussão em {conflictCandidate.reference} · {conflictCandidate.project}?</span>
      <p className="conflict-comment-preview">{conflictCommentBody(conflictCandidate.author.username, conflictComment)}</p>
      <div><button type="button" onClick={() => setConflictCandidate(null)}>Cancelar</button>
        <button type="button" className="primary" onClick={confirmConflictComment}>Publicar discussão</button></div>
    </div>}
    {view === 'settings' ? <SettingsForm settings={settings} onCancel={settings || mock ? () => setView('panel') : undefined}
      appUpdate={appUpdate} onOpenLink={open}
      appearance={appearance} systemScheme={systemScheme} onAppearancePreview={setAppearancePreview} onAppearanceSave={updateAppearance}
      onSave={(value, stayInSettings) => { setSettings(value); if (!stayInSettings) setView('panel') }} />
      : view === 'notifications' ? <NotificationCenter entries={history} onBack={() => setView('panel')}
        onRead={markNoticeRead} onReadAll={markNoticesRead} onOpen={url => void open(url)}
        onPipeline={openPipelineFromNotice} />
      : view === 'pipeline' && pipelineTarget ? <PipelinePanel target={pipelineTarget.mr}
        pipelineId={pipelineTarget.pipelineId}
        settings={connections.find(connection => connection.base === pipelineTarget.base) ?? null}
        initialPipeline={pipelineTarget.pipeline} initialJob={pipelineTarget.job}
        onBack={() => { setShellError(''); setView(pipelineTarget.back) }} onOpen={url => void open(url)}
        onInvestigate={(pipeline, job) => void investigateJob(pipelineTarget.mrUrl, pipeline, job)} />
      : <>
        <div className={labelConnections.length ? "list-filters with-label-filter" : "list-filters"}>
          <input type="search" aria-label="Buscar itens" placeholder="Buscar título, projeto ou label"
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                setQuery('')
              }
            }} />
          {selected !== 'issues' && <select value={mrFilter} aria-label="Estado de MRs e PRs"
            onChange={event => setMrFilter(event.target.value as MrFilter)}>
            <option value="ready">Ready</option>
            <option value="draft">Draft</option>
            <option value="all">Todos</option>
          </select>}
          {!!labelConnections.length && <LabelFilter options={labelOptions} selected={activeLabels}
            connections={labelConnections} source={currentSource} onFollowedLabelsChange={updateFollowedLabels}
            onChange={labels => setSelectedLabels(labels.map(label => label.toLowerCase()))} />}
        </div>
        {connections.length > 1 && <label className="source-filter">
          Instância
          <select value={currentSource} onChange={event => setSource(event.target.value)}>
            <option value="">Todas as conexões</option>
            {connections.map(connection => <option key={connection.base} value={connection.base}>
              {connectionLabel(connection.base)}
            </option>)}
          </select>
        </label>}
        <div ref={tabsRef} className="tabs" role="tablist" aria-label="Itens monitorados">
          {tabs.map(({ id, label }, index) => <button key={id} type="button" role="tab"
            id={'tab-' + id} aria-controls="action-panel" aria-selected={id === selected}
            tabIndex={id === selected ? 0 : -1} onClick={() => setSection(id)}
            onKeyDown={event => {
              const keyTargets: Partial<Record<string, number>> = {
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1,
              }
              const next = keyTargets[event.key]
              if (next === undefined) return
              event.preventDefault()
              setSection(tabs[next].id)
              document.getElementById('tab-' + tabs[next].id)?.focus()
            }}>
            {id === 'issues' || !hasGitHub ? label
              : id === 'my_merge_requests' ? githubOnly ? 'Meus PRs' : 'Meus MRs/PRs'
                : githubOnly ? 'PRs de outros' : 'MRs/PRs de outros'} {!paused && <span>{filteredItems.filter(item => item.section === id).length}</span>}
          </button>)}
        </div>
        <section key={selected} className="content action-content" role="tabpanel" id="action-panel"
          aria-labelledby={'tab-' + selected} aria-live="polite" tabIndex={0} onKeyDown={event => {
            const target = event.target as HTMLElement
            if (target !== event.currentTarget && !target.classList.contains('action-card')) return
            const cards = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.action-card'))
            const current = cards.indexOf(target)
            const next = event.key === 'ArrowDown' ? current + 1
              : event.key === 'ArrowUp' ? current - 1
                : event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1 : -1
            if (next >= 0 && cards[next]) {
              event.preventDefault()
              cards[next].focus()
            }
          }}>
          {error && !errorDismissed && !paused && <ErrorNotice message={error} onDismiss={dismissError} className="connection-errors" />}
          {paused ? <div className="empty-state"><strong>Monitoramento pausado</strong>
              <button onClick={() => setPause(0)}>Retomar agora</button></div>
            : visibleItems.length ? <ul className="action-list">{visibleItems.map(item => <li key={item.id}
              className={'action-card ' + item.severity} tabIndex={-1} onKeyDown={event => {
                if (event.key === 'Enter' && event.target === event.currentTarget) {
                  event.preventDefault()
                  void open(item.url)
                }
              }}>
              <div className="meta"><span className="reference">{item.reference}</span>
                <span className="project-name" title={item.sourceBase + ' · ' + item.project}>{item.project}
                  {connections.length > 1 && <small>{connectionLabel(item.sourceBase)}</small>}
                </span>
                {item.provider !== 'github' && item.mergeRequest && <MergeButton base={item.sourceBase} target={item.mergeRequest}
                  hasPendingWork={item.mergeRequest.draft || item.mergeRequest.hasConflicts === true || item.severity !== 'neutral'}
                  merging={pendingActions.has('merge:' + item.id)}
                  load={loadMergeReadiness} onSelect={sha => { setConflictCandidate(null); setMergeCandidate({ item, sha }) }} />}
                {item.author && <AuthorAvatar author={item.author} />}
                <button className="icon external" title={item.provider === 'github' ? 'Abrir no GitHub' : 'Abrir no GitLab'} onClick={() => void open(item.url)}
                  aria-label={'Abrir ' + item.reference + (item.provider === 'github' ? ' no GitHub' : ' no GitLab')}>↗</button>
              </div>
              <h2>{item.title}</h2>
              {item.mergeRequest?.sourceBranch && <div className="source-branch">
                <code>{item.mergeRequest.sourceBranch}</code>
                <button type="button" className="copy-branch" value={item.mergeRequest.sourceBranch}
                  title="Copiar branch" aria-label={'Copiar branch de ' + item.reference}
                  onClick={event => void copyBranch(event.currentTarget.value)}>
                  <span aria-hidden="true" />
                </button>
              </div>}
              {item.mergeRequest?.draft && <span className="draft-label">Draft</span>}
              {item.mergeRequest?.hasConflicts && <span className="draft-label conflict-label">Conflito de merge</span>}
              {!!item.followedLabels?.length && <div className="followed-labels" aria-label="Labels seguidas">
                {item.followedLabels.map(label => <span key={label} className="draft-label">{label}</span>)}
              </div>}
              <p className="item-reason"><i className="dot" /><span>{item.reason}
                {item.type === 'review_required' && item.waitingSince && (() => {
                  const days = Math.floor((Date.now() - Date.parse(item.waitingSince)) / 86_400_000)
                  return days > 0 ? (item.provider === 'github' ? ' · PR aberto há ' : ' · MR aberto há ') + days + ' d' : ''
                })()}
              </span></p>
              {item.provider !== 'github' && item.mergeRequest && <RelatedIssueDeadline base={item.sourceBase}
                target={item.mergeRequest} load={loadRelatedIssueDeadline} onOpenLink={open} />}
              {!!item.mergeRequest?.reviewers.length && <div className="reviewer-list">
                <span>Revisores</span>
                {item.mergeRequest.reviewers.map(reviewer => {
                  const key = item.sourceBase + ':' + item.mergeRequest!.projectId + ':' + item.mergeRequest!.iid + ':' + reviewer.id
                  return <AuthorAvatar key={reviewer.id} author={reviewer}
                    onClick={item.provider === 'github' ? undefined : () => requestReview(item, reviewer, key)} disabled={pendingActions.has(key)} />
                })}
              </div>}
              <div className="item-actions">
                <button className="review-button" onClick={() => void openInCodex(item)}
                  aria-label={(item.section === 'issues' ? 'Resolver ' : 'Revisar ') + item.reference + ' no Codex'}>
                  {item.section === 'issues' ? 'Resolver com Codex ↗' : 'Revisar no Codex ↗'}
                </button>
                {item.provider !== 'github' && item.mergeRequest?.hasConflicts && item.author?.username && <button type="button"
                  disabled={pendingActions.has(conflictActionKey(item.sourceBase, item.mergeRequest))}
                  onClick={() => { setMergeCandidate(null); setConflictCandidate(item) }}>
                  {pendingActions.has(conflictActionKey(item.sourceBase, item.mergeRequest)) ? 'Publicando…' : 'Comentar sobre o conflito'}
                </button>}
                {item.provider !== 'github' && item.issue && <button type="button" className="close-issue"
                  disabled={pendingActions.has(item.id)} onClick={() => closeIssue(item)}>
                  {pendingActions.has(item.id) ? 'Fechando…' : 'Fechar issue'}
                </button>}
                {item.provider === 'github' && item.mergeRequest && <div className="inline-pipeline">
                  {item.checks ? <PipelineTrack jobs={item.checks.jobs} label="Status dos checks do PR" onSelect={job => {
                    setShellError('')
                    setPipelineTarget({ base: item.sourceBase, mr: item.mergeRequest!, mrUrl: item.url, pipeline: item.checks, job, back: 'panel' })
                    setView('pipeline')
                  }} /> : <span className="hint">Sem checks</span>}
                </div>}
                {item.provider !== 'github' && item.mergeRequest && <InlinePipeline base={item.sourceBase} target={item.mergeRequest} load={loadPipeline}
                  onSelect={(pipeline, job) => {
                  setShellError('')
                  setPipelineTarget({ base: item.sourceBase, mr: item.mergeRequest!, mrUrl: item.url, pipeline, job, back: 'panel' })
                  setView('pipeline')
                }} />}
                {item.provider !== 'github' && item.issue && <RelatedMergeRequestCount base={item.sourceBase}
                  target={item.issue} load={loadRelatedMergeRequestCount} />}
              </div>
            </li>)}</ul>
            : !error && <div className="empty-state">
              <span className={busy ? 'empty-symbol spinner' : 'empty-symbol'} aria-hidden="true">{busy ? '' : '✓'}</span>
              <strong>{busy ? 'Consultando repositórios' : connections.length || mock
                ? query.trim() || mrFilter === 'draft' && selected !== 'issues' ? 'Nenhum item encontrado'
                  : 'Nenhum item nesta aba' : 'Nenhuma conexão configurada'}</strong>
            </div>}
        </section>
        <footer className={'panel-footer ' + tone}>
          <button type="button" className="icon" title="Deixe um feedback" aria-label="Deixe um feedback"
            onClick={() => void open(PROJECT_URL + '/issues/new')}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 15a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2zM8 8h8m-8 4h5" />
            </svg>
          </button>
          <span className="footer-caption"><i className="dot" />{busy ? 'Atualizando…' : updatedAt ? 'Atualizado às ' + updatedAt : 'Aguardando atualização'}</span>
          <button type="button" className="notices-toggle" onClick={() => setView('notifications')}>
            Notificações{unreadNotices > 0 && <span>{unreadNotices}</span>}
          </button>
          <button className="icon" title="Atualizar agora" aria-label="Atualizar agora" disabled={busy || paused} onClick={() => refresh.current()}>↻</button>
          <button className="icon" title="Configurações" aria-label="Configurações" onClick={() => setView('settings')}>⚙</button>
        </footer>
      </>}
  </main>
}
