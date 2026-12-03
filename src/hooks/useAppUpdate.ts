import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'

const CHECK_INTERVAL = 60 * 60 * 1000
const RELEASE_URL = 'https://github.com/jprodrigues70/fiscalzinho/releases/latest'
const usePackageManager = navigator.userAgent.includes('Linux')

export function useAppUpdate(enabled: boolean) {
  const [update, setUpdate] = useState<Update | null>(null)
  const [dismissed, setDismissed] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const current = useRef<Update | null>(null)
  const installing = useRef(false)

  useEffect(() => {
    if (!enabled) return
    let active = true
    let checking = false

    async function refresh() {
      if (checking || installing.current) return
      checking = true
      try {
        const found = await check({ timeout: 15_000 })
        if (!found) return
        if (!active || installing.current || found.version === current.current?.version) {
          await found.close()
          return
        }
        const previous = current.current
        current.current = found
        setUpdate(found)
        setError('')
        if (previous) void previous.close().catch(console.error)
        void invoke('notify_activity', {
          title: 'Fiscalzinho · Nova versão disponível',
          body: 'A versão ' + found.version + ' está pronta. Abra o Fiscalzinho para atualizar.',
          url: RELEASE_URL,
          context: 'Atualização do Fiscalzinho',
          button: 'Ver versão',
        }).catch(console.error)
      } catch (failure) {
        console.debug('Não foi possível consultar a atualização do Fiscalzinho.', failure)
      } finally {
        checking = false
      }
    }

    void refresh()
    const timer = window.setInterval(() => void refresh(), CHECK_INTERVAL)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [enabled])

  async function install() {
    if (!update || installing.current) return
    installing.current = true
    setError('')
    setProgress('Baixando atualização…')
    let total: number | undefined
    let downloaded = 0
    try {
      if (usePackageManager) {
        await openUrl(RELEASE_URL)
        return
      }
      await update.downloadAndInstall(event => {
        if (event.event === 'Started') total = event.data.contentLength
        if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          if (total) setProgress('Baixando… ' + Math.min(100, Math.floor(downloaded * 100 / total)) + '%')
        }
        if (event.event === 'Finished') setProgress('Instalando atualização…')
      })
      await relaunch()
    } catch (failure) {
      console.error('Falha ao atualizar o Fiscalzinho.', failure)
      setError('Não foi possível instalar a atualização. Tente novamente.')
    } finally {
      setProgress(null)
      installing.current = false
    }
  }

  return {
    version: update?.version,
    visible: !!update && dismissed !== update.version,
    progress,
    error,
    install,
    installLabel: usePackageManager ? 'Baixar pacote .deb' : 'Atualizar agora',
    show: () => setDismissed(''),
    dismiss: () => setDismissed(update?.version ?? ''),
  }
}
