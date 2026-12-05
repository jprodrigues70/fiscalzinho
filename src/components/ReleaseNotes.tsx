import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { PROJECT_URL } from '../hooks/useAppUpdate'

const bundledNotes = import.meta.glob<string>('../../release-notes/v*.md', {
  eager: true, query: '?raw', import: 'default',
})
const legacyDescription = 'Instaladores para Windows x64 e Debian, Ubuntu e Linux Mint (amd64).'

export function ReleaseNotes({ version, onOpenLink }: {
  version: string
  onOpenLink: (url: string) => Promise<void>
}) {
  const [published, setPublished] = useState<string | null>(null)
  const [loading, setLoading] = useState(isTauri)
  const [failed, setFailed] = useState(false)
  const bundled = bundledNotes[`../../release-notes/v${version}.md`]
  const notes = published && published !== legacyDescription ? published : bundled || published

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    void invoke<string | null>('release_notes').then(body => {
      if (active) setPublished(body?.trim() || null)
    }).catch(() => {
      if (active) setFailed(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  return <fieldset>
    <legend>O que mudou na v{version}</legend>
    {notes ? <div className="release-notes">{notes.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map((block, index) => {
      const lines = block.split(/\r?\n/)
      if (lines.every(line => /^[-*] /.test(line))) {
        return <ul key={index}>{lines.map((line, number) => <li key={number}>{line.slice(2)}</li>)}</ul>
      }
      return <p key={index}>{block.replace(/^#{1,6} /gm, '')}</p>
    })}</div> : <p className="hint" role="status">{loading ? 'Consultando as notas no GitHub…'
      : failed ? 'Não foi possível consultar as notas agora.' : 'Esta versão ainda não tem notas disponíveis.'}</p>}
    <button type="button" className="text-button"
      onClick={() => void onOpenLink(PROJECT_URL + '/releases/tag/' + encodeURIComponent('v' + version))}>
      Ver esta versão no GitHub ↗
    </button>
  </fieldset>
}
