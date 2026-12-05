import { invoke } from '@tauri-apps/api/core'
import type { NotificationPreferences } from '../domain/notifications'

export interface GitLabConnection {
  base: string
  projectIds: number[]
  groupIds: number[]
  followedLabels?: string[]
}

export interface GitHubConnection extends GitLabConnection {
  provider: 'github'
  repositories: string[]
}

export type Connection = GitLabConnection & { provider?: 'github'; repositories?: string[]; name?: string }
export const githubBase = 'https://github.com'
export const githubTokenKey = 'github:' + githubBase
export const emptyGitHub: GitHubConnection = { provider: 'github', base: githubBase, repositories: [], projectIds: [], groupIds: [] }

export interface Settings {
  connections: Connection[]
  reviewTemplate?: string
  conflictComment?: string
  pollingSeconds?: number
  notificationEvents?: NotificationPreferences
}

export const defaultConflictComment = 'Por favor, resolve o conflito'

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
    if (typeof parsed.conflictComment === 'string') settings.conflictComment = parsed.conflictComment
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

export function parseGitLabScope(input: string, base: string) {
  const instance = new URL(base)
  const prefix = instance.pathname.replace(/\/$/, '') + '/'
  return [...new Set(input.split(/[\s,]+/).filter(Boolean).map(value => {
    if (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value)

    const invalidScope = 'Informe IDs positivos ou URLs da instância GitLab configurada.'
    let url: URL
    try { url = new URL(value) } catch { throw new Error(invalidScope) }
    if (url.origin !== instance.origin || url.username || url.password || !url.pathname.startsWith(prefix))
      throw new Error(invalidScope)
    const path = decodeURIComponent(url.pathname.slice(prefix.length).replace(/\/+$/, ''))
    if (!path || path.split('/').some(segment => !/^[\w.-]+$/.test(segment) || ['.', '..', '-'].includes(segment))) {
      throw new Error('Use a URL da página inicial do projeto ou grupo.')
    }
    return path
  }))]
}

export function parseFollowedLabels(input: string) {
  return [...new Set(input.split(',').map(label => label.trim()).filter(Boolean))]
}

export function parseRepositories(input: string) {
  const names = input.toLowerCase().split(/[\s,]+/).filter(Boolean)
  if (!names.length || names.some(name => !/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/.test(name)
    || ['/..', '/.'].some(suffix => name.endsWith(suffix)))) {
    throw new Error('Informe repositórios do GitHub no formato dono/repositório.')
  }
  return [...new Set(names)]
}
