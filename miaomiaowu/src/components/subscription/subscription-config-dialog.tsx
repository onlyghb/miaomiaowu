import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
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

  const { data, isPending, isError, isFetching, refetch, dataUpdatedAt } =
    useQuery({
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
    <Dialog open={open} onOpenChange={onOpenChange}>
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
        ) : isError ? (
          <div className='space-y-4'>
            <Alert variant='destructive'>
              <AlertCircle />
              <AlertTitle>无法读取配置文件</AlertTitle>
              <AlertDescription className='mt-2 flex flex-wrap items-center justify-between gap-2'>
                <span>该订阅文件尚未生成在磁盘上，或读取过程中出现错误。</span>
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
                onClick={() => onOpenChange(false)}
              >
                关闭
              </Button>
            </DialogFooter>
          </div>
        ) : file ? (
          <SubscriptionConfigEditor
            key={`${file.filename}-${dataUpdatedAt}`}
            filename={file.filename}
            initialContent={data?.content ?? ''}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function SubscriptionConfigEditor({
  filename,
  initialContent,
  onClose,
}: {
  filename: string
  initialContent: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [content, setContent] = useState(initialContent)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const isDirty = content !== initialContent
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
      onClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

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
              setContent(initialContent)
            }}
          >
            <RotateCcw className='mr-1.5 size-3' />
            还原
          </Button>
        ) : null}
      </div>

      <Textarea
        value={content}
        onChange={(e) => {
          setErrorMsg(null)
          setContent(e.target.value)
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
          onClick={onClose}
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
