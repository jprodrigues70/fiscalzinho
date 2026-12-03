import { useEffect, useRef, useState, type FormEvent } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { notificationEnabled, notificationGroups, type NotificationEvent, type NotificationPreferences } from '../domain/notifications'
import { message, mock } from '../hooks/usePolling'
import { defaultReviewTemplate } from '../services/codexReview'
import { GitLabClient } from '../services/gitlab/client'
import { GitHubClient } from '../services/githubClient'
import { defaultConflictComment, defaultPollingSeconds, emptyConnection, maxPollingSeconds, minPollingSeconds, normalizeBase, parseGitLabScope,
  emptyGitHub, githubBase, githubTokenKey, parseRepositories, parsePollingSeconds, saveSettings,
  type Connection, type Settings } from '../storage/settings'
import { ErrorNotice } from './ErrorNotice'
import { AppearanceSettings, type AppearancePreview } from './AppearanceSettings'
import type { Appearance, Scheme } from '../domain/appearance'

function connectionDraft(connection: Connection, id: number) {
  return { id, provider: connection.provider ?? 'gitlab', base: connection.base,
    repositories: connection.repositories?.join(', ') ?? '',
    projects: connection.projectIds.join(', '), groups: connection.groupIds.join(', '), token: '' }
}

type ConnectionDraft = ReturnType<typeof connectionDraft>
type SettingsPage = 'menu' | 'connections' | 'monitoring' | 'notifications' | 'codex' | 'appearance' | 'comments'
const sections = [
  { id: 'appearance', title: 'Aparência', icon: '◐' },
  { id: 'connections', title: 'Conexões', icon: '↔' },
  { id: 'monitoring', title: 'Verificação automática', icon: '◷' },
  { id: 'notifications', title: 'Notificações', icon: '◉' },
  { id: 'comments', title: 'Comentários no GitLab', icon: '✎' },
  { id: 'codex', title: 'Codex', icon: '‹›' },
] as const
const eventIds = notificationGroups.flatMap(group => group.events.map(event => event.id))

