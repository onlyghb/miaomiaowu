import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  SingboxTemplateDiagnostic,
  SingboxTemplatePreviewResult,
  SingboxTemplateValidationResult,
  StudioSection,
} from './singbox-template-types'

interface SingboxJsonPreviewProps {
  jsonText: string
  validation: SingboxTemplateValidationResult | null
  isValidating: boolean
  localParseError: string | null
  onRevalidate: () => void
  onSelectSection: (section: StudioSection) => void
}

type PreviewTab = 'source' | 'rendered'

const SECTION_LABELS: Record<string, string> = {
  outbounds: '出站分组',
  endpoints: '端点',
  route: '路由与规则集',
  dns: 'DNS',
  http_clients: 'HTTP 客户端',
  services: '服务',
  inbounds: '入站',
  root: '顶层结构',
}

function isStudioSection(section: string): section is StudioSection {
  return (
    section === 'outbounds' ||
    section === 'endpoints' ||
    section === 'route' ||
    section === 'dns' ||
    section === 'http_clients'
  )
}

interface HighlightToken {
  type: 'key' | 'string' | 'number' | 'boolean' | 'punctuation' | 'plain'
  text: string
}

const JSON_TOKEN_RE =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g

function tokenizeJsonLine(line: string): HighlightToken[] {
  const tokens: HighlightToken[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  JSON_TOKEN_RE.lastIndex = 0

  while ((match = JSON_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'plain',
        text: line.slice(lastIndex, match.index),
      })
    }
    const raw = match[0]
    if (raw.startsWith('"')) {
      if (match[2]) {
        const colonIdx = raw.lastIndexOf(':')
        tokens.push({ type: 'key', text: raw.slice(0, colonIdx) })
        tokens.push({ type: 'punctuation', text: raw.slice(colonIdx) })
      } else {
        tokens.push({ type: 'string', text: raw })
      }
    } else if (raw === 'true' || raw === 'false' || raw === 'null') {
      tokens.push({ type: 'boolean', text: raw })
    } else {
      tokens.push({ type: 'number', text: raw })
    }
    lastIndex = match.index + raw.length
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'plain', text: line.slice(lastIndex) })
  }
  return tokens
}

function tokenClassName(type: HighlightToken['type']): string {
  switch (type) {
    case 'key':
      return 'text-primary font-medium'
    case 'string':
      return 'text-teal-700 dark:text-teal-400'
    case 'number':
      return 'text-amber-700 dark:text-amber-400'
    case 'boolean':
      return 'text-violet-700 dark:text-violet-400'
    default:
      return 'text-foreground/80'
  }
}

