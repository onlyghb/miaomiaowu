import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  SingboxTemplateDiagnostic,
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

  const lines = useMemo(() => jsonText.split('\n'), [jsonText])

  const errorCount = localParseError
    ? Math.max(1, validation?.error_count ?? 1)
    : (validation?.error_count ?? 0)
  const deprecatedCount = validation?.deprecated_count ?? 0
  const isClean = !localParseError && validation?.valid === true

  const diagnostics: SingboxTemplateDiagnostic[] = useMemo(() => {
    const items: SingboxTemplateDiagnostic[] = []
    if (localParseError) {
      items.push({
        level: 'error',
        section: 'root',
        message: `JSON 语法错误: ${localParseError}`,
      })
    }
    if (validation?.diagnostics?.length) {
      items.push(...validation.diagnostics)
    }
    return items
  }, [localParseError, validation])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  return (
    <section className='bg-card flex min-h-0 flex-1 flex-col border-t lg:w-[48%] lg:flex-none lg:border-t-0 lg:border-l'>
      {/* Right Pane Header */}
      <div className='bg-muted/30 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4 sm:px-5'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <h2 className='text-sm font-semibold whitespace-nowrap'>
            实时 JSON 预览
          </h2>
          {isValidating ? (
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
          )}
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-8 px-2.5 text-xs'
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
            title='重新校验'
            disabled={isValidating}
            onClick={onRevalidate}
          >
            <RefreshCw
              className={`size-3.5 ${isValidating ? 'animate-spin' : ''}`}
            />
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

      {/* Syntax-Highlighted JSON Preview */}
      <div className='min-h-0 flex-1 overflow-auto p-4 sm:p-5'>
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
      </div>
    </section>
  )
}