export function SettingsForm({ settings, onSave, onCancel, appearance, systemScheme, onAppearancePreview, onAppearanceSave }: {
  settings: Settings | null
  onSave: (value: Settings) => void
  onCancel?: () => void
  appearance: Appearance
  systemScheme: Scheme
  onAppearancePreview: (preview: AppearancePreview | null) => void
  onAppearanceSave: (value: Appearance) => void
}) {
  const [drafts, setDrafts] = useState(() => (settings?.connections ?? [emptyConnection]).map(connectionDraft))
  const [page, setPage] = useState<SettingsPage>(() => !settings && !mock ? 'connections' : 'menu')
  const [notificationEvents, setNotificationEvents] = useState<NotificationPreferences>(settings?.notificationEvents ?? {})
  const heading = useRef<HTMLHeadingElement>(null)
  const nextId = useRef(drafts.length)
  const newUrlInput = useRef<HTMLInputElement>(null)
  const [reviewTemplate, setReviewTemplate] = useState(settings?.reviewTemplate ?? defaultReviewTemplate)
  const [conflictComment, setConflictComment] = useState(settings?.conflictComment ?? defaultConflictComment)
  const [pollingSeconds, setPollingSeconds] = useState(String(settings?.pollingSeconds ?? defaultPollingSeconds))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notificationTest, setNotificationTest] = useState('')
  const savedBases = new Set(settings?.connections.map(connection => connection.base))
  const enabledCount = eventIds.filter(event => notificationEnabled(notificationEvents, event)).length
  const summaries = {
    appearance: { light: 'Modo claro', dark: 'Modo escuro', system: 'Segue o sistema' }[appearance.mode],
    connections: drafts.length === 1 ? '1 conexão' : drafts.length + ' conexões',
    monitoring: Number(pollingSeconds) >= 60 && Number(pollingSeconds) % 60 === 0
      ? Number(pollingSeconds) / 60 + ' min' : (pollingSeconds || '—') + ' s',
    notifications: enabledCount + ' de ' + eventIds.length + ' eventos',
    codex: 'Mensagem de revisão',
    comments: 'Mensagem para MRs com conflito',
  }

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [page])

  function toggleNotification(event: NotificationEvent) {
    setNotificationEvents(previous => ({ ...previous, [event]: !notificationEnabled(previous, event) }))
  }

  function updateDraft(id: number, changes: Partial<ConnectionDraft>) {
    setDrafts(previous => previous.map(draft => draft.id === id ? { ...draft, ...changes } : draft))
  }

  function addConnection() {
    const id = nextId.current++
    setDrafts(previous => [...previous, connectionDraft({ ...emptyConnection, base: '' }, id)])
    requestAnimationFrame(() => newUrlInput.current?.focus())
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
    if (page === 'appearance') return
    setBusy(true)
    setError('')
    let errorPage: SettingsPage = 'monitoring'
    try {
      const interval = parsePollingSeconds(pollingSeconds)
      errorPage = 'connections'
      const tokens: [string, string][] = []
      const bases = new Set<string>()
      const pendingConnections = drafts.map(draft => {
        const github = draft.provider === 'github'
        const base = github ? githubBase : normalizeBase(draft.base)
        if (!github && base === githubBase) throw new Error('Selecione GitHub para conectar github.com.')
        if (bases.has(base)) throw new Error('A conexão ' + base + ' já está na lista. Reúna os filtros nessa conexão.')
        bases.add(base)
        const token = mock ? '' : draft.token.trim()
        if (!mock && !token && !savedBases.has(base)) throw new Error('Informe um token pessoal para ' + base + '.')
        if (token) tokens.push([github ? githubTokenKey : base, token])
        const connection = github ? { ...emptyGitHub, repositories: parseRepositories(draft.repositories) }
          : { ...emptyConnection, base, provider: undefined }
        return { connection, token: token || undefined,
          projects: github ? [] : parseGitLabScope(draft.projects, base),
          groups: github ? [] : parseGitLabScope(draft.groups, base) }
      })
      const connections = await Promise.all(pendingConnections.map(async ({ connection, token, projects, groups }) => {
        try {
          if (connection.provider === 'github') {
            const existing = settings?.connections.find(item => item.provider === 'github')
            if (!mock && (token || JSON.stringify(existing?.repositories) !== JSON.stringify(connection.repositories)))
              await new GitHubClient(connection.repositories, token).validate()
            return connection
          }
          if (mock && [...projects, ...groups].some(entry => typeof entry === 'string'))
            throw new Error('Use IDs numéricos no modo de demonstração.')
          const client = new GitLabClient(connection, token)
          if (token) await client.getCurrentUser()
          const [projectIds, groupIds] = await Promise.all([
            client.resolveScopeIds('projects', projects),
            client.resolveScopeIds('groups', groups),
          ])
          return { ...connection, projectIds, groupIds }
        } catch (error) {
          throw new Error(connection.base + ' — ' + message(error))
        }
      }))
      const next = {
        connections,
        reviewTemplate: reviewTemplate.trim() || defaultReviewTemplate,
        conflictComment: conflictComment.trim() || defaultConflictComment,
        pollingSeconds: interval,
        notificationEvents,
      }
      await saveSettings(next, tokens)
      onSave(next)
    } catch (error) {
      setPage(errorPage)
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }

  return <form className="settings-form" onSubmit={submit} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && page !== 'menu' && !busy) {
      event.preventDefault()
      setPage('menu')
    }
  }}>
    <div className="settings-heading">
      {page !== 'menu' && <button type="button" disabled={busy} className="text-button settings-back"
        onClick={() => setPage('menu')}>‹ Configurações</button>}
      <div className="page-heading">
        <h1 ref={heading} tabIndex={-1}>{page === 'menu' ? 'Configurações' : sections.find(section => section.id === page)?.title}</h1>
        {mock && <span className="subtle-badge">Demonstração</span>}
      </div>
    </div>
    <div className="content settings-content" key={page}>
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

      {page === 'connections' && <section className="connections-form" aria-label="Conexões GitLab e GitHub">
        <div className="connection-heading">
          <button type="button" disabled={busy} onClick={addConnection}>+ Adicionar conexão</button>
        </div>
        {!drafts.length && <p className="hint">Nenhuma instância em monitoramento.</p>}
        {drafts.map((draft, index) => <fieldset key={draft.id} disabled={busy}>
          <legend>Conexão {index + 1}</legend>
          <label>Serviço<select value={draft.provider} onChange={event =>
            updateDraft(draft.id, { provider: event.target.value === 'github' ? 'github' : 'gitlab', token: '' })}>
            <option value="gitlab">GitLab</option><option value="github">GitHub</option>
          </select></label>
          {draft.provider === 'gitlab' && <label>URL do GitLab<input type="url" required value={draft.base} placeholder="https://gitlab.exemplo.com"
            ref={draft.id === nextId.current - 1 ? newUrlInput : undefined}
            onChange={e => updateDraft(draft.id, { base: e.target.value })} /></label>}
          {!mock && <label>Token de acesso pessoal<input type="password" value={draft.token}
            placeholder={savedBases.has(draft.provider === 'github' ? githubBase : draft.base.trim().replace(/\/+$/, ''))
              ? 'Em branco mantém o token atual' : draft.provider === 'github' ? 'Token do GitHub' : 'Escopo read_api'}
            autoComplete="off" onChange={e => updateDraft(draft.id, { token: e.target.value })} /></label>}
          {draft.provider === 'github' ? <>
            <label>Repositórios<input required value={draft.repositories} placeholder="dono/projeto, dono/outro-projeto"
              onChange={event => updateDraft(draft.id, { repositories: event.target.value })} /></label>
            <p className="hint">Use um token com leitura de Pull requests, Issues, Checks e Commit statuses nos repositórios acima.</p>
          </> : <div className="connection-scopes">
            <label>{mock ? 'Projetos (ID)' : 'Projetos (URL ou ID)'}
              <input value={draft.projects} aria-describedby={`project-scope-help-${draft.id} scope-help-${draft.id}`}
                onChange={e => updateDraft(draft.id, { projects: e.target.value })} />
            </label>
            <p className="hint" id={`project-scope-help-${draft.id}`}>
              {mock ? 'Exemplo: 42, 73' : 'Exemplo: https://gitlab.com/equipe/projeto, 42'}
            </p>
            <label>{mock ? 'Grupos (ID)' : 'Grupos (URL ou ID)'}
              <input value={draft.groups} aria-describedby={`group-scope-help-${draft.id} scope-help-${draft.id}`}
                onChange={e => updateDraft(draft.id, { groups: e.target.value })} />
            </label>
            <p className="hint" id={`group-scope-help-${draft.id}`}>
              {mock ? 'Exemplo: 12, 91' : 'Exemplo: https://gitlab.com/equipe, 12'}
            </p>
            <p className="hint" id={`scope-help-${draft.id}`}>
              {mock ? 'Separe os IDs por vírgulas. ' : 'Cole as URLs da instância acima e separe as entradas por vírgulas. Ao salvar, as URLs viram IDs. '}
              Deixe os dois campos vazios para monitorar todos os projetos acessíveis.
            </p>
            {!mock && <p className="hint">Para fechar issues e pedir novas revisões, use um token com escopo <code>api</code>.</p>}
          </div>}
          <button type="button" className="text-button remove-connection"
            aria-label={'Remover conexão ' + (draft.base || index + 1)}
            onClick={() => setDrafts(previous => previous.filter(item => item.id !== draft.id))}>Remover conexão</button>
        </fieldset>)}
      </section>}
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
    {page !== 'appearance' && <div className="form-actions">
      {onCancel && <button type="button" disabled={busy} onClick={onCancel}>Cancelar</button>}
      <button className="primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar configuração'}</button>
    </div>}
  </form>
}
