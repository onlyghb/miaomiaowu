import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  getApiErrorMessage,
  handleServerError,
} from '@/lib/handle-server-error'
import { type JsonTokenType, tokenizeJson } from '@/lib/json-highlight'
import { cn } from '@/lib/utils'
import {
  type DialogCloseGuardState,
  useGuardedDialogClose,
} from '@/hooks/use-guarded-dialog-close'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  type ConfigEditorDraft,
  type SubscriptionDeliveryMode,
  classifySubscriptionDeliveryMode,
  formatJsonConfigContent,
  isJsonConfigFile,
  resolveConfigEditorState,
  validateConfigEditorContent,
} from '@/components/subscription/subscription-dialog-guards'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

export type SubscriptionConfigDialogTarget = {
  id: number
  name: string
  filename: string
  raw_output?: boolean
  all_nodes?: boolean
  selected_tags?: string[]
  selected_node_ids?: number[]
  template_filename?: string
}

type PreviewFormat = 'sing-box' | 'clash' | 'surge'

const PREVIEW_FORMATS: Array<{ value: PreviewFormat; label: string }> = [
  { value: 'sing-box', label: 'sing-box JSON' },
  { value: 'clash', label: 'Clash / Mihomo' },
  { value: 'surge', label: 'Surge' },
]

function jsonTokenClassName(type: JsonTokenType): string {
  switch (type) {
    case 'key':
      return 'text-primary font-medium'
    case 'string':
      return 'text-teal-700 dark:text-teal-400'
    case 'number':
      return 'text-amber-700 dark:text-amber-400'
    case 'boolean':
    case 'null':
      return 'text-violet-700 dark:text-violet-400'
    default:
      return 'text-foreground/80'
  }
}

type ConfigContentResponse = {
  content: string
  mode?: SubscriptionDeliveryMode
  read_only?: boolean
  format?: string
  raw_output?: boolean
}

type SubscriptionConfigDialogProps = {
  file: SubscriptionConfigDialogTarget | null
  onOpenChange: (open: boolean) => void
  onEditRules?: () => void
}

