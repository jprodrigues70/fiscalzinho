import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'

const CHECK_INTERVAL = 60 * 60 * 1000
export const PROJECT_URL = 'https://github.com/jprodrigues70/fiscalzinho'
export const RELEASE_URL = PROJECT_URL + '/releases/latest'
const usePackageManager = navigator.userAgent.includes('Linux')

export function useAppUpdate(enabled: boolean) {
  const [update, setUpdate] = useState<Update | null>(null)
  const [dismissed, setDismissed] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const current = useRef<Update | null>(null)
  const installing = useRef(false)
  const pendingCheck = useRef<Promise<string | null> | null>(null)
  const [manualStatus, setManualStatus] = useState('')
  const [checkingManually, setCheckingManually] = useState(false)

  const refresh = useCallback(() => {
    pendingCheck.current ??= (async () => {
      const found = await check({ timeout: 15_000 })
      if (!found) return null
      const version = found.version
      if (installing.current || version === current.current?.version) {
        await found.close()
        return version
      }
      const previous = current.current
      current.current = found
      setUpdate(found)
      setError('')
      if (previous) void previous.close().catch(console.error)
      void invoke('notify_activity', {
        title: 'Fiscalzinho · Nova versão disponível',
        body: 'A versão ' + version + ' está pronta. Abra o Fiscalzinho para atualizar.',
        url: RELEASE_URL,
        context: 'Atualização do Fiscalzinho',
        button: 'Ver versão',
      }).catch(console.error)
      return version
    })().finally(() => { pendingCheck.current = null })
    return pendingCheck.current
  }, [])

  useEffect(() => {
    if (!enabled) return
    function checkAutomatically() {
      if (installing.current) return
      void refresh().catch(failure => {
        console.debug('Não foi possível consultar a atualização do Fiscalzinho.', failure)
      })
    }

    checkAutomatically()
    const timer = window.setInterval(checkAutomatically, CHECK_INTERVAL)
    return () => window.clearInterval(timer)
  }, [enabled, refresh])

  async function checkManually() {
    if (!enabled || installing.current) return
    setCheckingManually(true)
    setManualStatus('Buscando atualizações…')
    try {
      const version = await refresh()
      if (version) {
        setDismissed('')
        setManualStatus('Versão ' + version + ' disponível.')
      } else {
        setManualStatus('Você está usando a versão mais recente.')
      }
    } catch (failure) {
      console.debug('Não foi possível consultar a atualização do Fiscalzinho.', failure)
      setManualStatus('Não foi possível buscar atualizações. Tente novamente ou consulte as versões no GitHub.')
    } finally {
      setCheckingManually(false)
    }
  }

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
    enabled,
    checkingManually,
    checkManually,
    manualStatus,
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
