import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  Code2,
  Loader2,
  Save,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useGuardedDialogClose } from '@/hooks/use-guarded-dialog-close'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'
import { SingboxJsonPreview } from './singbox-json-preview'
import {
  ExperimentalSection,
  InboundsSection,
  LogSection,
  ServicesSection,
} from './singbox-studio-extra-sections'
import {
  DnsSection,
  EndpointsSection,
  HttpClientsSection,
  OutboundsSection,
  RouteSection,
} from './singbox-studio-sections'
import {
  SINGBOX_V114_PRESETS,
  type SingboxTemplateDoc,
  type SingboxTemplateValidationResult,
  type StudioSection,
  parseSingboxTemplateDoc,
  serializeSingboxTemplateDoc,
} from './singbox-template-types'

interface SingboxTemplateStudioDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  filename: string
  initialContent: string
  isSaving: boolean
  externalValidation?: SingboxTemplateValidationResult | null
  onFilenameChange?: (name: string) => void
  onOpenChange: (open: boolean) => void
  onSave: (name: string, content: string) => void
}

const SECTION_TABS: Array<{ id: StudioSection; label: string }> = [
  { id: 'outbounds', label: '出站分组' },
  { id: 'inbounds', label: '入站' },
  { id: 'endpoints', label: '端点' },
  { id: 'route', label: '路由与规则集' },
  { id: 'dns', label: 'DNS' },
  { id: 'http_clients', label: 'HTTP 客户端' },
  { id: 'log', label: '日志' },
  { id: 'services', label: '服务' },
  { id: 'experimental', label: '实验性' },
]

