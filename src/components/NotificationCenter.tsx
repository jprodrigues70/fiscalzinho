import { useEffect, useRef, useState } from 'react'
import { notificationAction, type NotificationEntry } from '../domain/notifications'
import type { PipelineReference } from '../domain/pipeline'

const kindLabels = { mr: 'MR', issue: 'Issue', pipeline: 'Pipeline', update: 'GitLab' }
const markers = { mr: '⇄', issue: '#', pipeline: '▤', update: '·' }
const time = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
})

export function NotificationCenter({ entries, onBack, onRead, onReadAll, onOpen, onPipeline }: {
  entries: NotificationEntry[]
  onBack: () => void
  onRead: (id: string) => void
  onReadAll: () => void
  onOpen: (url: string) => void
  onPipeline: (target: PipelineReference) => void
}) {
  const [onlyUnread, setOnlyUnread] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const unread = entries.filter(entry => !entry.read)
  const visible = onlyUnread ? unread : entries

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])

  return <>
    <div className="notification-header">
      <button type="button" className="text-button" onClick={onBack}>← Voltar</button>
      <h1 ref={heading} tabIndex={-1}>Notificações</h1>
      <div className="notification-controls">
        <div className="notification-filters" aria-label="Filtrar notificações" role="group">
          <button type="button" aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>Todas</button>
          <button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>
            Não lidas <span>{unread.length}</span>
          </button>
        </div>
        <button type="button" className="text-button read-all" disabled={!unread.length} onClick={onReadAll}>
          Marcar todas como lidas
        </button>
      </div>
    </div>
    <section className="content notification-content" aria-label="Histórico de notificações">
      {visible.length ? <ol className="notification-list">
        {visible.map(entry => <li key={entry.id} className={'notice-card notice-' + entry.tone + (entry.read ? '' : ' notice-unread')}>
          <span className="notice-marker" aria-hidden="true">{markers[entry.kind]}</span>
          <div className="notice-copy">
            <div className="notice-meta">
              <span>{entry.reference?.startsWith('PR #') ? entry.kind === 'pipeline' ? 'Checks' : 'PR' : kindLabels[entry.kind]}</span>
              <time dateTime={new Date(entry.at).toISOString()}>{time.format(entry.at)}</time>
              {!entry.read && <span className="notice-unread-dot" aria-label="Não lida" />}
            </div>
            <h2>{entry.title}</h2>
            <p>{entry.detail}</p>
            {(entry.project || entry.reference) && <p className="notice-context">
              {[entry.project, entry.reference].filter(Boolean).join(' · ')}
            </p>}
            {(entry.url || entry.pipeline || !entry.read) && <div className="notice-actions">
              {entry.pipeline && <button type="button" className="notice-open" onClick={() => {
                onRead(entry.id)
                if (entry.pipeline) onPipeline(entry.pipeline)
              }}>{entry.reference?.startsWith('PR #') ? 'Ver checks' : 'Ver jobs'}</button>}
              {entry.url && <button type="button" className="notice-open" onClick={() => {
                onRead(entry.id)
                if (entry.url) onOpen(entry.url)
              }}>{notificationAction(entry.kind, entry.url)} ↗</button>}
              {!entry.read && <button type="button" className="text-button" onClick={() => onRead(entry.id)}>
                Marcar como lida
              </button>}
            </div>}
          </div>
        </li>)}
      </ol> : <div className="empty-state">
        <span className="empty-symbol" aria-hidden="true">✓</span>
        <strong>{onlyUnread ? 'Nenhuma notificação por ler' : 'Nenhuma notificação por enquanto'}</strong>
      </div>}
    </section>
  </>
}
