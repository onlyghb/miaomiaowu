import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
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
  resolveConfigEditorState,
} from '@/components/subscription/subscription-dialog-guards'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

type SubscriptionConfigDialogProps = {
  file: { id: number; name: string; filename: string } | null
  onOpenChange: (open: boolean) => void
}

export function SubscriptionConfigDialog({
  file,
  onOpenChange,
}: SubscriptionConfigDialogProps) {
  const open = Boolean(file)
  const filename = file?.filename ?? ''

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

  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-subscribe-file-content', filename],
    queryFn: async () => {
      if (!filename) return { content: '' }
      const response = await api.get(
        `/api/admin/subscribe-files/${encodeURIComponent(filename)}/content`
      )
      return response.data as { content: string }
    },
    enabled: open && Boolean(filename),
    retry: false,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-3xl'>
          <DialogHeader>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <DialogTitle className='max-w-full min-w-0 truncate'>
                查看 / 编辑配置{file ? ` · ${file.name}` : ''}
              </DialogTitle>
              {file ? (
                <Badge
                  variant='outline'
                  className='max-w-full shrink-0 font-mono text-xs'
                >
                  <span className='truncate'>{file.filename}</span>
                </Badge>
              ) : null}
            </div>
            <DialogDescription>
              直接查看或修改订阅文件内容（支持 sing-box JSON 与 YAML
              格式，保存时自动校验）。
            </DialogDescription>
          </DialogHeader>

          {isPending ? (
            <div className='space-y-3 py-2'>
              <Skeleton className='h-4 w-40' />
              <Skeleton className='h-80 w-full rounded-lg' />
            </div>
          ) : isError && !data ? (
            <div className='space-y-4'>
              <Alert variant='destructive'>
                <AlertCircle />
                <AlertTitle>无法读取配置文件</AlertTitle>
                <AlertDescription className='mt-2 flex flex-wrap items-center justify-between gap-2'>
                  <span>
                    该订阅文件尚未生成在磁盘上，或读取过程中出现错误。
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
              <DialogFooter>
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
  serverContent,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
}: {
  filename: string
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
      handleServerError(error)
    },
  })

  useEffect(() => {
    onGuardStateChange({ isDirty, isPending: saveMutation.isPending })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, saveMutation.isPending, onGuardStateChange])

  const handleSave = () => {
    setErrorMsg(null)
    if (!content.trim()) {
      setErrorMsg('配置内容不能为空')
      return
    }
    saveMutation.mutate(content)
  }

  return (
    <div className='min-w-0 space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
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

      {showStaleBanner ? (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300/90 bg-amber-50/90 px-3 py-2 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200'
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
          const nextValue = e.target.value
          if (
            nextValue === baselineContent &&
            baselineContent === serverContent
          ) {
            setDraft(null)
          } else {
            setDraft({ baseline: baselineContent, content: nextValue })
          }
        }}
        disabled={saveMutation.isPending}
        spellCheck={false}
        className='field-sizing-fixed max-h-[55vh] min-h-[360px] w-full min-w-0 resize-y font-mono text-xs leading-relaxed'
        placeholder='在此编辑 sing-box JSON 或 YAML 配置内容...'
      />

      {errorMsg ? (
        <p className='text-destructive text-xs font-medium'>{errorMsg}</p>
      ) : null}

      <DialogFooter>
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
