import { Copy, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'

interface ProxyProviderPreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  configName: string
  content: string
  isLoading: boolean
}

export function ProxyProviderPreviewDialog({
  open,
  onOpenChange,
  configName,
  content,
  isLoading,
}: ProxyProviderPreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[80vh] max-w-3xl'>
        <DialogHeader>
          <DialogTitle>预览处理结果 - {configName}</DialogTitle>
          <DialogDescription>妙妙屋处理后的代理节点配置</DialogDescription>
        </DialogHeader>

        <div className='relative'>
          {isLoading ? (
            <div className='flex items-center justify-center py-8'>
              <RefreshCw className='text-muted-foreground h-6 w-6 animate-spin' />
              <span className='text-muted-foreground ml-2'>加载中...</span>
            </div>
          ) : (
            <ScrollArea className='h-[50vh] rounded-md border'>
              <pre className='p-4 font-mono text-xs break-all whitespace-pre-wrap'>
                {content}
              </pre>
            </ScrollArea>
          )}
        </div>

        <DialogFooter className='flex-row gap-2 sm:justify-between'>
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              navigator.clipboard.writeText(content)
              toast.success('已复制到剪贴板')
            }}
            disabled={isLoading || !content}
          >
            <Copy className='mr-2 h-4 w-4' />
            复制
          </Button>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
