import { useRef, useState, type FormEvent } from 'react'
import { parseFollowedLabels, type Connection } from '../storage/settings'

export function LabelFilter({ options, selected, onChange, connections, source, onFollowedLabelsChange }: {
  options: string[]
  selected: string[]
  onChange: (labels: string[]) => void
  connections: Connection[]
  source: string
  onFollowedLabelsChange: (base: string, labels: string[]) => Promise<void>
}) {
  const drawer = useRef<HTMLDialogElement>(null)
  const [base, setBase] = useState('')
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [managing, setManaging] = useState(false)
  const [renaming, setRenaming] = useState<{ label: string; value: string } | null>(null)
  const [error, setError] = useState('')
  const connection = connections.find(item => item.base === base) ?? connections[0]
  const followed = connection.followedLabels ?? []
  const canFilterConnection = !source || connection.base === source
  const filterOptions = new Map(options.map(label => [label.toLowerCase(), label]))

  function openDrawer() {
    setBase(source || connections[0].base)
    setManaging(false)
    setRenaming(null)
    setInput('')
    setError('')
    drawer.current?.showModal()
  }

  async function updateLabels(labels: string[]) {
    setSaving(true)
    setError('')
    try {
      await onFollowedLabelsChange(connection.base, labels)
      return true
    } catch {
      setError('Não foi possível salvar as labels desta conexão.')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function addLabels(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const known = new Set(followed.map(label => label.toLowerCase()))
    const additions = parseFollowedLabels(input).filter(label => {
      const key = label.toLowerCase()
      if (known.has(key)) return false
      known.add(key)
      return true
    })
    if (!additions.length) {
      setError('Informe pelo menos uma label que ainda não é acompanhada.')
      return
    }
    if (await updateLabels([...followed, ...additions])) setInput('')
  }

  async function renameLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!renaming) return
    const name = renaming.value.trim()
    if (!name || name.includes(',')) {
      setError('Informe um único nome de label, sem vírgulas.')
      return
    }
    if (followed.some(label => label !== renaming.label && label.toLowerCase() === name.toLowerCase())) {
      setError('Esta conexão já acompanha essa label.')
      return
    }
    if (await updateLabels(followed.map(label => label === renaming.label ? name : label))) setRenaming(null)
  }

  return <div className="label-filter">
    <button type="button" className={selected.length ? 'has-selection' : undefined}
      aria-label={selected.length ? `Opções (${selected.length} labels filtradas)` : 'Opções'}
      aria-haspopup="dialog" title="Opções" onClick={openDrawer}>
      <span aria-hidden="true">⋯</span>
    </button>
    <dialog ref={drawer} className="label-drawer" aria-labelledby="label-drawer-title"
      onClick={event => {
        if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left)
          event.currentTarget.close()
      }}>
      <header className="label-drawer-header">
        <h2 id="label-drawer-title">Opções</h2>
        <button type="button" className="icon" aria-label="Fechar opções" autoFocus
          onClick={() => drawer.current?.close()}>×</button>
      </header>
      <div className="label-drawer-body">
        <section aria-labelledby="followed-labels-title">
          <h3 id="followed-labels-title">Labels</h3>
          {connections.length > 1 ? <label className="label-drawer-field">Conexão
            <select value={connection.base} disabled={saving} onChange={event => {
              setBase(event.target.value)
              setRenaming(null)
              setInput('')
              setError('')
            }}>
              {connections.map(item => <option key={item.base} value={item.base}>
                {item.name || item.base.replace(/^https?:\/\//, '')}
              </option>)}
            </select>
          </label> : <p className="hint">{connection.name || connection.base.replace(/^https?:\/\//, '')}</p>}
          <form onSubmit={addLabels}>
            <label htmlFor="label-drawer-input">Labels para acompanhar</label>
            <div className="label-drawer-add">
              <input id="label-drawer-input" value={input} disabled={saving}
                placeholder="Separe por vírgulas" onChange={event => { setInput(event.target.value); setError('') }} />
              <button className="primary" type="submit" disabled={saving || !input.trim()}>Adicionar</button>
            </div>
          </form>
          {error && <p className="error" role="alert">{error}</p>}
          {followed.length ? <>
            <div className="label-drawer-list-heading">
              <p className="hint">{canFilterConnection
                ? 'Marque as labels para filtrar o painel.'
                : 'Selecione esta conexão no painel para usar suas labels no filtro.'}</p>
              <button type="button" className="icon" aria-pressed={managing} aria-label="Editar labels seguidas"
                title="Editar labels seguidas" disabled={saving} onClick={() => {
                  setManaging(!managing)
                  setRenaming(null)
                  setError('')
                }}>⚙</button>
            </div>
            <ul className="label-drawer-list" aria-label="Labels seguidas">
              {followed.map(label => {
                if (managing && renaming?.label === label) return <li key={label}>
                  <form className="label-drawer-rename" onSubmit={renameLabel}>
                    <label>Nome da label<input value={renaming.value} autoFocus disabled={saving}
                      onChange={event => { setRenaming({ label, value: event.target.value }); setError('') }} /></label>
                    <div className="label-drawer-actions">
                      <button type="button" disabled={saving} onClick={() => { setRenaming(null); setError('') }}>Cancelar</button>
                      <button type="submit" className="primary" disabled={saving || !renaming.value.trim()}>Salvar</button>
                    </div>
                  </form>
                </li>
                const option = filterOptions.get(label.toLowerCase())
                return <li key={label}>
                  <label>
                    <input type="checkbox" disabled={!canFilterConnection || !option}
                      checked={canFilterConnection && !!option && selected.includes(option)}
                      onChange={event => {
                        if (!option) return
                        onChange(event.target.checked
                          ? [...selected, option] : selected.filter(value => value !== option))
                      }} />
                    <span>{label}</span>
                  </label>
                  {managing && <div className="label-drawer-actions">
                    <button type="button" className="icon label-action" disabled={saving}
                      aria-label={'Renomear ' + label} data-tooltip="Renomear"
                      onClick={() => { setRenaming({ label, value: label }); setError('') }}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                        strokeLinecap="round" strokeLinejoin="round">
                        <path d="m13.5 6.5 4 4M4 20l1-5L16 4a2.8 2.8 0 0 1 4 4L9 19l-5 1Z" />
                      </svg>
                    </button>
                    <button type="button" className="icon label-action" disabled={saving}
                      aria-label={'Remover ' + label + ' das labels seguidas'} data-tooltip="Remover"
                      onClick={() => void updateLabels(followed.filter(value => value !== label))}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                        strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5" />
                      </svg>
                    </button>
                  </div>}
                </li>
              })}
            </ul>
          </> : <p className="hint">Nenhuma label seguida nesta conexão.</p>}
          {!!selected.length && <button type="button" onClick={() => onChange([])}>Limpar filtro</button>}
        </section>
      </div>
    </dialog>
  </div>
}
