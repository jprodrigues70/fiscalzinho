export const colorFields = [
  ['canvas', 'Fundo'], ['surface', 'Cartões'], ['raised', 'Controles'], ['line', 'Bordas'],
  ['ink', 'Texto'], ['muted', 'Texto secundário'], ['accent', 'Destaque'], ['secondary', 'Links e seleção'],
  ['success', 'Sucesso'], ['warning', 'Atenção'], ['danger', 'Falha'], ['info', 'Em execução'],
] as const

export type Color = typeof colorFields[number][0]
export type Palette = Record<Color, string>
export type Scheme = 'light' | 'dark'
export const fontOptions = [
  ['system', 'Fonte do sistema', '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'],
  ['serif', 'Serifada', 'Georgia, "Times New Roman", serif'],
  ['mono', 'Monoespaçada', '"Cascadia Mono", Consolas, monospace'],
] as const

export interface Appearance {
  mode: Scheme | 'system'
  palettes: Record<Scheme, Palette>
  font: typeof fontOptions[number][0]
  fontSize: number
}

export const defaultPalettes: Appearance['palettes'] = {
  dark: {
    canvas: '#15141d', surface: '#1c1b27', raised: '#242231', line: '#363345',
    ink: '#f4f1fa', muted: '#b5b0c4', accent: '#d7fa85', secondary: '#d9c9ff',
    success: '#8de4bb', warning: '#ffd18b', danger: '#ff9e9b', info: '#a9ccff',
  },
  light: {
    canvas: '#fbfafc', surface: '#ffffff', raised: '#f0edf6', line: '#d9d2e3',
    ink: '#252033', muted: '#625870', accent: '#45631c', secondary: '#684697',
    success: '#186347', warning: '#815008', danger: '#aa263e', info: '#255ca1',
  },
}

export const defaultAppearance: Appearance = { mode: 'dark', palettes: defaultPalettes, font: 'system', fontSize: 13 }

export const presets = [
  { name: 'Fiscalzinho', dark: defaultPalettes.dark, light: defaultPalettes.light },
  { name: 'Oceano', dark: { ...defaultPalettes.dark, canvas: '#101a27', surface: '#162435', raised: '#1c2e43',
    line: '#324a67', ink: '#eff6ff', muted: '#aebed3', accent: '#73ddf7', secondary: '#b7cfff' },
    light: { ...defaultPalettes.light, canvas: '#f4f9fc', surface: '#ffffff', raised: '#e8f1f8',
      line: '#cbddea', ink: '#172f43', muted: '#496177', accent: '#126687', secondary: '#344e99' } },
  { name: 'Âmbar', dark: { ...defaultPalettes.dark, canvas: '#201913', surface: '#2b2018', raised: '#36291e',
    line: '#513e2e', ink: '#fff3e4', muted: '#c9b4a2', accent: '#ffc673', secondary: '#f8acac' },
    light: { ...defaultPalettes.light, canvas: '#fff8ed', surface: '#fffdf8', raised: '#f4ecdf',
      line: '#e4d5c1', ink: '#362419', muted: '#745d4d', accent: '#8c4c12', secondary: '#964960' } },
]

export function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}

function isAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== 'object') return false
  const theme = value as Partial<Appearance>
  return (theme.mode === 'light' || theme.mode === 'dark' || theme.mode === 'system')
    && fontOptions.some(([id]) => id === theme.font)
    && typeof theme.fontSize === 'number' && Number.isInteger(theme.fontSize) && theme.fontSize >= 12 && theme.fontSize <= 17
    && (['light', 'dark'] as const).every(scheme =>
      colorFields.every(([key]) => isHex(theme.palettes?.[scheme]?.[key])))
}

export function serializeAppearance(theme: Appearance) {
  return JSON.stringify({ format: 'fiscalzinho.appearance.v1', theme }, null, 2)
}

export function parseAppearance(text: string): Appearance {
  const value = JSON.parse(text)
  if (value?.format !== 'fiscalzinho.appearance.v1' || !isAppearance(value?.theme)) {
    throw new Error('Use um tema exportado pelo Fiscalzinho com cores no formato #RRGGBB.')
  }
  const { mode, font, fontSize, palettes } = value.theme as Appearance
  const clean = (palette: Palette) => Object.fromEntries(colorFields.map(([key]) => [key, palette[key]])) as Palette
  return { mode, font, fontSize, palettes: { light: clean(palettes.light), dark: clean(palettes.dark) } }
}

export function loadAppearance() {
  try {
    const saved = localStorage.getItem('fiscalzinho.appearance')
    return saved ? parseAppearance(saved) : defaultAppearance
  } catch {
    return defaultAppearance
  }
}

export function saveAppearance(theme: Appearance) {
  localStorage.setItem('fiscalzinho.appearance', serializeAppearance(theme))
}

function luminance(color: string) {
  const channels = [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

export function contrast(a: string, b: string) {
  const levels = [luminance(a), luminance(b)]
  return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)
}

export function accentText(accent: string) {
  return contrast(accent, '#ffffff') > contrast(accent, '#14121a') ? '#ffffff' : '#14121a'
}

export function applyAppearance(root: HTMLElement, theme: Appearance, scheme: Scheme) {
  const palette = theme.palettes[scheme]
  root.dataset.scheme = scheme
  for (const [key] of colorFields) root.style.setProperty('--' + key, palette[key])
  root.style.setProperty('--accent-ink', accentText(palette.accent))
  root.style.setProperty('--font-family', fontOptions.find(([id]) => id === theme.font)![2])
  root.style.setProperty('--font-size', theme.fontSize + 'px')
}
