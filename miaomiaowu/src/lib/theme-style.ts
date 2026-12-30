import { create } from 'zustand'
import { getCookie, setCookie } from '@/lib/cookies'

type ThemeStyle = 'miaomiaowu' | 'flat' | 'anime' | 'glass'

const THEME_STYLE_COOKIE = 'mmw-theme-style'
const THEME_STYLE_MAX_AGE = 60 * 60 * 24 * 365

export const THEME_STYLE_OPTIONS: { value: ThemeStyle; label: string }[] = [
  { value: 'miaomiaowu', label: '妙妙屋' },
  { value: 'flat', label: '扁平' },
  { value: 'anime', label: '二次元' },
  { value: 'glass', label: '液态玻璃' },
]

const VALID_THEME_STYLES = new Set<ThemeStyle>([
  'miaomiaowu',
  'flat',
  'anime',
  'glass',
])

const THEME_CLASSES = ['theme-flat', 'theme-anime', 'theme-glass'] as const

function normalizeThemeStyle(raw?: string | null): ThemeStyle {
  if (raw && VALID_THEME_STYLES.has(raw as ThemeStyle)) {
    return raw as ThemeStyle
  }
  return 'miaomiaowu'
}

export function getInitialThemeStyle(): ThemeStyle {
  if (typeof document === 'undefined') return 'miaomiaowu'
  return normalizeThemeStyle(getCookie(THEME_STYLE_COOKIE))
}

export function applyThemeStyleToDocument(style: ThemeStyle): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-theme', style)
  root.classList.remove(...THEME_CLASSES)
  if (style !== 'miaomiaowu') {
    root.classList.add(`theme-${style}`)
  }

  const favicon = document.querySelector<HTMLLinkElement>("link[rel~='icon']")
  if (favicon) {
    favicon.href =
      style === 'anime' ? '/images/anime-favicon.png' : './images/favicon.ico'
  }
}

interface ThemeStyleStore {
  themeStyle: ThemeStyle
  setThemeStyle: (style: ThemeStyle) => void
}

export const useThemeStyleStore = create<ThemeStyleStore>((set) => ({
  themeStyle: getInitialThemeStyle(),
  setThemeStyle: (style: ThemeStyle) => {
    const normalized = normalizeThemeStyle(style)
    setCookie(THEME_STYLE_COOKIE, normalized, THEME_STYLE_MAX_AGE)
    applyThemeStyleToDocument(normalized)
    set({ themeStyle: normalized })
  },
}))
