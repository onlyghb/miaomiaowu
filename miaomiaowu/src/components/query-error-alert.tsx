import { AlertCircle, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

interface QueryErrorAlertProps {
  title: string
  description?: string
  onRetry: () => void
  isRetrying?: boolean
  className?: string
}

export function QueryErrorAlert({
  title,
  description = '无法加载数据，请检查网络连接后重试。',
  onRetry,
  isRetrying = false,
  className,
}: QueryErrorAlertProps) {
  return (
    <Alert variant='destructive' className={className}>
      <AlertCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className='w-full sm:flex sm:items-center sm:justify-between sm:gap-4'>
        <span>{description}</span>
        <Button
          type='button'
          size='sm'
          variant='outline'
          className='mt-2 shrink-0 sm:mt-0'
          disabled={isRetrying}
          onClick={onRetry}
        >
          <RefreshCw
            className={cn('mr-2 size-4', isRetrying && 'animate-spin')}
          />
          重试
        </Button>
      </AlertDescription>
    </Alert>
  )
}
