import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import {
  BooleanSettingCard,
  type BooleanSettingCardProps,
} from './boolean-setting-card'

let lastOnCheckedChange: ((checked: boolean) => void) | undefined

vi.mock('@/components/ui/switch', () => ({
  Switch: ({
    checked,
    disabled,
    onCheckedChange,
    'aria-label': ariaLabel,
  }: {
    checked?: boolean
    disabled?: boolean
    onCheckedChange?: (checked: boolean) => void
    'aria-label'?: string
  }) => {
    lastOnCheckedChange = onCheckedChange
    return (
      <button
        type='button'
        role='switch'
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
      />
    )
  },
}))

const CA_CERT_PROPS: BooleanSettingCardProps = {
  queryKey: ['ca-cert-no-pin'],
  endpoint: '/api/admin/system-settings/ca-cert-no-pin',
  defaultEnabled: false,
  title: '正规 CA 证书节点不固定证书指纹',
  description: '避免正规 CA 证书续期后因指纹固定导致连接失败。',
  switchLabel: '启用不固定指纹',
  enabledDescription: '已开启描述',
  disabledDescription: '已关闭描述',
  extraHint: '额外提示信息',
  enabledToast: '已开启提示',
  disabledToast: '已关闭提示',
  ariaLabel: '正规 CA 证书节点不固定证书指纹',
}

const PWA_PROPS: BooleanSettingCardProps = {
  queryKey: ['pwa-setting'],
  endpoint: '/api/admin/system-settings/pwa',
  defaultEnabled: true,
  title: '安装到桌面(PWA)',
  description: '支持将面板安装到桌面或主屏幕。',
  switchLabel: '启用 PWA',
  enabledDescription: '已启用 PWA 描述',
  disabledDescription: '已关闭 PWA 描述',
  enabledToast: '已启用 PWA',
  disabledToast: '已关闭 PWA',
  ariaLabel: '启用 PWA',
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function renderCard(
  props: BooleanSettingCardProps,
  queryClient = createTestQueryClient()
) {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <BooleanSettingCard {...props} />
    </QueryClientProvider>
  )
  return { html, queryClient }
}

describe('BooleanSettingCard', () => {
  beforeEach(() => {
    lastOnCheckedChange = undefined
    vi.restoreAllMocks()
  })

  it('renders extraHint, space-y-1 wrapper, aria-label, and default-false state', () => {
    const { html } = renderCard(CA_CERT_PROPS)

    expect(html).toContain(CA_CERT_PROPS.title)
    expect(html).toContain(CA_CERT_PROPS.disabledDescription)
    expect(html).toContain(CA_CERT_PROPS.extraHint)
    expect(html).toContain('class="min-w-0 space-y-1"')
    expect(html).toContain(`aria-label="${CA_CERT_PROPS.ariaLabel}"`)
    expect(html).toContain('aria-checked="false"')
  })

  it('omits extraHint and space-y-1 wrapper when extraHint is not provided and respects default-true state', () => {
    const { html } = renderCard(PWA_PROPS)

    expect(html).toContain(PWA_PROPS.title)
    expect(html).toContain(PWA_PROPS.enabledDescription)
    expect(html).toContain('class="min-w-0"')
    expect(html).not.toContain('space-y-1')
    expect(html).toContain(`aria-label="${PWA_PROPS.ariaLabel}"`)
    expect(html).toContain('aria-checked="true"')
  })

  it('coerces API response strictly for defaultEnabled=false (only true is enabled)', async () => {
    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({ data: {} })
      .mockResolvedValueOnce({ data: { enabled: false } })
      .mockResolvedValueOnce({ data: { enabled: true } })

    const queryClient = createTestQueryClient()
    renderCard(CA_CERT_PROPS, queryClient)
    const query = queryClient
      .getQueryCache()
      .find({ queryKey: CA_CERT_PROPS.queryKey })
    expect(query).toBeDefined()

    expect(await query!.fetch()).toBe(false)
    expect(await query!.fetch()).toBe(false)
    expect(await query!.fetch()).toBe(true)
    expect(getSpy).toHaveBeenCalledWith(CA_CERT_PROPS.endpoint)
  })

  it('coerces API response permissively for defaultEnabled=true (only false is disabled)', async () => {
    const getSpy = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({ data: {} })
      .mockResolvedValueOnce({ data: { enabled: true } })
      .mockResolvedValueOnce({ data: { enabled: false } })

    const queryClient = createTestQueryClient()
    renderCard(PWA_PROPS, queryClient)
    const query = queryClient
      .getQueryCache()
      .find({ queryKey: PWA_PROPS.queryKey })
    expect(query).toBeDefined()

    expect(await query!.fetch()).toBe(true)
    expect(await query!.fetch()).toBe(true)
    expect(await query!.fetch()).toBe(false)
    expect(getSpy).toHaveBeenCalledWith(PWA_PROPS.endpoint)
  })

  it('updates cache optimistically and shows success toast on mutation success', async () => {
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({ data: {} })
    const toastSuccessSpy = vi
      .spyOn(toast, 'success')
      .mockImplementation(() => '')

    const queryClient = createTestQueryClient()
    queryClient.setQueryData(CA_CERT_PROPS.queryKey, false)
    renderCard(CA_CERT_PROPS, queryClient)

    expect(lastOnCheckedChange).toBeDefined()
    lastOnCheckedChange!(true)

    await vi.waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(CA_CERT_PROPS.endpoint, {
        enabled: true,
      })
      expect(queryClient.getQueryData(CA_CERT_PROPS.queryKey)).toBe(true)
      expect(toastSuccessSpy).toHaveBeenCalledWith(CA_CERT_PROPS.enabledToast)
    })

    lastOnCheckedChange!(false)

    await vi.waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(CA_CERT_PROPS.endpoint, {
        enabled: false,
      })
      expect(queryClient.getQueryData(CA_CERT_PROPS.queryKey)).toBe(false)
      expect(toastSuccessSpy).toHaveBeenCalledWith(CA_CERT_PROPS.disabledToast)
    })
  })

  it('displays response.data.message on mutation error and falls back to 保存失败', async () => {
    vi.spyOn(api, 'put')
      .mockRejectedValueOnce({
        response: { data: { message: '服务器拒绝修改' } },
      })
      .mockRejectedValueOnce(new Error('network error'))
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

    const queryClient = createTestQueryClient()
    queryClient.setQueryData(PWA_PROPS.queryKey, true)
    renderCard(PWA_PROPS, queryClient)

    expect(lastOnCheckedChange).toBeDefined()
    lastOnCheckedChange!(false)

    await vi.waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('服务器拒绝修改')
    })
    expect(queryClient.getQueryData(PWA_PROPS.queryKey)).toBe(true)

    lastOnCheckedChange!(false)

    await vi.waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('保存失败')
    })
  })
})
