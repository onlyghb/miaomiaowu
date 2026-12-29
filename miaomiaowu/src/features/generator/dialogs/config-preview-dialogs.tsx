import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface ConfigPreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  description?: string
  content: string
  isLoading: boolean
  loadingText?: string
  contentClassName?: string
}

export function ConfigPreviewDialog({
  open,
  onOpenChange,
  title = '配置预览',
  description,
  content,
  isLoading,
  loadingText = '正在生成预览...',
  contentClassName = 'max-h-[80vh] max-w-4xl',
}: ConfigPreviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={contentClassName}>
        <DialogHeader>
          <DialogTitle className='flex items-center justify-between'>
            <span>{title}</span>
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className='max-h-[60vh] overflow-auto'>
          {isLoading ? (
            <div className='flex items-center justify-center py-8'>
              <span className='text-muted-foreground'>{loadingText}</span>
            </div>
          ) : (
            <pre className='bg-muted rounded-md p-4 font-mono text-xs whitespace-pre-wrap'>
              {content}
            </pre>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
