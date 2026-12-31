import { BRAND_LOGO_SRC } from '@/config/brand'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { applyThemeStyleToDocument } from '@/lib/theme-style'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PUBLIC_DIR = path.resolve(__dirname, '../../public')
const PUBLIC_IMAGES_DIR = path.resolve(PUBLIC_DIR, 'images')

const REMOVED_LEGACY_FILES = [
  'shadcn-admin.png',
  'logo.svg',
  'safari-pinned-tab.svg',
  'mstile-150x150.png',
  'favicon_light.svg',
  'favicon.svg',
  'favicon.png',
  'favicon_light.png',
  'preview.png',
  'logo.webp',
  'android-chrome-192x192.png',
  'android-chrome-512x512.png',
  'anime-favicon.png',
] as const

const REQUIRED_BRAND_FILES = [
  'logo-transparent-1024x1024.png',
  'favicon.ico',
  'favicon-32x32.png',
  'favicon-16x16.png',
  'apple-touch-icon.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'pwa-maskable-512x512.png',
  'admin-avatar.webp',
] as const

const PRESERVED_NON_BRAND_ASSETS = [
  'user-avatar.png',
  'anime-lace.svg',
  'anime-nav',
] as const

const ACTIVE_ANIME_NAV_ICONS = [
  'nodes.png',
  'settings.png',
  'subscription.png',
  'templates.png',
  'users.png',
] as const

describe('public/images branding assets', () => {
  it.each(REMOVED_LEGACY_FILES)('removes legacy brand image %s', (filename) => {
    expect(fs.existsSync(path.join(PUBLIC_IMAGES_DIR, filename))).toBe(false)
  })

  it.each(REQUIRED_BRAND_FILES)(
    "includes verified Panda's House asset %s",
    (filename) => {
      const target = path.join(PUBLIC_IMAGES_DIR, filename)
      expect(fs.existsSync(target)).toBe(true)
      expect(fs.statSync(target).isFile()).toBe(true)
      expect(fs.statSync(target).size).toBeGreaterThan(0)
    }
  )

  it.each(PRESERVED_NON_BRAND_ASSETS)(
    'preserves non-brand asset %s',
    (entry) => {
      expect(fs.existsSync(path.join(PUBLIC_IMAGES_DIR, entry))).toBe(true)
    }
  )

  it('keeps only the 5 active navigation icons in public/images/anime-nav/', () => {
    const entries = fs
      .readdirSync(path.join(PUBLIC_IMAGES_DIR, 'anime-nav'))
      .sort()
    expect(entries).toEqual([...ACTIVE_ANIME_NAV_ICONS])
  })

  it('leaves favicon link hrefs unchanged when applying the anime theme', () => {
    const classes = new Set<string>()
    const attrs = new Map<string, string>()
    const icons = [
      { href: '/images/favicon.ico' },
      { href: '/images/favicon-32x32.png' },
      { href: '/images/favicon-16x16.png' },
    ]
    const mockDocument = {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        classList: {
          add: (...items: string[]) => items.forEach((c) => classes.add(c)),
          remove: (...items: string[]) =>
            items.forEach((c) => classes.delete(c)),
        },
      },
      querySelectorAll: () => icons,
    }
    vi.stubGlobal('document', mockDocument)
    try {
      applyThemeStyleToDocument('anime')
      expect(attrs.get('data-theme')).toBe('anime')
      expect(classes.has('theme-anime')).toBe(true)
      expect(icons.map((i) => i.href)).toEqual([
        '/images/favicon.ico',
        '/images/favicon-32x32.png',
        '/images/favicon-16x16.png',
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('provides admin-avatar.webp as a compact valid WebP asset', () => {
    const target = path.join(PUBLIC_IMAGES_DIR, 'admin-avatar.webp')
    const data = fs.readFileSync(target)

    expect(data.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(data.subarray(8, 12).toString('ascii')).toBe('WEBP')
    expect(data.byteLength).toBeLessThan(100 * 1024)
  })

  it('uses a root-relative BRAND_LOGO_SRC that resolves to an existing public image', () => {
    expect(BRAND_LOGO_SRC).toBe('/images/logo-transparent-1024x1024.png')
    expect(BRAND_LOGO_SRC.startsWith('/')).toBe(true)
    expect(BRAND_LOGO_SRC.startsWith('./')).toBe(false)

    const target = path.join(PUBLIC_DIR, BRAND_LOGO_SRC.slice(1))
    expect(fs.existsSync(target)).toBe(true)
    expect(fs.statSync(target).isFile()).toBe(true)
    expect(fs.statSync(target).size).toBeGreaterThan(0)
  })
})
