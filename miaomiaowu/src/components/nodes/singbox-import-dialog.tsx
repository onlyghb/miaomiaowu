import { useState } from 'react'
import { Download, FileJson2, Link as LinkIcon, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { type ClashProxy, type ProxyNode } from '@/lib/proxy-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { parseSingboxJsonInput, reorderSingboxConfig } from './singbox-utils'
import { type TempNode } from './types'

const SUBSCRIPTION_USER_AGENTS = [
  { value: 'sing-box', label: 'sing-box (默认)' },
  { value: 'v2ray', label: 'v2ray' },
  { value: 'custom', label: '自定义 User-Agent' },
]

interface SingboxImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingTags: string[]
  isSaving: boolean
  isFetchingSubscription: boolean
  onImportNodes: (nodes: TempNode[], tag: string) => void
  onFetchSubscription: (params: {
    url: string
    userAgent: string
    tag: string
    namePrefix: string
    fetchSkipCertVerify: boolean
    forceNodeSkipCert: boolean
    autoUpdate: boolean
    updateIntervalMinutes: number
  }) => void
}

function makeTempId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export function SingboxImportDialog({
  open,
  onOpenChange,
  existingTags,
  isSaving,
  isFetchingSubscription,
  onImportNodes,
  onFetchSubscription,
}: SingboxImportDialogProps) {
  const [tab, setTab] = useState<'singbox' | 'subscription'>('singbox')

  // Tab 1: sing-box JSON / Share URIs
  const [rawInput, setRawInput] = useState('')
  const [manualTag, setManualTag] = useState('')
  const [forceSkipCert, setForceSkipCert] = useState(false)
  const [parsing, setParsing] = useState(false)

  // Tab 2: External Subscription URL
  const [subUrl, setSubUrl] = useState('')
  const [subUserAgent, setSubUserAgent] = useState('sing-box')
  const [customUserAgent, setCustomUserAgent] = useState('')
  const [subTag, setSubTag] = useState('')
  const [namePrefix, setNamePrefix] = useState('')
  const [fetchSkipCertVerify, setFetchSkipCertVerify] = useState(false)
  const [subForceSkipCert, setSubForceSkipCert] = useState(false)
  const [autoUpdate, setAutoUpdate] = useState(false)
  const [updateIntervalMinutes, setUpdateIntervalMinutes] = useState(60)

  const handleParseAndImport = async () => {
    const trimmed = rawInput.trim()
    if (!trimmed) {
      toast.error('请输入 sing-box JSON 或节点分享链接')
      return
    }

    const finalTag = manualTag.trim() || '手动导入'
    setParsing(true)
    try {
      // 1. Try native sing-box 1.14 JSON (single outbound/endpoint, array, or full config)
      const jsonItems = parseSingboxJsonInput(trimmed, forceSkipCert)
      if (jsonItems && jsonItems.length > 0) {
        const tempNodes: TempNode[] = jsonItems.map((item) => {
          const proxyNode: ProxyNode = {
            ...(item.config as Record<string, unknown>),
            name: item.name,
            type: item.protocol,
            server: item.server,
            port: item.port,
          }
          const clashLike = {
            ...(item.config as Record<string, unknown>),
            resource_kind: item.resourceKind,
          } as unknown as ClashProxy
          return {
            id: makeTempId(),
            rawUrl: '',
            name: item.name,
            parsed: proxyNode,
            clash: clashLike,
            enabled: true,
            tag: finalTag,
          }
        })
        onImportNodes(tempNodes, finalTag)
        setRawInput('')
        return
      }

      // 2. Fall back to share URIs / base64 subscription text via backend parser
      const lines = trimmed
        .split('\n')
        .map((l) => l.trim())
        .filter(
          (l) =>
            l && !l.startsWith('#') && !l.startsWith(';') && !l.startsWith('[')
        )

      if (lines.length === 0) {
        toast.error('未检测到有效的 sing-box JSON 或分享链接')
        return
      }

      const resp = await api.post('/api/admin/nodes/parse-uris', {
        content: lines.join('\n'),
        force_node_skip_cert: forceSkipCert,
      })
      const proxies = (resp.data?.proxies ?? []) as Record<string, unknown>[]
      if (proxies.length === 0) {
        toast.error('未能解析出任何有效节点')
        return
      }

      const tempNodes: TempNode[] = proxies.map((raw) => {
        const ordered = reorderSingboxConfig(raw)
        const name =
          (typeof ordered.tag === 'string' && ordered.tag) ||
          (typeof raw.name === 'string' && raw.name) ||
          '未知节点'
        const protocol =
          (typeof ordered.type === 'string' && ordered.type) || 'unknown'
        const server =
          (typeof ordered.server === 'string' && ordered.server) || ''
        const port =
          typeof ordered.server_port === 'number'
            ? ordered.server_port
            : typeof raw.port === 'number'
              ? raw.port
              : 0
        ordered.tag = name
        const proxyNode: ProxyNode = {
          ...(ordered as Record<string, unknown>),
          name,
          type: protocol,
          server,
          port,
        }
        return {
          id: makeTempId(),
          rawUrl: '',
          name,
          parsed: proxyNode,
          clash: ordered as unknown as ClashProxy,
          enabled: true,
          tag: finalTag,
        }
      })

      onImportNodes(tempNodes, finalTag)
      setRawInput('')
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } }
      const msg =
        axiosErr.response?.data?.error ||
        (err instanceof Error ? err.message : '解析失败')
      toast.error(msg)
    } finally {
      setParsing(false)
    }
  }

  const handleSubmitSubscription = () => {
    const url = subUrl.trim()
    if (!url) {
      toast.error('请输入订阅链接')
      return
    }
    const finalUa =
      subUserAgent === 'custom' ? customUserAgent.trim() : subUserAgent
    if (subUserAgent === 'custom' && !finalUa) {
      toast.error('请输入自定义 User-Agent')
      return
    }

    onFetchSubscription({
      url,
      userAgent: finalUa,
      tag: subTag.trim(),
      namePrefix: namePrefix.trim(),
      fetchSkipCertVerify,
      forceNodeSkipCert: subForceSkipCert,
      autoUpdate,
      updateIntervalMinutes,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex max-h-[85vh] flex-col sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>导入 sing-box 节点</DialogTitle>
          <DialogDescription>
            支持 sing-box 1.14 出站 / 端点 JSON 配置、标准节点分享 URI
            以及远程订阅链接。
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as 'singbox' | 'subscription')}
          className='flex min-h-0 flex-1 flex-col'
        >
          <TabsList className='grid w-full grid-cols-2'>
            <TabsTrigger value='singbox' className='gap-1.5'>
              <FileJson2 className='size-4' />
              <span>sing-box JSON / 分享链接</span>
            </TabsTrigger>
            <TabsTrigger value='subscription' className='gap-1.5'>
              <LinkIcon className='size-4' />
              <span>订阅链接导入</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value='singbox'
            className='mt-4 flex-1 space-y-4 overflow-y-auto pr-1'
          >
            <div className='space-y-1.5'>
              <Label htmlFor='singbox-import-input' className='text-sm'>
                节点配置内容
              </Label>
              <Textarea
                id='singbox-import-input'
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                spellCheck={false}
                placeholder={`支持以下格式：
1. sing-box 1.14 outbound / endpoint JSON 对象、数组或完整配置：
{
  "type": "vless",
  "tag": "🇭🇰 HK-01-Reality",
  "server": "hk01.example.com",
  "server_port": 443,
  "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}

2. 每行一条标准分享链接：
vless://uuid@example.com:443?security=reality&sni=aws.amazon.com#HK-01
hysteria2://password@example.com:8443/?sni=example.com#JP-Hy2`}
                className='min-h-[190px] font-mono text-xs leading-relaxed'
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='singbox-import-tag' className='text-sm'>
                节点标签
              </Label>
              {existingTags.length > 0 && (
                <div className='flex flex-wrap gap-1.5'>
                  {existingTags.map((tag) => (
                    <Badge
                      key={tag}
                      variant={manualTag === tag ? 'default' : 'outline'}
                      className='cursor-pointer text-xs'
                      onClick={() => setManualTag(tag)}
                    >
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
              <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
                <Input
                  id='singbox-import-tag'
                  value={manualTag}
                  onChange={(e) => setManualTag(e.target.value)}
                  placeholder='默认：手动导入'
                  className='flex-1 text-sm'
                />
                <div className='flex shrink-0 items-center gap-2'>
                  <Switch
                    id='singbox-skip-cert'
                    checked={forceSkipCert}
                    onCheckedChange={setForceSkipCert}
                  />
                  <Label
                    htmlFor='singbox-skip-cert'
                    className='cursor-pointer text-xs whitespace-nowrap'
                  >
                    跳过 TLS 证书验证
                  </Label>
                </div>
              </div>
            </div>

            <DialogFooter className='pt-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type='button'
                disabled={!rawInput.trim() || parsing || isSaving}
                onClick={() => void handleParseAndImport()}
                className='gap-1.5'
              >
                {parsing || isSaving ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : (
                  <Download className='size-4' />
                )}
                <span>{parsing || isSaving ? '导入中...' : '解析并导入'}</span>
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent
            value='subscription'
            className='mt-4 flex-1 space-y-4 overflow-y-auto pr-1'
          >
            <div className='space-y-1.5'>
              <Label htmlFor='sub-import-url' className='text-sm'>
                订阅链接
              </Label>
              <Input
                id='sub-import-url'
                value={subUrl}
                onChange={(e) => setSubUrl(e.target.value)}
                placeholder='https://example.com/subscription'
                className='font-mono text-xs'
              />
            </div>

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='sub-ua' className='text-sm'>
                  请求 User-Agent
                </Label>
                <Select value={subUserAgent} onValueChange={setSubUserAgent}>
                  <SelectTrigger id='sub-ua'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUBSCRIPTION_USER_AGENTS.map((ua) => (
                      <SelectItem key={ua.value} value={ua.value}>
                        {ua.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {subUserAgent === 'custom' ? (
                <div className='space-y-1.5'>
                  <Label htmlFor='sub-custom-ua' className='text-sm'>
                    自定义 User-Agent
                  </Label>
                  <Input
                    id='sub-custom-ua'
                    value={customUserAgent}
                    onChange={(e) => setCustomUserAgent(e.target.value)}
                    placeholder='sing-box/1.14'
                    className='font-mono text-xs'
                  />
                </div>
              ) : (
                <div className='space-y-1.5'>
                  <Label htmlFor='sub-prefix' className='text-sm'>
                    节点名称前缀（可选）
                  </Label>
                  <Input
                    id='sub-prefix'
                    value={namePrefix}
                    onChange={(e) => setNamePrefix(e.target.value)}
                    placeholder='例如：[机场A] '
                  />
                </div>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='sub-import-tag' className='text-sm'>
                节点标签（留空自动提取）
              </Label>
              <Input
                id='sub-import-tag'
                value={subTag}
                onChange={(e) => setSubTag(e.target.value)}
                placeholder='留空则使用订阅名称或域名'
              />
            </div>

            <div className='grid grid-cols-1 gap-2.5 rounded-lg border p-3 sm:grid-cols-2'>
              <div className='flex items-center justify-between gap-2'>
                <Label
                  htmlFor='sub-fetch-skip-cert'
                  className='cursor-pointer text-xs'
                >
                  拉取订阅跳过证书校验
                </Label>
                <Switch
                  id='sub-fetch-skip-cert'
                  checked={fetchSkipCertVerify}
                  onCheckedChange={setFetchSkipCertVerify}
                />
              </div>
              <div className='flex items-center justify-between gap-2'>
                <Label
                  htmlFor='sub-node-skip-cert'
                  className='cursor-pointer text-xs'
                >
                  节点跳过 TLS 证书校验
                </Label>
                <Switch
                  id='sub-node-skip-cert'
                  checked={subForceSkipCert}
                  onCheckedChange={setSubForceSkipCert}
                />
              </div>
              <div className='flex items-center justify-between gap-2'>
                <Label
                  htmlFor='sub-auto-update'
                  className='cursor-pointer text-xs'
                >
                  开启定时自动同步
                </Label>
                <Switch
                  id='sub-auto-update'
                  checked={autoUpdate}
                  onCheckedChange={setAutoUpdate}
                />
              </div>
              {autoUpdate && (
                <div className='flex items-center gap-2'>
                  <Label
                    htmlFor='sub-interval'
                    className='text-xs whitespace-nowrap'
                  >
                    间隔(分钟)
                  </Label>
                  <Input
                    id='sub-interval'
                    type='number'
                    min={5}
                    value={updateIntervalMinutes}
                    onChange={(e) =>
                      setUpdateIntervalMinutes(
                        Math.max(5, Number(e.target.value) || 60)
                      )
                    }
                    className='h-8 w-24 font-mono text-xs'
                  />
                </div>
              )}
            </div>

            <DialogFooter className='pt-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type='button'
                disabled={!subUrl.trim() || isFetchingSubscription}
                onClick={handleSubmitSubscription}
                className='gap-1.5'
              >
                {isFetchingSubscription ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : (
                  <Download className='size-4' />
                )}
                <span>
                  {isFetchingSubscription ? '拉取中...' : '拉取并导入节点'}
                </span>
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
