import { type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { QueryErrorAlert } from '@/components/query-error-alert'

interface QueryCardStateProps {
  isLoading: boolean
  isError: boolean
  isFetching?: boolean
  hasData: boolean
  errorTitle: string
  errorDescription?: string
  loadingText?: string
  onRetry: () => void
  className?: string
  children: ReactNode
}

export function QueryCardState({
  isLoading,
  isError,
  isFetching = false,
  hasData,
  errorTitle,
  errorDescription,
  loadingText = '加载中…',
  onRetry,
  className,
  children,
}: QueryCardStateProps) {
  if (isLoading && !hasData) {
    return (
      <div
        role='status'
        className={cn(
          'text-muted-foreground flex items-center gap-2 py-4 text-sm',
          className
        )}
      >
        <Loader2 className='size-4 animate-spin' />
        <span>{loadingText}</span>
      </div>
    )
  }

  if (isError && !hasData) {
    return (
      <QueryErrorAlert
        title={errorTitle}
        description={errorDescription}
        isRetrying={isFetching}
        onRetry={onRetry}
        className={className}
      />
    )
  }

  if (isError && hasData) {
    return (
      <>
        <QueryErrorAlert
          title={errorTitle}
          description={
            errorDescription ?? '刷新数据失败，当前显示上次加载的内容。'
          }
          isRetrying={isFetching}
          onRetry={onRetry}
          className={className}
        />
        {children}
      </>
    )
  }

  return <>{children}</>
}