export function SingboxJsonPreview({
  jsonText,
  validation,
  isValidating,
  localParseError,
  onRevalidate,
  onSelectSection,
}: SingboxJsonPreviewProps) {
  const [copied, setCopied] = useState(false)
  const [previewTab, setPreviewTab] = useState<PreviewTab>('source')
  const [previewResult, setPreviewResult] =
    useState<SingboxTemplatePreviewResult | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const previewSeqRef = useRef(0)

  const runPreview = useCallback(async (content: string) => {
    const seq = ++previewSeqRef.current
    setIsLoadingPreview(true)
    setPreviewError(null)
    try {
      const res = await api.post<SingboxTemplatePreviewResult>(
        '/api/admin/rule-templates/preview',
        { content }
      )
      if (seq === previewSeqRef.current) {
        setPreviewResult(res.data)
      }
    } catch {
      if (seq === previewSeqRef.current) {
        setPreviewError('无法加载渲染预览，请检查网络或管理员权限后重试')
      }
    } finally {
      if (seq === previewSeqRef.current) {
        setIsLoadingPreview(false)
      }
    }
  }, [])

  // Fetch debounced dry-run preview whenever the rendered tab is active and draft text changes
  useEffect(() => {
    if (previewTab !== 'rendered') return
    const timer = window.setTimeout(() => {
      void runPreview(jsonText)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [previewTab, jsonText, runPreview])

  const activeJsonText =
    previewTab === 'rendered' ? (previewResult?.rendered ?? '') : jsonText
  const lines = useMemo(() => activeJsonText.split('\n'), [activeJsonText])

  const effectiveValidation =
    previewTab === 'rendered' && previewResult?.validation
      ? previewResult.validation
      : validation

  const errorCount = localParseError
    ? Math.max(1, effectiveValidation?.error_count ?? 1)
    : (effectiveValidation?.error_count ?? 0)
  const deprecatedCount = effectiveValidation?.deprecated_count ?? 0
  const isClean = !localParseError && effectiveValidation?.valid === true

  const diagnostics: SingboxTemplateDiagnostic[] = useMemo(() => {
    const items: SingboxTemplateDiagnostic[] = []
    if (localParseError) {
      items.push({
        level: 'error',
        section: 'root',
        message: `JSON 语法错误: ${localParseError}`,
      })
    }
    if (effectiveValidation?.diagnostics?.length) {
      items.push(...effectiveValidation.diagnostics)
    }
    return items
  }, [localParseError, effectiveValidation])

  const handleCopy = async () => {
    if (!activeJsonText) return
    try {
      await navigator.clipboard.writeText(activeJsonText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  const handleRefresh = () => {
    if (previewTab === 'rendered') {
      void runPreview(jsonText)
    } else {
      onRevalidate()
    }
  }

  const isBusy = previewTab === 'rendered' ? isLoadingPreview : isValidating

  return (
    <section className='bg-card flex min-h-0 flex-1 flex-col border-t lg:w-[48%] lg:flex-none lg:border-t-0 lg:border-l'>
      {/* Right Pane Header */}
      <div className='bg-muted/30 flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 sm:px-5'>
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          {/* Segmented Switcher: 模板源码 / 渲染预览 */}
          <div
            role='tablist'
            aria-label='预览模式'
            className='bg-muted inline-flex rounded-lg border p-0.5'
          >
            <button
              type='button'
              role='tab'
              aria-selected={previewTab === 'source'}
              onClick={() => setPreviewTab('source')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                previewTab === 'source'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              模板源码
            </button>
            <button
              type='button'
              role='tab'
              aria-selected={previewTab === 'rendered'}
              onClick={() => {
                setPreviewTab('rendered')
                void runPreview(jsonText)
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                previewTab === 'rendered'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              渲染预览
            </button>
          </div>

          {previewTab === 'source' ? (
            isValidating ? (
              <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium'>
                <Loader2 className='size-3 animate-spin' />
                校验中...
              </span>
            ) : isClean ? (
              <span className='inline-flex items-center gap-1 rounded-md bg-teal-500/15 px-2 py-0.5 text-xs font-medium text-teal-700 dark:text-teal-300'>
                <CheckCircle2 className='size-3.5' />0 错误 · 0 弃用字段
              </span>
            ) : (
              <span className='bg-destructive/15 text-destructive inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium'>
                <AlertTriangle className='size-3.5' />
                {errorCount} 错误 · {deprecatedCount} 弃用字段
              </span>
            )
          ) : isLoadingPreview ? (
            <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium'>
              <Loader2 className='size-3 animate-spin' />
              渲染中...
            </span>
          ) : previewError ? (
            <span className='bg-destructive/15 text-destructive inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium'>
              <AlertTriangle className='size-3' />
              预览失败
            </span>
          ) : previewResult?.valid ? (
            <span className='inline-flex items-center gap-1 rounded-full bg-teal-500/15 px-2.5 py-0.5 text-[11px] font-medium text-teal-700 dark:text-teal-300'>
              已注入 {previewResult.node_count} 节点 ·{' '}
              {previewResult.outbound_count} 出站 ·{' '}
              {previewResult.endpoint_count} 端点
            </span>
          ) : (
            <span className='bg-destructive/15 text-destructive inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium'>
              <AlertTriangle className='size-3' />
              {errorCount} 错误，无法渲染
            </span>
          )}
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-8 px-2.5 text-xs'
            disabled={!activeJsonText}
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <Check className='mr-1 size-3.5 text-teal-600' />
            ) : (
              <Copy className='mr-1 size-3.5' />
            )}
            {copied ? '已复制' : '复制'}
          </Button>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-8'
            title={previewTab === 'rendered' ? '刷新渲染预览' : '重新校验'}
            aria-label={previewTab === 'rendered' ? '刷新渲染预览' : '重新校验'}
            disabled={isBusy}
            onClick={handleRefresh}
          >
            <RefreshCw className={`size-3.5 ${isBusy ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Inline Backend Diagnostics Banner */}
      {diagnostics.length > 0 && (
        <div className='bg-destructive/5 max-h-40 shrink-0 space-y-1.5 overflow-y-auto border-b px-4 py-2.5'>
          {diagnostics.map((diag, idx) => {
            const clickable = isStudioSection(diag.section)
            return (
              <button
                key={`${diag.section}-${diag.field ?? idx}-${idx}`}
                type='button'
                disabled={!clickable}
                onClick={() => {
                  if (isStudioSection(diag.section)) {
                    onSelectSection(diag.section)
                  }
                }}
                className={`flex w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                  diag.deprecated
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                    : 'border-destructive/30 bg-destructive/10 text-destructive'
                } ${clickable ? 'hover:bg-destructive/15 cursor-pointer' : 'cursor-default'}`}
              >
                <AlertTriangle className='mt-0.5 size-3.5 shrink-0' />
                <div className='min-w-0 flex-1 space-y-0.5'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <Badge
                      variant='outline'
                      className='h-4 px-1.5 py-0 text-[10px] font-medium'
                    >
                      {SECTION_LABELS[diag.section] ?? diag.section}
                    </Badge>
                    {diag.field && (
                      <code className='font-mono text-[11px] opacity-80'>
                        {diag.field}
                      </code>
                    )}
                    {diag.deprecated && (
                      <Badge
                        variant='secondary'
                        className='h-4 bg-amber-500/20 px-1.5 py-0 text-[10px] text-amber-800 dark:text-amber-200'
                      >
                        已弃用
                      </Badge>
                    )}
                  </div>
                  <p className='leading-snug'>{diag.message}</p>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Truncation Notice for Large Workspaces */}
      {previewTab === 'rendered' && previewResult?.truncated && (
        <div className='text-muted-foreground bg-muted/40 shrink-0 border-b px-4 py-1.5 text-[11px]'>
          当前工作区共有 {previewResult.total_node_count}{' '}
          个可用节点，渲染预览已安全截取前 {previewResult.node_count} 个节点。
        </div>
      )}

      {/* Syntax-Highlighted JSON Preview */}
      <div className='min-h-0 flex-1 overflow-auto p-4 sm:p-5'>
        {previewTab === 'rendered' && isLoadingPreview && !previewResult ? (
          <div className='text-muted-foreground flex h-full items-center justify-center gap-2 text-xs'>
            <Loader2 className='size-4 animate-spin' />
            正在结合工作区节点渲染 sing-box 1.14 配置...
          </div>
        ) : previewTab === 'rendered' && previewError ? (
          <div className='flex h-full flex-col items-center justify-center gap-3 text-center'>
            <p className='text-destructive text-xs'>{previewError}</p>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void runPreview(jsonText)}
            >
              重试渲染
            </Button>
          </div>
        ) : previewTab === 'rendered' &&
          previewResult &&
          !previewResult.valid ? (
          <div className='text-muted-foreground flex h-full flex-col items-center justify-center gap-1.5 text-center text-xs'>
            <AlertTriangle className='text-destructive size-5' />
            <p>模板校验未通过，请先修复上方诊断问题以查看渲染结果。</p>
          </div>
        ) : (
          <pre className='font-mono text-xs leading-relaxed'>
            <code>
              {lines.map((line, lineIdx) => (
                <div key={lineIdx} className='whitespace-pre'>
                  {tokenizeJsonLine(line).map((tok, tokIdx) => (
                    <span key={tokIdx} className={tokenClassName(tok.type)}>
                      {tok.text}
                    </span>
                  ))}
                </div>
              ))}
            </code>
          </pre>
        )}
      </div>
    </section>
  )
}
