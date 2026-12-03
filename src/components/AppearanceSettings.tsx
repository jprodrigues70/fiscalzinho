import { useLayoutEffect, useState } from 'react'
import {
  colorFields, contrast, defaultAppearance, fontOptions, isHex, parseAppearance, presets, serializeAppearance,
  type Appearance, type Color, type Scheme,
} from '../domain/appearance'

export type AppearancePreview = { theme: Appearance; scheme?: Scheme }

const modes = [['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Escuro']] as const

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <div className="theme-color-row">
    <span>{label}</span>
    <input type="color" value={value} aria-label={label} onChange={event => onChange(event.target.value)} />
    <input key={value} type="text" className="theme-hex" defaultValue={value.toUpperCase()} maxLength={7}
      aria-label={label + ' em hexadecimal'} spellCheck={false}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
      }}
      onBlur={event => {
        const color = event.target.value.trim()
        if (isHex(color)) onChange(color.toLowerCase())
        else event.target.value = value.toUpperCase()
      }} />
  </div>
}

export function AppearanceSettings({ saved, system, onPreview, onSave }: {
  saved: Appearance
  system: Scheme
  onPreview: (preview: AppearancePreview | null) => void
  onSave: (theme: Appearance) => void
}) {
  const [draft, setDraft] = useState(saved)
  const [previewScheme, setPreviewScheme] = useState<Scheme>()
  const scheme = previewScheme ?? (draft.mode === 'system' ? system : draft.mode)
  const palette = draft.palettes[scheme]
  const [code, setCode] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const ratio = Math.min(contrast(palette.ink, palette.canvas), contrast(palette.ink, palette.surface))

  useLayoutEffect(() => {
    onPreview({ theme: draft, scheme: previewScheme })
    return () => onPreview(null)
  }, [draft, onPreview, previewScheme])

  function changeColor(key: Color, value: string) {
    setDraft(current => ({ ...current, palettes: {
      ...current.palettes, [scheme]: { ...current.palettes[scheme], [key]: value },
    } }))
  }

  function useCode() {
    try {
      setDraft(parseAppearance(code))
      setPreviewScheme(undefined)
      setError('')
      setFeedback('Tema importado. Salve para manter.')
    } catch {
      setError('O código é inválido. Use um tema exportado pelo Fiscalzinho.')
      setFeedback('')
    }
  }

  function save() {
    try {
      onSave(draft)
      setPreviewScheme(undefined)
      setFeedback('Aparência salva.')
      setError('')
    } catch {
      setError('Não foi possível salvar a aparência neste dispositivo.')
      setFeedback('')
    }
  }

  return <section className="appearance-settings" aria-label="Aparência do Fiscalzinho">
    <fieldset>
      <legend>Modo</legend>
      <div className="theme-segments" role="group" aria-label="Modo de cor">
        {modes.map(([mode, label]) => <button key={mode} type="button" aria-pressed={draft.mode === mode}
          onClick={() => { setDraft({ ...draft, mode }); setPreviewScheme(undefined) }}>{label}</button>)}
      </div>
    </fieldset>

    <fieldset>
      <legend>Paleta</legend>
      <div className="theme-presets" role="group" aria-label="Paletas prontas">
        {presets.map(preset => <button key={preset.name} type="button"
          aria-pressed={colorFields.every(([key]) => palette[key] === preset[scheme][key])}
          onClick={() => setDraft({ ...draft, palettes: { ...draft.palettes, [scheme]: preset[scheme] } })}>
          <span className="theme-swatches" aria-hidden="true">
            {[preset[scheme].canvas, preset[scheme].accent, preset[scheme].secondary].map((color, index) =>
              <i key={index} style={{ background: color }} />)}
          </span>
          {preset.name}
        </button>)}
      </div>
      <div className="theme-preview">
        <div><strong>Prévia ao vivo</strong><p className="hint">Revisão de alterações</p></div>
        <span className="job-status job-status-success">Sucesso</span>
        <span className="job-status job-status-warning">Atenção</span>
        <span className="job-status job-status-failed">Falha</span>
      </div>
      <div className="theme-segments" role="group" aria-label="Paleta em edição">
        {(['light', 'dark'] as const).map(value => <button type="button" key={value}
          aria-pressed={scheme === value} onClick={() => setPreviewScheme(value)}>
          {value === 'light' ? 'Editar clara' : 'Editar escura'}
        </button>)}
      </div>
      {colorFields.map(([key, label]) => <ColorField key={key} label={label} value={palette[key]}
        onChange={value => changeColor(key, value)} />)}
      <p className={'hint' + (ratio < 4.5 ? ' theme-low-contrast' : '')}>
        Contraste do texto {ratio.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}:1
        {ratio < 4.5 && ' · Baixo para texto pequeno'}
      </p>
    </fieldset>

    <fieldset className="theme-type">
      <legend>Tipografia</legend>
      <label>Fonte da interface<select value={draft.font} onChange={event => setDraft({ ...draft, font: event.target.value as Appearance['font'] })}>
        {fontOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Tamanho da interface <span className="hint">{draft.fontSize} px</span>
        <input type="range" min={12} max={17} value={draft.fontSize}
          onChange={event => setDraft({ ...draft, fontSize: Number(event.target.value) })} />
      </label>
    </fieldset>

    <details className="theme-share">
      <summary>Importar ou compartilhar tema</summary>
      <label>Código do tema<textarea rows={5} value={code} onChange={event => setCode(event.target.value)} spellCheck={false} /></label>
      <div className="theme-buttons">
        <button type="button" onClick={() => { setCode(serializeAppearance(draft)); setError(''); setFeedback('Selecione o código para compartilhar.') }}>Gerar código</button>
        <button type="button" disabled={!code.trim()} onClick={useCode}>Importar</button>
      </div>
    </details>
    <div className="theme-footer">
      {error && <p className="error" role="alert">{error}</p>}
      {feedback && <p className="hint" role="status">{feedback}</p>}
      <div className="theme-buttons">
        <button type="button" onClick={() => { setDraft(defaultAppearance); setPreviewScheme(undefined); setFeedback('Padrão restaurado na prévia. Salve para manter.'); setError('') }}>Restaurar padrão</button>
        <button type="button" className="primary" onClick={save}>Salvar aparência</button>
      </div>
    </div>
  </section>
}
