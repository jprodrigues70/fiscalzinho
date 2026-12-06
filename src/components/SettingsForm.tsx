import { useEffect, useRef, useState, type FormEvent } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { version as buildVersion } from '../../src-tauri/tauri.conf.json'
import { notificationEnabled, notificationGroups, type NotificationEvent, type NotificationPreferences } from '../domain/notifications'
import { message, mock } from '../hooks/usePolling'
import { PROJECT_URL, RELEASE_URL, type useAppUpdate } from '../hooks/useAppUpdate'
import { defaultReviewTemplate } from '../services/codexReview'
import { GitLabClient } from '../services/gitlab/client'
import { GitHubClient } from '../services/githubClient'
import { defaultConflictComment, defaultPollingSeconds, emptyConnection, maxPollingSeconds, minPollingSeconds, normalizeBase, parseGitLabScope,
  emptyGitHub, githubBase, githubTokenKey, parseFollowedLabels, parseRepositories, parsePollingSeconds, saveSettings,
  type Connection, type Settings } from '../storage/settings'
import { ReleaseNotes } from './ReleaseNotes'
import { ErrorNotice } from './ErrorNotice'
import { AppearanceSettings, type AppearancePreview } from './AppearanceSettings'
import type { Appearance, Scheme } from '../domain/appearance'

function connectionDraft(connection: Connection) {
  return { provider: connection.provider ?? 'gitlab', base: connection.base, name: connection.name ?? '',
    followedLabels: connection.followedLabels?.join(', ') ?? '',
    repositories: connection.repositories?.join(', ') ?? '',
    projects: connection.projectIds.join(', '), groups: connection.groupIds.join(', '), token: '' }
}

type ConnectionDraft = ReturnType<typeof connectionDraft>
type SettingsPage = 'menu' | 'connections' | 'connection' | 'monitoring' | 'notifications' | 'codex' | 'appearance' | 'comments' | 'about'
const sections = [
  { id: 'appearance', title: 'Aparência', icon: '◐' },
  { id: 'connections', title: 'Conexões', icon: '↔' },
  { id: 'monitoring', title: 'Verificação automática', icon: '◷' },
  { id: 'notifications', title: 'Notificações', icon: '◉' },
  { id: 'comments', title: 'Comentários no GitLab', icon: '✎' },
  { id: 'codex', title: 'Codex', icon: '‹›' },
  { id: 'about', title: 'Sobre', icon: 'ⓘ' },
] as const
const starPromptKey = 'fiscalzinho:github-star-prompt'
const eventIds = notificationGroups.flatMap(group => group.events.map(event => event.id))

function connectionScopeSummary(connection: Connection) {
  if (connection.provider === 'github') {
    const count = connection.repositories?.length ?? 0
    return count === 1 ? '1 repositório' : `${count} repositórios`
  }
  const { projectIds, groupIds } = connection
  if (!projectIds.length && !groupIds.length) return 'Todos os projetos acessíveis'
  const projects = projectIds.length === 1 ? '1 projeto' : `${projectIds.length} projetos`
  const groups = groupIds.length === 1 ? '1 grupo' : `${groupIds.length} grupos`
  return [projectIds.length ? projects : '', groupIds.length ? groups : ''].filter(Boolean).join(' · ')
}

