import { BRAND_LOGO_SRC } from '@/config/brand'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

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
  'anime-favicon.png',
  'anime-lace.svg',
  'anime-nav',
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