export function SingboxTemplateStudioDialog({
  open,
  mode,
  filename,
  initialContent,
  isSaving,
  externalValidation,
  onFilenameChange,
  onOpenChange,
  onSave,
}: SingboxTemplateStudioDialogProps) {
  const [editorMode, setEditorMode] = useState<'visual' | 'json'>('visual')
  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('editor')
  const [activeSection, setActiveSection] = useState<StudioSection>('outbounds')
  const [rawText, setRawText] = useState(initialContent)
  const [doc, setDoc] = useState<SingboxTemplateDoc | null>(() => {
    return parseSingboxTemplateDoc(initialContent).doc
  })
  const [localParseError, setLocalParseError] = useState<string | null>(() => {
    return parseSingboxTemplateDoc(initialContent).error
  })
  const [validation, setValidation] =
    useState<SingboxTemplateValidationResult | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [baselineFilename, setBaselineFilename] = useState(filename)
  const [baselineContent, setBaselineContent] = useState(initialContent)

  const validateSeqRef = useRef(0)
  const wasOpenRef = useRef(false)

  // Reset state whenever dialog opens (without resetting on filename edits during create mode)
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      setBaselineFilename(filename)
      setBaselineContent(initialContent)
      setRawText(initialContent)
      const parsed = parseSingboxTemplateDoc(initialContent)
      setDoc(parsed.doc)
      setLocalParseError(parsed.error)
      setEditorMode(parsed.doc ? 'visual' : 'json')
      setMobilePane('editor')
      setActiveSection('outbounds')
      setValidation(null)
    }
  }, [open, initialContent, filename, mode])

  // Apply external validation diagnostics returned from a failed save attempt
  useEffect(() => {
    if (externalValidation) {
      setValidation(externalValidation)
    }
  }, [externalValidation])

  const runBackendValidation = useCallback(async (content: string) => {
    const seq = ++validateSeqRef.current
    setIsValidating(true)
    try {
      const res = await api.post<SingboxTemplateValidationResult>(
        '/api/admin/rule-templates/validate',
        { content }
      )
      if (seq === validateSeqRef.current) {
        setValidation(res.data)
      }
    } catch {
      // Keep previous validation state if network/server fails transiently
    } finally {
      if (seq === validateSeqRef.current) {
        setIsValidating(false)
      }
    }
  }, [])

  // Debounced live backend validation whenever template content changes
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      void runBackendValidation(rawText)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [open, rawText, runBackendValidation])

  // Lossless visual update: spreads existing doc so unknown keys (experimental, services, inbounds, log, etc.) remain intact
  const handleDocChange = useCallback(
    (updater: (prev: SingboxTemplateDoc) => SingboxTemplateDoc) => {
      setDoc((prev) => {
        const base = prev ?? {}
        const next = updater(base)
        setRawText(serializeSingboxTemplateDoc(next))
        setLocalParseError(null)
        return next
      })
    },
    []
  )

  const handleRawTextChange = (nextText: string) => {
    setRawText(nextText)
    const parsed = parseSingboxTemplateDoc(nextText)
    setLocalParseError(parsed.error)
    if (parsed.doc) {
      setDoc(parsed.doc)
    }
  }

  const handleLoadPreset = (presetDoc: SingboxTemplateDoc) => {
    const cloned = JSON.parse(JSON.stringify(presetDoc)) as SingboxTemplateDoc
    const serialized = serializeSingboxTemplateDoc(cloned)
    setDoc(cloned)
    setRawText(serialized)
    setLocalParseError(null)
    setEditorMode('visual')
  }

  const sectionErrorCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const d of validation?.diagnostics ?? []) {
      if (d.level === 'error') {
        counts[d.section] = (counts[d.section] ?? 0) + 1
      }
    }
    return counts
  }, [validation])

  const isValid = !localParseError && validation?.valid === true
  const totalErrors = localParseError
    ? Math.max(1, validation?.error_count ?? 1)
    : (validation?.error_count ?? 0)

  const isDirty = rawText !== baselineContent || filename !== baselineFilename

  const {
    confirmDiscardOpen,
    requestClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
    isDirty,
    isPending: isSaving,
  })

  const canSave =
    !isSaving &&
    !localParseError &&
    Boolean(filename.trim()) &&
    (validation === null || validation.valid)

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          showCloseButton={false}
          className='flex h-[min(90vh,760px)] w-[min(96vw,1200px)] max-w-[1200px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1200px]'
        >
          {/* Top Dialog Header Bar */}
          <header className='bg-card flex shrink-0 flex-col gap-2.5 border-b px-4 py-3 sm:px-6 lg:h-16 lg:flex-row lg:items-center lg:justify-between lg:gap-3 lg:py-0'>
            <div className='flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3'>
              <div className='bg-primary/15 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg'>
                <Code2 className='size-5' />
              </div>
              <div className='min-w-0 flex-1'>
                <div className='flex min-w-0 items-center gap-2'>
                  {mode === 'create' ? (
                    <>
                      <DialogTitle className='sr-only'>
                        新建 sing-box 1.14 模板
                      </DialogTitle>
                      <Input
                        aria-label='模板文件名'
                        value={filename}
                        onChange={(e) => onFilenameChange?.(e.target.value)}
                        placeholder='singbox_v114_custom.json'
                        className='h-8 min-w-0 flex-1 font-mono text-sm font-semibold lg:h-7 lg:w-64 lg:flex-none'
                      />
                    </>
                  ) : (
                    <DialogTitle className='truncate text-base font-semibold tracking-tight'>
                      {filename}
                    </DialogTitle>
                  )}
                  {isDirty && (
                    <span className='bg-primary/10 text-primary border-primary/25 inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium'>
                      未保存
                    </span>
                  )}
                </div>
                <DialogDescription className='text-muted-foreground truncate text-xs'>
                  编辑模板配置 · sing-box 1.14 架构
                </DialogDescription>
              </div>
            </div>

            <div className='flex shrink-0 items-center justify-between gap-2 lg:justify-end lg:gap-2.5'>
              {/* Header Validation Status Badge */}
              {isValidating ? (
                <span className='bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium'>
                  <Loader2 className='size-3.5 animate-spin' />
                  正在校验 1.14 Schema
                </span>
              ) : isValid ? (
                <span className='bg-secondary text-secondary-foreground inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium'>
                  <ShieldCheck className='size-3.5 text-teal-600 dark:text-teal-400' />
                  已通过 1.14 校验
                </span>
              ) : (
                <span className='bg-destructive/10 text-destructive border-destructive/30 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium'>
                  <AlertTriangle className='size-3.5' />
                  发现 {totalErrors} 处问题
                </span>
              )}

              <div className='flex shrink-0 items-center gap-2'>
                <Button
                  type='button'
                  size='sm'
                  disabled={!canSave}
                  onClick={() => onSave(filename.trim(), rawText)}
                >
                  {isSaving ? (
                    <Loader2 className='mr-1.5 size-4 animate-spin' />
                  ) : (
                    <Save className='mr-1.5 size-4' />
                  )}
                  {mode === 'create' ? '创建' : '保存'}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={requestClose}
                >
                  关闭
                </Button>
              </div>
            </div>
          </header>

          {/* Mobile Pane Switcher (below lg) */}
          <div className='bg-muted/30 flex shrink-0 items-center border-b px-4 py-2 lg:hidden'>
            <div
              role='tablist'
              aria-label='模板编辑与预览切换'
              className='bg-muted grid w-full grid-cols-2 rounded-lg border p-0.5'
            >
              <button
                type='button'
                role='tab'
                aria-selected={mobilePane === 'editor'}
                onClick={() => setMobilePane('editor')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                  mobilePane === 'editor'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                编辑配置
              </button>
              <button
                type='button'
                role='tab'
                aria-selected={mobilePane === 'preview'}
                onClick={() => setMobilePane('preview')}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                  mobilePane === 'preview'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span>JSON 预览</span>
                {totalErrors > 0 ? (
                  <span className='bg-destructive text-destructive-foreground inline-flex size-4 items-center justify-center rounded-full text-[10px] font-semibold'>
                    {totalErrors}
                  </span>
                ) : null}
              </button>
            </div>
          </div>

          {/* Main Two-Column Split Body */}
          <div className='flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row'>
            {/* Left Pane (52% width): Visual Template Studio */}
            <section
              className={cn(
                'bg-background flex min-h-0 flex-1 flex-col lg:flex lg:w-[52%] lg:flex-none',
                mobilePane !== 'editor' && 'hidden'
              )}
            >
              {/* Segmented Mode Switch + Preset Dropdown */}
              <div className='flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3 sm:px-6'>
                <div className='bg-muted inline-flex rounded-lg border p-1'>
                  <button
                    type='button'
                    disabled={Boolean(localParseError)}
                    onClick={() => setEditorMode('visual')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-all ${
                      editorMode === 'visual'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    } ${localParseError ? 'cursor-not-allowed opacity-50' : ''}`}
                  >
                    可视化工作室
                  </button>
                  <button
                    type='button'
                    onClick={() => setEditorMode('json')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-all ${
                      editorMode === 'json'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    JSON 源码
                  </button>
                </div>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-8 text-xs'
                    >
                      <SlidersHorizontal className='mr-1.5 size-3.5' />
                      载入 1.14 预设
                      <ChevronDown className='ml-1 size-3.5 opacity-70' />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align='end' className='w-64'>
                    <DropdownMenuLabel className='text-xs'>
                      sing-box v1.14 预设模板
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {SINGBOX_V114_PRESETS.map((preset) => (
                      <DropdownMenuItem
                        key={preset.id}
                        onClick={() => handleLoadPreset(preset.doc)}
                        className='flex flex-col items-start gap-0.5 py-2'
                      >
                        <span className='text-xs font-medium'>
                          {preset.label}
                        </span>
                        <span className='text-muted-foreground text-[11px]'>
                          {preset.description}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {editorMode === 'visual' && doc ? (
                <>
                  {/* Five Horizontal Section Tabs */}
                  <nav
                    aria-label='模板配置分类'
                    className='flex shrink-0 items-center gap-4 overflow-x-auto border-b px-5 sm:gap-6 sm:px-6'
                  >
                    {SECTION_TABS.map((tab) => {
                      const isActive = activeSection === tab.id
                      const errCount = sectionErrorCounts[tab.id] ?? 0
                      return (
                        <button
                          key={tab.id}
                          type='button'
                          onClick={() => setActiveSection(tab.id)}
                          className={`relative flex shrink-0 items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition-colors sm:text-sm ${
                            isActive
                              ? 'border-primary text-primary'
                              : 'text-muted-foreground hover:text-foreground border-transparent'
                          }`}
                        >
                          <span>{tab.label}</span>
                          {errCount > 0 && (
                            <span className='bg-destructive text-destructive-foreground inline-flex size-4 items-center justify-center rounded-full text-[10px] font-semibold'>
                              {errCount}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </nav>

                  {/* Scrollable Section Body */}
                  <div className='min-h-0 flex-1 overflow-y-auto p-5 sm:p-6'>
                    {activeSection === 'outbounds' && (
                      <OutboundsSection
                        doc={doc}
                        onChange={handleDocChange}
                        onNavigateSection={setActiveSection}
                      />
                    )}
                    {activeSection === 'inbounds' && (
                      <InboundsSection doc={doc} onChange={handleDocChange} />
                    )}
                    {activeSection === 'endpoints' && (
                      <EndpointsSection
                        doc={doc}
                        onChange={handleDocChange}
                        onNavigateSection={setActiveSection}
                      />
                    )}
                    {activeSection === 'route' && (
                      <RouteSection
                        doc={doc}
                        onChange={handleDocChange}
                        onNavigateSection={setActiveSection}
                      />
                    )}
                    {activeSection === 'dns' && (
                      <DnsSection
                        doc={doc}
                        onChange={handleDocChange}
                        onNavigateSection={setActiveSection}
                      />
                    )}
                    {activeSection === 'http_clients' && (
                      <HttpClientsSection
                        doc={doc}
                        onChange={handleDocChange}
                        onNavigateSection={setActiveSection}
                      />
                    )}
                    {activeSection === 'log' && (
                      <LogSection doc={doc} onChange={handleDocChange} />
                    )}
                    {activeSection === 'services' && (
                      <ServicesSection doc={doc} onChange={handleDocChange} />
                    )}
                    {activeSection === 'experimental' && (
                      <ExperimentalSection
                        doc={doc}
                        onChange={handleDocChange}
                      />
                    )}
                  </div>
                </>
              ) : (
                /* Raw JSON Source Editor */
                <div className='flex min-h-0 flex-1 flex-col gap-2 border-t p-5 sm:p-6'>
                  <div className='flex items-center justify-between text-xs'>
                    <span className='text-muted-foreground'>
                      直接编辑完整
                      JSON（支持注释与末尾逗号，未知顶层字段将原样保留）
                    </span>
                    {doc && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 px-2 text-xs'
                        onClick={() =>
                          setRawText(serializeSingboxTemplateDoc(doc))
                        }
                      >
                        格式化
                      </Button>
                    )}
                  </div>
                  <Textarea
                    value={rawText}
                    onChange={(e) => handleRawTextChange(e.target.value)}
                    className='min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed'
                    spellCheck={false}
                  />
                </div>
              )}
            </section>

            {/* Right Pane (48% width): Live Schema-Validated JSON Preview */}
            <SingboxJsonPreview
              className={cn(
                'border-t-0 lg:border-l',
                mobilePane !== 'preview' && 'hidden lg:flex'
              )}
              jsonText={rawText}
              validation={validation}
              isValidating={isValidating}
              localParseError={localParseError}
              onRevalidate={() => void runBackendValidation(rawText)}
              onSelectSection={(section) => {
                if (!localParseError && doc) {
                  setEditorMode('visual')
                  setActiveSection(section)
                  setMobilePane('editor')
                }
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

      <UnsavedChangesAlertDialog
        open={confirmDiscardOpen}
        onCancel={handleCancelDiscard}
        onDiscard={handleConfirmDiscard}
      />
    </>
  )
}
