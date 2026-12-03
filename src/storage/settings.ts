import { invoke } from '@tauri-apps/api/core'
import type { NotificationPreferences } from '../domain/notifications'

export interface GitLabConnection {
  base: string
  projectIds: number[]
  groupIds: number[]
}

export interface Settings {
  connections: GitLabConnection[]
  reviewTemplate?: string
  pollingSeconds?: number
  notificationEvents?: NotificationPreferences
}

export const defaultPollingSeconds = 300
export const minPollingSeconds = 30
// Browsers store timer delays as signed 32-bit milliseconds.
export const maxPollingSeconds = Math.floor(2_147_483_647 / 1000)

function validPollingSeconds(value?: number): value is number {
  return Number.isInteger(value) && value! >= minPollingSeconds && value! <= maxPollingSeconds
}

export function pollingDelay(settings: Settings | null) {
  const seconds = settings?.pollingSeconds
  return (validPollingSeconds(seconds) ? seconds : defaultPollingSeconds) * 1000
}

export function parsePollingSeconds(input: string) {
  const seconds = Number(input.trim())
  if (!validPollingSeconds(seconds))
    throw new Error('Informe um intervalo em segundos inteiros, a partir de 30 segundos.')
  return seconds
}

export const emptyConnection: GitLabConnection = { base: 'https://gitlab.com', projectIds: [], groupIds: [] }
const key = 'fiscalzinho.settings'

export function decodeSettings(raw: string): Settings | null {
  const parsed = JSON.parse(raw) as (Partial<GitLabConnection> & Partial<Settings>) | null
  if (Array.isArray(parsed?.connections)) {
    const settings: Settings = { connections: parsed.connections, reviewTemplate: parsed.reviewTemplate }
    if (validPollingSeconds(parsed.pollingSeconds)) settings.pollingSeconds = parsed.pollingSeconds
    if (parsed.notificationEvents && typeof parsed.notificationEvents === 'object')
      settings.notificationEvents = parsed.notificationEvents
    return settings
  }
  if (typeof parsed?.base !== 'string') return null
  const { base, projectIds = [], groupIds = [], reviewTemplate } = parsed
  return { connections: [{ base, projectIds, groupIds }], reviewTemplate }
}

export function loadSettings(): Settings | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? decodeSettings(raw) : null
  } catch {
    return null
  }
}

export async function saveSettings(settings: Settings, tokens: [base: string, token: string][]) {
  if (tokens.length) await invoke('save_tokens', { tokens })
  localStorage.setItem(key, JSON.stringify(settings))
}

export function normalizeBase(input: string): string {
  const url = new URL(input.trim())
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    || url.username || url.password || url.search || url.hash)
    throw new Error('Informe uma URL HTTPS do GitLab, sem credenciais ou parâmetros.')
  return url.origin + url.pathname.replace(/\/+$/, '')
}

export function parseIds(input: string) {
  const ids = input.split(/[\s,]+/).filter(Boolean)
  if (ids.some(id => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))))
    throw new Error('Use IDs numéricos positivos separados por vírgulas.')
  return [...new Set(ids.map(Number))]
}
