import { useEffect, useMemo, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { currentMonitor, getCurrentWindow, LogicalSize, monitorFromPoint, PhysicalPosition } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { SettingsForm } from '../components/SettingsForm'
import { AuthorAvatar } from '../components/AuthorAvatar'
import { ErrorNotice } from '../components/ErrorNotice'
import { NotificationCenter } from '../components/NotificationCenter'
import { MergeButton, type LoadMergeReadiness } from '../components/MergeButton'
import { PipelinePanel } from '../components/PipelinePanel'
import { InlinePipeline, type LoadPipeline } from '../components/InlinePipeline'
import type { ActionItem, ActionSection, ProjectItemRef, Reviewer, SourcedActionItem } from '../domain/actions'
import type { Pipeline, PipelineJob, PipelineReference } from '../domain/pipeline'
import { message, mock, usePolling } from '../hooks/usePolling'
import { useAppUpdate } from '../hooks/useAppUpdate'
import { codexIssueLink, codexJobLink, codexReviewLink } from '../services/codexReview'
import { conflictCommentBody, GitLabClient } from '../services/gitlab/client'
import { mockPipeline } from '../services/gitlab/mock'
import { defaultConflictComment, loadSettings } from '../storage/settings'
import { matchesItem, type MrFilter } from './itemFilters'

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

interface WindowLayout {
  widgetPosition: PhysicalPosition | null
  expandedSize: LogicalSize | null
  appliedSize: LogicalSize | null
}

async function resize(view: View, layout: WindowLayout) {
  const win = getCurrentWindow()
  const current = await win.outerPosition()
  const collapsed = view === 'widget'
  if (layout.appliedSize) {
    const [size, scale] = await Promise.all([win.innerSize(), win.scaleFactor()])
    const logical = size.toLogical(scale)
    if (Math.abs(logical.width - layout.appliedSize.width) > 1
      || Math.abs(logical.height - layout.appliedSize.height) > 1)
      layout.expandedSize = logical
  }
  if (!collapsed && !layout.widgetPosition) layout.widgetPosition = current
  const restoring = collapsed && layout.widgetPosition !== null
  const desired = restoring ? layout.widgetPosition! : current
  const originalMonitor = restoring ? await monitorFromPoint(desired.x, desired.y) : null
  const monitor = originalMonitor ?? await currentMonitor()
  const preferredWidth = collapsed ? 88 : layout.expandedSize?.width ?? 434
  const preferredHeight = collapsed ? 88 : layout.expandedSize?.height ?? (view === 'panel' ? 500 : 600)
  const width = monitor ? Math.min(preferredWidth, Math.floor(monitor.workArea.size.width / monitor.scaleFactor)) : preferredWidth
  const height = monitor ? Math.min(preferredHeight, Math.floor(monitor.workArea.size.height / monitor.scaleFactor)) : preferredHeight
  let destination = desired
  if (monitor && !originalMonitor) {
    const { position, size } = monitor.workArea
    const x = Math.max(position.x, Math.min(desired.x, position.x + size.width - Math.ceil(width * monitor.scaleFactor)))
    const y = Math.max(position.y, Math.min(desired.y, position.y + size.height - Math.ceil(height * monitor.scaleFactor)))
    destination = new PhysicalPosition(Math.round(x), Math.round(y))
  }
  const size = new LogicalSize(width, height)
  if (collapsed) {
    await win.setMinSize(null)
    await win.setResizable(false)
  } else {
    await win.setResizable(true)
    await win.setMinSize(new LogicalSize(Math.min(350, width), Math.min(320, height)))
  }
  await win.setSize(size)
  if (restoring || destination.x !== current.x || destination.y !== current.y)
    await win.setPosition(destination)
  if (collapsed) layout.widgetPosition = null
  layout.appliedSize = collapsed ? null : size
}

export function App() {
  const [settings, setSettings] = useState(loadSettings)
  const [view, setView] = useState<View>(() => settings?.connections.length || mock ? 'widget' : 'settings')
  const [shellError, setShellError] = useState('')
  const [section, setSection] = useState<ActionSection>('other_merge_requests')
  const [mrFilter, setMrFilter] = useState<MrFilter>('ready')
  const [query, setQuery] = useState('')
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
  const windowLayout = useRef<WindowLayout>({ widgetPosition: null, expandedSize: null, appliedSize: null })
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
  const filteredItems = scopedItems.filter(item => matchesItem(item, mrFilter, query))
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
    if (view !== 'panel') {
      setMergeCandidate(null)
      setConflictCandidate(null)
    }
    if (desktop) {
      windowResizeQueue.current = windowResizeQueue.current
        .then(() => resize(view, windowLayout.current))
        .catch(error => setShellError(message(error)))
    }
    if (view === 'panel') tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    if (view === 'widget' && restoreWidgetFocus.current) {
      restoreWidgetFocus.current = false
      counterButton.current?.focus({ preventScroll: true })
    }
  }, [view])

  useEffect(() => {
    if (!desktop) return
    const subscription = listen<string>('tray-action', event => {
      if (event.payload === 'settings') setView('settings')
      if (event.payload === 'notifications') setView('notifications')
      if (event.payload === 'shortcut-open' || event.payload === 'shortcut-toggle') {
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
        if (!connection) throw new Error('A conexão GitLab deste item não está configurada.')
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
      <strong>{count}</strong>
      <span><i className="dot" />{status}</span>
    </button>
  </main>

  return <main className="panel" onKeyDown={event => {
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
      <span className="brand-mark" aria-hidden="true" />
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
      onSave={value => { setSettings(value); setView('panel') }} />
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
        <div className="list-filters">
          <input type="search" aria-label="Buscar itens" placeholder="Buscar por título, número ou projeto"
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                setQuery('')
              }
            }} />
          {selected !== 'issues' && <select value={mrFilter} aria-label="Estado dos MRs"
            onChange={event => setMrFilter(event.target.value as MrFilter)}>
            <option value="ready">Ready</option>
            <option value="draft">Draft</option>
            <option value="all">Todos</option>
          </select>}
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
        <div ref={tabsRef} className="tabs" role="tablist" aria-label="Pendências do GitLab">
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
            {label} {!paused && <span>{filteredItems.filter(item => item.section === id).length}</span>}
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
                {item.mergeRequest && <MergeButton base={item.sourceBase} target={item.mergeRequest}
                  hasPendingWork={item.mergeRequest.draft || item.mergeRequest.hasConflicts === true || item.severity !== 'neutral'}
                  merging={pendingActions.has('merge:' + item.id)}
                  load={loadMergeReadiness} onSelect={sha => { setConflictCandidate(null); setMergeCandidate({ item, sha }) }} />}
                {item.author && <AuthorAvatar author={item.author} />}
                <button className="icon external" title="Abrir no GitLab" onClick={() => void open(item.url)}
                  aria-label={'Abrir ' + item.reference + ' no GitLab'}>↗</button>
              </div>
              <h2>{item.title}</h2>
              {item.mergeRequest?.draft && <span className="draft-label">Draft</span>}
              {item.mergeRequest?.hasConflicts && <span className="draft-label conflict-label">Conflito de merge</span>}
              <p className="item-reason"><i className="dot" /><span>{item.reason}
                {item.type === 'review_required' && item.waitingSince && (() => {
                  const days = Math.floor((Date.now() - Date.parse(item.waitingSince)) / 86_400_000)
                  return days > 0 ? ' · MR aberto há ' + days + ' d' : ''
                })()}
              </span></p>
              {!!item.mergeRequest?.reviewers.length && <div className="reviewer-list">
                <span>Revisores</span>
                {item.mergeRequest.reviewers.map(reviewer => {
                  const key = item.sourceBase + ':' + item.mergeRequest!.projectId + ':' + item.mergeRequest!.iid + ':' + reviewer.id
                  return <AuthorAvatar key={reviewer.id} author={reviewer}
                    onClick={() => requestReview(item, reviewer, key)} disabled={pendingActions.has(key)} />
                })}
              </div>}
              <div className="item-actions">
                <button className="review-button" onClick={() => void openInCodex(item)}
                  aria-label={(item.section === 'issues' ? 'Resolver ' : 'Revisar ') + item.reference + ' no Codex'}>
                  {item.section === 'issues' ? 'Resolver com Codex ↗' : 'Revisar no Codex ↗'}
                </button>
                {item.mergeRequest?.hasConflicts && item.author?.username && <button type="button"
                  disabled={pendingActions.has(conflictActionKey(item.sourceBase, item.mergeRequest))}
                  onClick={() => { setMergeCandidate(null); setConflictCandidate(item) }}>
                  {pendingActions.has(conflictActionKey(item.sourceBase, item.mergeRequest)) ? 'Publicando…' : 'Comentar sobre o conflito'}
                </button>}
                {item.issue && <button type="button" className="close-issue"
                  disabled={pendingActions.has(item.id)} onClick={() => closeIssue(item)}>
                  {pendingActions.has(item.id) ? 'Fechando…' : 'Fechar issue'}
                </button>}
                {item.mergeRequest && <InlinePipeline base={item.sourceBase} target={item.mergeRequest} load={loadPipeline}
                  onSelect={(pipeline, job) => {
                  setShellError('')
                  setPipelineTarget({ base: item.sourceBase, mr: item.mergeRequest!, mrUrl: item.url, pipeline, job, back: 'panel' })
                  setView('pipeline')
                }} />}
              </div>
            </li>)}</ul>
            : !error && <div className="empty-state">
              <span className={busy ? 'empty-symbol spinner' : 'empty-symbol'} aria-hidden="true">{busy ? '' : '✓'}</span>
              <strong>{busy ? 'Consultando o GitLab' : connections.length || mock
                ? query.trim() || mrFilter === 'draft' && selected !== 'issues' ? 'Nenhum item encontrado'
                  : 'Nenhum item nesta aba' : 'Nenhuma conexão configurada'}</strong>
            </div>}
        </section>
        <footer className={'panel-footer ' + tone}>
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
