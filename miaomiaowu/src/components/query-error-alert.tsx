import { AlertCircle, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

interface QueryErrorAlertProps {
  title?: string
  description?: string
  onRetry: () => void
  isRetrying?: boolean
  compact?: boolean
  className?: string
}

export function QueryErrorAlert({
  title,
  description = '无法加载数据，请检查网络连接后重试。',
  onRetry,
  isRetrying = false,
  compact = false,
  className,
}: QueryErrorAlertProps) {
  return (
    <Alert variant='destructive' className={cn(compact && 'py-2.5', className)}>
      <AlertCircle />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription
        className={
          compact
            ? 'flex flex-wrap items-center justify-between gap-2 text-xs'
            : 'w-full sm:flex sm:items-center sm:justify-between sm:gap-4'
        }
      >
        <span>{description}</span>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className={compact ? 'h-7 px-2 text-xs' : 'mt-2 shrink-0 sm:mt-0'}
          disabled={isRetrying}
          onClick={onRetry}
        >
          <RefreshCw
            className={cn(
              compact ? 'mr-1.5 size-3.5' : 'mr-2 size-4',
              isRetrying && 'animate-spin'
            )}
          />
          重试
        </Button>
      </AlertDescription>
    </Alert>
  )
}
