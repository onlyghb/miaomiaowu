import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BRAND_SLUG } from '@/config/brand'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AutoBackupCard } from '@/components/system-settings/auto-backup-card'
import { EndpointsSection } from '@/components/templates/singbox-studio-sections'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SRC_DIR = path.resolve(__dirname, '..')

describe('BRAND_SLUG UI strings', () => {
  it('renders the Panda House WebDAV placeholder in AutoBackupCard', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['auto-backup-config'], {
      config: {
        enabled: true,
        interval_hours: 24,
        hour: -1,
        keep: 7,
        kind: 'webdav',
        webdav: { URL: '', Username: '', Password: '' },
        s3: {
          Endpoint: '',
          Region: '',
          Bucket: '',
          Prefix: '',
          AccessKey: '',
          SecretKey: '',
          ForcePathStyle: false,
        },
        gdrive: {
          ClientID: '',
          ClientSecret: '',
          RefreshToken: '',
          FolderID: '',
        },
      },
      last_run: '',
    })

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <AutoBackupCard />
      </QueryClientProvider>
    )

    expect(html).toContain(
      `https://dav.example.com/remote.php/dav/files/me/${BRAND_SLUG}`
    )
    expect(html).not.toContain('/me/miaomiaowu')
  })

  it('renders the Panda House hostname placeholder in sing-box EndpointsSection while keeping internal datalist IDs', () => {
    const html = renderToStaticMarkup(
      <EndpointsSection
        doc={{
          endpoints: [
            {
              type: 'tailscale',
              tag: 'ts-ep',
            },
          ],
        }}
        onChange={() => {}}
        onNavigateSection={() => {}}
      />
    )

    expect(html).toContain(`placeholder="${BRAND_SLUG}-edge"`)
    expect(html).not.toContain('placeholder="mmw-edge"')

    const src = fs.readFileSync(
      path.join(SRC_DIR, 'components/templates/singbox-studio-sections.tsx'),
      'utf-8'
    )
    expect(src).toContain('mmw-http-client-tags')
  })

  it('uses BRAND_SLUG in backup downloads, speedtest defaults, and node inspector while preserving upstream plugin URLs and storage keys', () => {
    const backupSrc = fs.readFileSync(
      path.join(SRC_DIR, 'components/backup-dialog.tsx'),
      'utf-8'
    )
    expect(backupSrc).toContain('`${BRAND_SLUG}-backup-${timestamp}.zip`')
    expect(backupSrc).not.toContain('miaomiaowu-backup-')

    const speedtestSrc = fs.readFileSync(
      path.join(SRC_DIR, 'components/speedtest-dialog.tsx'),
      'utf-8'
    )
    expect(speedtestSrc).toContain('`${BRAND_SLUG}-speedtester`')
    expect(speedtestSrc).not.toContain('mmwx-speedtester')
    expect(speedtestSrc).toContain('MMWOrg/mmwX-plugins')
    expect(speedtestSrc).toContain('mmw-speedtest-source')
    expect(speedtestSrc).toContain('mmw-speedtest-threads')

    const inspectorSrc = fs.readFileSync(
      path.join(SRC_DIR, 'components/nodes/node-inspector-sheet.tsx'),
      'utf-8'
    )
    expect(inspectorSrc).toContain('`${BRAND_SLUG}-node`')
    expect(inspectorSrc).not.toContain("placeholder='mmw-node'")
  })
})