export function SettingsForm({ settings, onSave, onCancel, appearance, systemScheme, onAppearancePreview, onAppearanceSave, appUpdate, onOpenLink }: {
  settings: Settings | null
  onSave: (value: Settings, stayInSettings?: boolean) => void
  onCancel?: () => void
  appearance: Appearance
  systemScheme: Scheme
  onAppearancePreview: (preview: AppearancePreview | null) => void
  onAppearanceSave: (value: Appearance) => void
  appUpdate: ReturnType<typeof useAppUpdate>
  onOpenLink: (url: string) => Promise<void>
}) {
  const connections = settings?.connections ?? []
  const [draft, setDraft] = useState<ConnectionDraft>(() => connectionDraft(emptyConnection))
  const [editingBase, setEditingBase] = useState<string | null>(null)
  const [deleteBase, setDeleteBase] = useState<string | null>(null)
  const [page, setPage] = useState<SettingsPage>(() => !settings && !mock ? 'connections' : 'menu')
  const [notificationEvents, setNotificationEvents] = useState<NotificationPreferences>(settings?.notificationEvents ?? {})
  const heading = useRef<HTMLHeadingElement>(null)
  const [reviewTemplate, setReviewTemplate] = useState(settings?.reviewTemplate ?? defaultReviewTemplate)
  const [conflictComment, setConflictComment] = useState(settings?.conflictComment ?? defaultConflictComment)
  const [pollingSeconds, setPollingSeconds] = useState(String(settings?.pollingSeconds ?? defaultPollingSeconds))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notificationTest, setNotificationTest] = useState('')
  const [showStarPrompt, setShowStarPrompt] = useState(false)
  const [appVersion, setAppVersion] = useState(buildVersion)
  const draftBase = draft.provider === 'github' ? githubBase : draft.base.trim().replace(/\/+$/, '')
  const pageTitle = page === 'menu' ? 'Configurações' : page === 'connection'
    ? editingBase ? 'Editar conexão' : 'Nova conexão'
    : sections.find(section => section.id === page)?.title
  const enabledCount = eventIds.filter(event => notificationEnabled(notificationEvents, event)).length
  const summaries = {
    appearance: { light: 'Modo claro', dark: 'Modo escuro', system: 'Segue o sistema' }[appearance.mode],
    connections: connections.length === 1 ? '1 conexão' : connections.length + ' conexões',
    monitoring: Number(pollingSeconds) >= 60 && Number(pollingSeconds) % 60 === 0
      ? Number(pollingSeconds) / 60 + ' min' : (pollingSeconds || '—') + ' s',
    notifications: enabledCount + ' de ' + eventIds.length + ' eventos',
    codex: 'Mensagem de revisão',
    comments: 'Mensagem para MRs com conflito',
    about: 'Versão, novidades e atualizações',
  }

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [page])

  useEffect(() => {
    if (page !== 'about' || !isTauri()) return
    let active = true
    void getVersion().then(version => {
      if (active) setAppVersion(version)
    }).catch(console.debug)
    return () => { active = false }
  }, [page])

  useEffect(() => {
    const today = new Date().toDateString()
    const lastShown = localStorage.getItem(starPromptKey)
    if (lastShown === 'clicked' || lastShown === today) return

    localStorage.setItem(starPromptKey, today)
    setShowStarPrompt(true)
  }, [])

  function openStarPage() {
    localStorage.setItem(starPromptKey, 'clicked')
    setShowStarPrompt(false)
    void onOpenLink(PROJECT_URL)
  }

  function toggleNotification(event: NotificationEvent) {
    setNotificationEvents(previous => ({ ...previous, [event]: !notificationEnabled(previous, event) }))
  }

  function updateDraft(changes: Partial<ConnectionDraft>) {
    setDraft(previous => ({ ...previous, ...changes }))
  }

  function openConnection(connection?: Connection) {
    setError('')
    setDeleteBase(null)
    setEditingBase(connection?.base ?? null)
    setDraft(connectionDraft(connection ?? { ...emptyConnection, base: '' }))
    setPage('connection')
  }

  function goBack() {
    setError('')
    setDeleteBase(null)
    setPage(page === 'connection' ? 'connections' : 'menu')
  }

  async function commitConnections(nextConnections: Connection[], tokens: [string, string][] = []) {
    const next = { ...settings, connections: nextConnections }
    await saveSettings(next, tokens)
    onSave(next, true)
  }

  async function saveConnection() {
    const github = draft.provider === 'github'
    const base = github ? githubBase : normalizeBase(draft.base)
    if (!github && base === githubBase) throw new Error('Selecione GitHub para conectar github.com.')
    if (connections.some(item => item.base === base && item.base !== editingBase))
      throw new Error('A conexão ' + base + ' já está na lista. Edite a conexão existente para alterar os filtros.')
    const token = mock ? '' : draft.token.trim()
    if (!mock && !token && base !== editingBase) throw new Error('Informe um token pessoal para ' + base + '.')

    const original = connections.find(item => item.base === editingBase)
    const name = draft.name.trim() || undefined
    const followedLabels = parseFollowedLabels(draft.followedLabels)
    const connection = github ? { ...emptyGitHub, name, followedLabels, repositories: parseRepositories(draft.repositories) }
      : { ...emptyConnection, base, name, followedLabels, provider: undefined }
    try {
      if (connection.provider === 'github') {
        if (!mock && (token || JSON.stringify(original?.repositories) !== JSON.stringify(connection.repositories)))
          await new GitHubClient(connection.repositories, token || undefined).validate()
      } else {
        const projects = parseGitLabScope(draft.projects, base)
        const groups = parseGitLabScope(draft.groups, base)
        if (mock && [...projects, ...groups].some(entry => typeof entry === 'string'))
          throw new Error('Use IDs numéricos no modo de demonstração.')
        const client = new GitLabClient(connection, token || undefined)
        if (token) await client.getCurrentUser()
        const [projectIds, groupIds] = await Promise.all([
          client.resolveScopeIds('projects', projects),
          client.resolveScopeIds('groups', groups),
        ])
        connection.projectIds = projectIds
        connection.groupIds = groupIds
      }
    } catch (error) {
      throw new Error(base + ' — ' + message(error))
    }

    const next = original ? connections.map(item => item.base === editingBase ? connection : item) : [...connections, connection]
    await commitConnections(next, token ? [[github ? githubTokenKey : base, token]] : [])
    setPage('connections')
  }

  async function deleteConnection(base: string) {
    setBusy(true)
    setError('')
    try {
      await commitConnections(connections.filter(item => item.base !== base))
      setDeleteBase(null)
      heading.current?.focus({ preventScroll: true })
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }

  async function testNotification() {
    setNotificationTest('')
    setError('')
    try {
      await invoke('notify_activity', {
        title: 'Notificação de teste',
        body: 'Abra o GitLab para testar a ação da notificação.',
        context: 'Fiscalzinho',
        url: 'https://gitlab.com/',
        button: 'Abrir GitLab',
      })
      setNotificationTest('Notificação de teste enviada.')
    } catch (error) {
      setError('Não foi possível enviar a notificação: ' + message(error))
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || page === 'menu' || page === 'appearance' || page === 'connections' || page === 'about') return
    setBusy(true)
    setError('')
    try {
      if (page === 'connection') {
        await saveConnection()
        return
      }
      const next = {
        connections,
        reviewTemplate: reviewTemplate.trim() || defaultReviewTemplate,
        conflictComment: conflictComment.trim() || defaultConflictComment,
        pollingSeconds: parsePollingSeconds(pollingSeconds),
        notificationEvents,
      }
      await saveSettings(next, [])
      onSave(next)
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }

  return <form className="settings-form" onSubmit={submit} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && page !== 'menu' && !busy) {
      event.preventDefault()
      goBack()
    }
  }}>
    <div className="settings-heading">
      {page === 'menu' && onCancel && <button type="button" className="text-button settings-back"
        aria-label="Voltar ao painel" onClick={onCancel}>&larr;</button>}
      {page !== 'menu' && <button type="button" disabled={busy} className="text-button settings-back"
        onClick={goBack}>‹ {page === 'connection' ? 'Conexões' : 'Configurações'}</button>}
      <div className="page-heading">
        <h1 ref={heading} tabIndex={-1}>{pageTitle}</h1>
        {mock && <span className="subtle-badge">Demonstração</span>}
      </div>
    </div>
    <div className="content settings-content" key={page}>
      {showStarPrompt && <div className="settings-star-banner">
        <button type="button" onClick={openStarPage}>
          <span aria-hidden="true">★</span>
          <span>Tá gostando? Então clique aqui e dê ao Fiscalzinho uma estrela no GitHub.</span>
        </button>
      </div>}
      {page === 'menu' && <nav className="settings-menu" aria-label="Seções de configuração">
        {sections.map(section => <button type="button" key={section.id} className="settings-row" disabled={busy}
          onClick={() => setPage(section.id)}>
          <span className={'settings-row-icon settings-' + section.id} aria-hidden="true">{section.icon}</span>
          <span className="settings-row-title">{section.title}<small>{summaries[section.id]}</small></span>
          <span className="settings-chevron" aria-hidden="true">›</span>
        </button>)}
      </nav>}

      {page === 'appearance' && <AppearanceSettings saved={appearance} system={systemScheme}
        onPreview={onAppearancePreview} onSave={onAppearanceSave} />}

      {page === 'about' && <>
        <fieldset>
          <legend>Fiscalzinho</legend>
          <p className="hint">Versão atual <strong>{appVersion}</strong></p>
          <p className="hint">Acompanhe o código-fonte e as issues do projeto.</p>
          <button type="button" className="text-button"
            onClick={() => void onOpenLink(PROJECT_URL)}>jprodrigues70/fiscalzinho no GitHub ↗</button>
        </fieldset>
        <ReleaseNotes key={appVersion} version={appVersion} onOpenLink={onOpenLink} />
        <fieldset>
          <legend>Atualizações</legend>
          {appUpdate.enabled && <button type="button"
            disabled={appUpdate.checkingManually || !!appUpdate.progress}
            onClick={() => void appUpdate.checkManually()}>Buscar atualizações</button>}
          <p className="hint" role="status">{appUpdate.manualStatus}</p>
          <button type="button" className="text-button"
            onClick={() => void onOpenLink(RELEASE_URL)}>Consultar versões no GitHub ↗</button>
        </fieldset>
      </>}

      {page === 'monitoring' && <fieldset disabled={busy}>
        <legend>Verificação automática</legend>
        <label>Intervalo em segundos
          <input type="number" min={minPollingSeconds} max={maxPollingSeconds} step={1} required
            aria-describedby="polling-interval-help" value={pollingSeconds}
            onChange={event => setPollingSeconds(event.target.value)} />
        </label>
        <p className="hint" id="polling-interval-help">Mínimo de 30 segundos. 300 segundos equivalem a 5 minutos.</p>
        {isTauri() && <p className="hint">Atalho do painel <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>F</kbd></p>}
      </fieldset>}

      {page === 'notifications' && <>
        <p className="hint">Escolha os eventos que aparecem no Windows e na central do Fiscalzinho.</p>
        {notificationGroups.map(group => <fieldset className="notification-preferences" key={group.title} disabled={busy}>
          <legend>{group.title}</legend>
          {group.events.map(({ id, label }) => <button key={id} type="button" role="switch" className="preference-switch"
            aria-label={label} aria-checked={notificationEnabled(notificationEvents, id)}
            onClick={() => toggleNotification(id)}>
            <span>{label}</span><span className="switch-track" aria-hidden="true" />
          </button>)}
        </fieldset>)}
        {isTauri() && <button type="button" disabled={busy} className="text-button notification-test"
          onClick={() => void testNotification()}>Testar notificação</button>}
        {notificationTest && <p role="status" className="hint">{notificationTest}</p>}
      </>}

      {page === 'connections' && <section className="connections-form" aria-label="Conexões salvas">
        <div className="connection-heading">
          <button type="button" disabled={busy} onClick={() => openConnection()}>+ Nova conexão</button>
        </div>
        {connections.length ? <ul className="connection-list">{connections.map(connection => <li className="connection-card" key={connection.base}>
          <div className="connection-card-details">
            <strong>{connection.name || (connection.provider === 'github' ? 'GitHub' : 'GitLab')}</strong>
            <span className="hint" title={connection.base}>{connection.base.replace(/^https?:\/\//, '')}</span>
            <span className="hint">{connectionScopeSummary(connection)}</span>
            {!!connection.followedLabels?.length && <span className="hint">Labels seguidas · {connection.followedLabels.join(", ")}</span>}
          </div>
          <div className="connection-card-actions">
            <button type="button" disabled={busy} aria-label={'Editar ' + connection.base} onClick={() => openConnection(connection)}>Editar</button>
            <button type="button" className="remove-connection" disabled={busy} aria-label={'Excluir ' + connection.base}
              aria-expanded={deleteBase === connection.base} onClick={() => { setError(''); setDeleteBase(connection.base) }}>Excluir</button>
          </div>
          {deleteBase === connection.base && <div className="connection-delete" role="group" aria-label="Confirmar exclusão">
            <span>Excluir esta conexão do monitoramento?</span>
            <div className="connection-card-actions">
              <button type="button" disabled={busy} onClick={() => setDeleteBase(null)}>Cancelar</button>
              <button type="button" className="remove-connection" disabled={busy} onClick={() => void deleteConnection(connection.base)}>
                {busy ? 'Excluindo…' : 'Confirmar exclusão'}</button>
            </div>
          </div>}
        </li>)}</ul> : <p className="hint">Nenhuma conexão salva.</p>}
      </section>}
      {page === 'connection' && <fieldset disabled={busy} aria-label={pageTitle}>
        <label>Nome da conexão (opcional)<input value={draft.name}
          onChange={event => updateDraft({ name: event.target.value })} /></label>
        <label>Serviço<select value={draft.provider} onChange={event =>
          updateDraft({ provider: event.target.value === 'github' ? 'github' : 'gitlab', token: '' })}>
          <option value="gitlab">GitLab</option><option value="github">GitHub</option>
        </select></label>
        {draft.provider === 'gitlab' && <label>URL do GitLab<input type="url" required value={draft.base} placeholder="https://gitlab.exemplo.com"
          onChange={e => updateDraft({ base: e.target.value })} /></label>}
        {!mock && <label>Token de acesso pessoal<input type="password" value={draft.token}
          placeholder={draftBase === editingBase
            ? 'Em branco mantém o token atual' : draft.provider === 'github' ? 'Token do GitHub' : 'Escopo read_api'}
          autoComplete="off" onChange={e => updateDraft({ token: e.target.value })} /></label>}
        {draft.provider === 'github' ? <>
          <label>Repositórios<input required value={draft.repositories} placeholder="dono/projeto, dono/outro-projeto"
            onChange={event => updateDraft({ repositories: event.target.value })} /></label>
          <p className="hint">Use um token com leitura de Pull requests, Issues, Checks e Commit statuses nos repositórios acima.</p>
        </> : <div className="connection-scopes">
          <label>{mock ? 'Projetos (ID)' : 'Projetos (URL ou ID)'}
            <input value={draft.projects} aria-describedby="project-scope-help scope-help"
              onChange={e => updateDraft({ projects: e.target.value })} />
          </label>
          <p className="hint" id="project-scope-help">
            {mock ? 'Exemplo: 42, 73' : 'Exemplo: https://gitlab.com/equipe/projeto, 42'}
          </p>
          <label>{mock ? 'Grupos (ID)' : 'Grupos (URL ou ID)'}
            <input value={draft.groups} aria-describedby="group-scope-help scope-help"
              onChange={e => updateDraft({ groups: e.target.value })} />
          </label>
          <p className="hint" id="group-scope-help">
            {mock ? 'Exemplo: 12, 91' : 'Exemplo: https://gitlab.com/equipe, 12'}
          </p>
          <p className="hint" id="scope-help">
            {mock ? 'Separe os IDs por vírgulas. ' : 'Cole as URLs da instância acima e separe as entradas por vírgulas. Ao salvar, as URLs viram IDs. '}
            Deixe os dois campos vazios para monitorar todos os projetos acessíveis.
          </p>
          {!mock && <p className="hint">Para fechar issues e pedir novas revisões, use um token com escopo <code>api</code>.</p>}
        </div>}
        <label>Labels para acompanhar (opcional)
          <input value={draft.followedLabels} placeholder="prioridade alta, segurança" aria-describedby="followed-labels-help"
            onChange={event => updateDraft({ followedLabels: event.target.value })} />
        </label>
        <p className="hint" id="followed-labels-help">Separe os nomes por vírgulas. Acompanhe itens com qualquer uma dessas labels, mesmo sem participar deles.</p>
      </fieldset>}
      {page === 'comments' && <fieldset disabled={busy}>
        <label>Mensagem para MRs com conflito
          <textarea rows={4} value={conflictComment} aria-describedby="conflict-comment-help"
            onChange={event => setConflictComment(event.target.value)} />
        </label>
        <p className="hint" id="conflict-comment-help">O Fiscalzinho inclui a menção ao autor no início da mensagem.</p>
        <button type="button" className="text-button" onClick={() => setConflictComment(defaultConflictComment)}>Restaurar padrão</button>
      </fieldset>}
      {page === 'codex' && <fieldset disabled={busy}>
        <legend>Codex</legend>
        <label>Mensagem de revisão
          <textarea rows={5} value={reviewTemplate} aria-describedby="review-template-help"
            onChange={e => setReviewTemplate(e.target.value)} />
        </label>
        <p className="hint" id="review-template-help">
          <code>{'{{mr_iid}}'}</code> insere o número e <code>{'{{mr_url}}'}</code> insere o link. Sem o campo de link, o endereço vai ao final.
        </p>
        <button type="button" className="text-button" onClick={() => setReviewTemplate(defaultReviewTemplate)}>Restaurar padrão</button>
      </fieldset>}
    </div>
    {error && <ErrorNotice message={error} onDismiss={() => setError('')} className="form-feedback" />}
    {page === 'connections' && onCancel && <div className="form-actions">
      <button type="button" disabled={busy} onClick={onCancel}>Concluir</button>
    </div>}
    {page !== 'menu' && page !== 'appearance' && page !== 'connections' && page !== 'about' && <div className="form-actions">
      {(page === 'connection' || onCancel) && <button type="button" disabled={busy}
        onClick={page === 'connection' ? goBack : onCancel}>Cancelar</button>}
      <button className="primary" disabled={busy}>{busy ? 'Salvando…' : page === 'connection' ? 'Salvar conexão' : 'Salvar configuração'}</button>
    </div>}
  </form>
}