export function SubscriptionConfigDialog({
  file,
  onOpenChange,
  onEditRules,
}: SubscriptionConfigDialogProps) {
  const open = Boolean(file)
  const filename = file?.filename ?? ''
  const initialMode: SubscriptionDeliveryMode = file
    ? classifySubscriptionDeliveryMode(file)
    : 'static'
  const [previewFormat, setPreviewFormat] = useState<PreviewFormat>('sing-box')
  const [copied, setCopied] = useState(false)

  const {
    confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
  })

  const queryFormat = initialMode === 'dynamic' ? previewFormat : ''
  const { data, error, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-subscribe-file-content', filename, queryFormat],
    queryFn: async () => {
      if (!filename) return { content: '' } as ConfigContentResponse
      const params = queryFormat ? { format: queryFormat } : undefined
      const response = await api.get(
        `/api/admin/subscribe-files/${encodeURIComponent(filename)}/content`,
        { params }
      )
      return response.data as ConfigContentResponse
    },
    enabled: open && Boolean(filename),
    retry: false,
  })

  const effectiveMode: SubscriptionDeliveryMode = data?.mode ?? initialMode
  const isDynamic = effectiveMode === 'dynamic' || Boolean(data?.read_only)
  const isRaw =
    !isDynamic && (effectiveMode === 'raw' || Boolean(data?.raw_output))
  const previewContent = data?.content ?? ''
  const previewLines = useMemo(
    () => (previewContent ? previewContent.split('\n') : []),
    [previewContent]
  )
  const previewLineCount = previewLines.length

  const dynamicErrorMessage = getApiErrorMessage(
    error,
    '生成该格式的动态订阅预览失败，请检查节点或模板配置后重试。'
  )
  const readErrorMessage = getApiErrorMessage(
    error,
    '该订阅文件尚未生成在磁盘上，或读取过程中出现错误。'
  )

  const handleCopyPreview = async () => {
    if (!previewContent) return
    try {
      await navigator.clipboard.writeText(previewContent)
      setCopied(true)
      toast.success('已复制配置内容')
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('复制失败，请手动选择复制')
    }
  }

  const handleEditRulesClick = () => {
    forceClose()
    onEditRules?.()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='flex h-[min(88vh,740px)] max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl'>
          <DialogHeader className='shrink-0 border-b px-5 py-4 pr-12 text-start sm:px-6 sm:pr-12'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <DialogTitle className='max-w-full min-w-0 truncate'>
                {isDynamic ? '查看实时配置' : '查看 / 编辑配置'}
                {file ? ` · ${file.name}` : ''}
              </DialogTitle>
              {file ? (
                <Badge
                  variant='outline'
                  className='max-w-full shrink-0 font-mono text-xs'
                >
                  <span className='truncate'>{file.filename}</span>
                </Badge>
              ) : null}
              {file && isDynamic ? (
                <Badge variant='secondary' className='shrink-0 text-xs'>
                  动态生成
                </Badge>
              ) : null}
              {file && isRaw ? (
                <Badge variant='outline' className='shrink-0 text-xs'>
                  原始输出
                </Badge>
              ) : null}
            </div>
            <DialogDescription>
              {isDynamic
                ? '该订阅由数据库节点与模板实时生成，客户端拉取时不会读取磁盘文件。'
                : isRaw
                  ? '当前为原始输出模式：直接编辑磁盘文件原始内容，保存时跳过 JSON/YAML 格式校验，客户端将原样接收。'
                  : '直接查看或修改订阅文件内容（支持 sing-box JSON 与 YAML 格式，保存时自动校验）。'}
            </DialogDescription>
          </DialogHeader>

          {isDynamic ? (
            <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
              <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-4 sm:px-6'>
                <div className='flex shrink-0 items-center gap-2 rounded-lg border border-amber-300/80 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200'>
                  <Info className='size-4 shrink-0 text-amber-700 dark:text-amber-400' />
                  <span>
                    当前为动态订阅（实时只读预览）。如需调整节点或模板，请点击下方「编辑订阅规则」。
                  </span>
                </div>

                <div className='flex shrink-0 flex-wrap items-center justify-between gap-2'>
                  <div
                    role='tablist'
                    aria-label='客户端预览格式'
                    className='bg-muted/70 inline-flex items-center rounded-lg border p-0.5'
                  >
                    {PREVIEW_FORMATS.map((item) => {
                      const active = previewFormat === item.value
                      return (
                        <button
                          key={item.value}
                          type='button'
                          role='tab'
                          aria-selected={active}
                          onClick={() => {
                            setCopied(false)
                            setPreviewFormat(item.value)
                          }}
                          className={cn(
                            'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                            active
                              ? 'bg-background text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {item.label}
                        </button>
                      )
                    })}
                  </div>

                  <div className='flex flex-wrap items-center gap-1.5 text-xs'>
                    {!isPending && !isError ? (
                      <span className='text-muted-foreground mr-1'>
                        {previewLineCount} 行 ·{' '}
                        {previewContent.length.toLocaleString()} 字符
                      </span>
                    ) : null}
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-7 px-2 text-xs'
                      disabled={isFetching}
                      onClick={() => void refetch()}
                    >
                      <RefreshCw
                        className={cn(
                          'mr-1.5 size-3.5',
                          isFetching && 'animate-spin'
                        )}
                      />
                      刷新预览
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-7 px-2 text-xs'
                      disabled={isPending || isError || !previewContent}
                      onClick={() => void handleCopyPreview()}
                    >
                      {copied ? (
                        <>
                          <Check className='mr-1.5 size-3.5' />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className='mr-1.5 size-3.5' />
                          复制内容
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                {isPending ? (
                  <div className='min-h-0 flex-1'>
                    <Skeleton className='h-full w-full rounded-lg' />
                  </div>
                ) : isError ? (
                  <div className='min-h-0 flex-1 overflow-y-auto'>
                    <Alert variant='destructive' role='alert'>
                      <AlertCircle />
                      <AlertTitle>无法生成实时预览</AlertTitle>
                      <AlertDescription className='mt-2 flex flex-wrap items-center justify-between gap-2'>
                        <span className='break-words'>
                          {dynamicErrorMessage}
                        </span>
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          disabled={isFetching}
                          onClick={() => void refetch()}
                        >
                          <RefreshCw
                            className={cn(
                              'mr-1.5 size-3.5',
                              isFetching && 'animate-spin'
                            )}
                          />
                          重试
                        </Button>
                      </AlertDescription>
                    </Alert>
                  </div>
                ) : (
                  <div className='bg-muted/35 min-h-0 flex-1 overflow-auto rounded-lg border p-4 select-text'>
                    <pre className='font-mono text-xs leading-relaxed whitespace-pre'>
                      <code>
                        {previewFormat === 'sing-box'
                          ? previewLines.map((line, lineIdx) => (
                              <div key={lineIdx} className='whitespace-pre'>
                                {tokenizeJson(line, {
                                  splitKeyColon: true,
                                }).map((tok, tokIdx) => (
                                  <span
                                    key={tokIdx}
                                    className={jsonTokenClassName(tok.type)}
                                  >
                                    {tok.value}
                                  </span>
                                ))}
                              </div>
                            ))
                          : previewContent}
                      </code>
                    </pre>
                  </div>
                )}
              </div>

              <DialogFooter className='shrink-0 border-t px-5 py-3.5 sm:px-6'>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => forceClose()}
                >
                  关闭
                </Button>
                {onEditRules ? (
                  <Button type='button' onClick={handleEditRulesClick}>
                    编辑订阅规则
                  </Button>
                ) : null}
              </DialogFooter>
            </div>
          ) : isPending ? (
            <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
              <div className='flex min-h-0 flex-1 flex-col gap-3 px-5 py-4 sm:px-6'>
                <Skeleton className='h-4 w-40 shrink-0' />
                <Skeleton className='min-h-0 w-full flex-1 rounded-lg' />
              </div>
              <DialogFooter className='shrink-0 border-t px-5 py-3.5 sm:px-6'>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => forceClose()}
                >
                  关闭
                </Button>
              </DialogFooter>
            </div>
          ) : isError && !data ? (
            <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
              <div className='min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6'>
                <Alert variant='destructive' role='alert'>
                  <AlertCircle />
                  <AlertTitle>无法读取配置文件</AlertTitle>
                  <AlertDescription className='mt-2 flex flex-wrap items-center justify-between gap-2'>
                    <span className='break-words'>{readErrorMessage}</span>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      disabled={isFetching}
                      onClick={() => void refetch()}
                    >
                      <RefreshCw
                        className={cn(
                          'mr-1.5 size-3.5',
                          isFetching && 'animate-spin'
                        )}
                      />
                      重试
                    </Button>
                  </AlertDescription>
                </Alert>
              </div>
              <DialogFooter className='shrink-0 border-t px-5 py-3.5 sm:px-6'>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => forceClose()}
                >
                  关闭
                </Button>
              </DialogFooter>
            </div>
          ) : file ? (
            <SubscriptionConfigEditor
              key={file.filename}
              filename={file.filename}
              isRaw={isRaw}
              serverContent={data?.content ?? ''}
              onGuardStateChange={setGuardState}
              onRequestClose={requestClose}
              onForceClose={forceClose}
            />
          ) : null}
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

function SubscriptionConfigEditor({
  filename,
  isRaw,
  serverContent,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
}: {
  filename: string
  isRaw: boolean
  serverContent: string
  onGuardStateChange: (state: DialogCloseGuardState) => void
  onRequestClose: () => void
  onForceClose: () => void
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<ConfigEditorDraft | null>(null)
  const [dismissedServerContent, setDismissedServerContent] = useState<
    string | null
  >(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const { baselineContent, content, isDirty, showStaleBanner } =
    resolveConfigEditorState(serverContent, draft, dismissedServerContent)
  const lineCount = content ? content.split('\n').length : 0
  const isJsonFile = isJsonConfigFile(filename, isRaw)

  const saveMutation = useMutation({
    mutationFn: async (nextContent: string) => {
      await api.put(
        `/api/admin/subscribe-files/${encodeURIComponent(filename)}/content`,
        { content: nextContent }
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-files'],
      })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-file-content', filename],
      })
      toast.success('配置内容已保存')
      onForceClose()
    },
    onError: (error) => {
      setErrorMsg(getApiErrorMessage(error, '保存配置失败，请稍后重试'))
      handleServerError(error)
    },
  })

  useEffect(() => {
    onGuardStateChange({ isDirty, isPending: saveMutation.isPending })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, saveMutation.isPending, onGuardStateChange])

  const updateDraftContent = (nextValue: string) => {
    if (nextValue === baselineContent && baselineContent === serverContent) {
      setDraft(null)
    } else {
      setDraft({ baseline: baselineContent, content: nextValue })
    }
  }

  const handleFormatJson = () => {
    const result = formatJsonConfigContent(content)
    if (result.formatted === null) {
      setErrorMsg(result.error)
      return
    }
    setErrorMsg(null)
    updateDraftContent(result.formatted)
  }

  const handleSave = () => {
    const validationError = validateConfigEditorContent({
      content,
      filename,
      isRaw,
    })
    if (validationError) {
      setErrorMsg(validationError)
      return
    }
    setErrorMsg(null)
    saveMutation.mutate(content)
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-4 sm:px-6'>
        <div className='flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs'>
          <div className='text-muted-foreground flex items-center gap-2'>
            <span>{lineCount} 行</span>
            <span>·</span>
            <span>{content.length} 字符</span>
            {isDirty ? (
              <Badge variant='secondary' className='px-1.5 py-0 text-[10px]'>
                已修改
              </Badge>
            ) : null}
          </div>
          <div className='flex items-center gap-1'>
            {isJsonFile ? (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-xs'
                disabled={saveMutation.isPending || !content.trim()}
                onClick={handleFormatJson}
              >
                <Sparkles className='mr-1.5 size-3' />
                格式化 JSON
              </Button>
            ) : null}
            {isDirty ? (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-xs'
                disabled={saveMutation.isPending}
                onClick={() => {
                  setErrorMsg(null)
                  setDraft(null)
                  setDismissedServerContent(null)
                }}
              >
                <RotateCcw className='mr-1.5 size-3' />
                还原
              </Button>
            ) : null}
          </div>
        </div>

        {showStaleBanner ? (
          <div
            role='alert'
            className='flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300/90 bg-amber-50/90 px-3 py-2 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200'
          >
            <div className='flex min-w-0 items-center gap-2'>
              <AlertTriangle className='size-4 shrink-0 text-amber-600 dark:text-amber-400' />
              <span className='text-xs font-medium'>
                服务器上的配置已更新，当前保留您的本地修改
              </span>
            </div>
            <div className='flex shrink-0 items-center gap-1.5'>
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={saveMutation.isPending}
                className='h-7 border-amber-300 bg-white px-2.5 text-xs text-amber-900 hover:bg-amber-100/70 dark:border-amber-500/50 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60'
                onClick={() => {
                  setErrorMsg(null)
                  setDraft(null)
                  setDismissedServerContent(null)
                }}
              >
                加载最新配置
              </Button>
              <Button
                type='button'
                size='icon'
                variant='ghost'
                aria-label='关闭提示'
                className='size-6 text-amber-700 hover:bg-amber-100/80 hover:text-amber-900 dark:text-amber-300 dark:hover:bg-amber-900/60'
                onClick={() => setDismissedServerContent(serverContent)}
              >
                <X className='size-3.5' />
              </Button>
            </div>
          </div>
        ) : null}

        <Textarea
          value={content}
          onChange={(e) => {
            setErrorMsg(null)
            updateDraftContent(e.target.value)
          }}
          aria-invalid={Boolean(errorMsg) || undefined}
          aria-describedby={errorMsg ? 'sub-config-editor-error' : undefined}
          disabled={saveMutation.isPending}
          spellCheck={false}
          className='field-sizing-fixed min-h-0 w-full min-w-0 flex-1 resize-none font-mono text-xs leading-relaxed'
          placeholder={
            isRaw
              ? '在此编辑原始订阅内容（保存时跳过 JSON/YAML 格式校验）...'
              : '在此编辑 sing-box JSON 或 YAML 配置内容...'
          }
        />

        {errorMsg ? (
          <p
            id='sub-config-editor-error'
            role='alert'
            className='text-destructive shrink-0 text-xs font-medium'
          >
            {errorMsg}
          </p>
        ) : null}
      </div>

      <DialogFooter className='shrink-0 border-t px-5 py-3.5 sm:px-6'>
        <Button
          type='button'
          variant='outline'
          onClick={onRequestClose}
          disabled={saveMutation.isPending}
        >
          取消
        </Button>
        <Button
          type='button'
          disabled={!isDirty || saveMutation.isPending}
          onClick={handleSave}
        >
          {saveMutation.isPending ? (
            <>
              <Loader2 className='mr-2 size-4 animate-spin' />
              保存中...
            </>
          ) : (
            '保存配置'
          )}
        </Button>
      </DialogFooter>
    </div>
  )
}
