import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertCircle, ExternalLink, RefreshCw, Users } from 'lucide-react'
import { api } from '@/lib/api'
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

export type AssignedSubscriptionUser = {
  username: string
  user_short_code: string
  custom_user_short_code: string
}

type SubscriptionUsersDialogProps = {
  file: { id: number; name: string } | null
  onOpenChange: (open: boolean) => void
}

export function SubscriptionUsersDialog({
  file,
  onOpenChange,
}: SubscriptionUsersDialogProps) {
  const open = Boolean(file)
  const fileId = file?.id

  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-subscribe-file-users', fileId],
    queryFn: async () => {
      if (!fileId) return { users: [] as AssignedSubscriptionUser[] }
      const response = await api.get(
        `/api/admin/subscribe-files/${fileId}/users`
      )
      return response.data as { users: AssignedSubscriptionUser[] }
    },
    enabled: open && Boolean(fileId),
    staleTime: 15 * 1000,
  })

  const users = data?.users ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-md'>
        <DialogHeader>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <DialogTitle className='max-w-full min-w-0 truncate'>
              分配用户{file ? ` · ${file.name}` : ''}
            </DialogTitle>
            {!isPending && !isError ? (
              <Badge variant='secondary' className='shrink-0'>
                共 {users.length} 位
              </Badge>
            ) : null}
          </div>
          <DialogDescription>
            查看当前已分配此订阅的用户及其短链接识别码。
          </DialogDescription>
        </DialogHeader>

        {isPending ? (
          <div className='space-y-2 py-2'>
            <Skeleton className='h-11 w-full rounded-lg' />
            <Skeleton className='h-11 w-full rounded-lg' />
            <Skeleton className='h-11 w-full rounded-lg' />
          </div>
        ) : isError ? (
          <Alert variant='destructive'>
            <AlertCircle />
            <AlertTitle>加载已分配用户失败</AlertTitle>
            <AlertDescription className='mt-2 flex items-center justify-between gap-2'>
              <span>无法获取该订阅的用户分配信息。</span>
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
        ) : users.length === 0 ? (
          <div className='flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center'>
            <Users className='text-muted-foreground size-8 opacity-60' />
            <p className='text-sm font-medium'>暂未分配给任何用户</p>
            <p className='text-muted-foreground text-xs'>
              可前往用户管理页面为用户分配此订阅。
            </p>
          </div>
        ) : (
          <div className='max-h-[45vh] divide-y overflow-y-auto rounded-lg border'>
            {users.map((user) => {
              const effectiveCode =
                user.custom_user_short_code || user.user_short_code
              const isCustom = Boolean(user.custom_user_short_code)
              return (
                <div
                  key={user.username}
                  className='flex min-w-0 items-center justify-between gap-3 px-3 py-2.5'
                >
                  <span className='min-w-0 truncate text-sm font-medium'>
                    {user.username}
                  </span>
                  <div className='flex shrink-0 items-center gap-1.5'>
                    {effectiveCode ? (
                      <code className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-xs'>
                        {effectiveCode}
                      </code>
                    ) : (
                      <span className='text-muted-foreground text-xs'>
                        无短码
                      </span>
                    )}
                    {isCustom ? (
                      <Badge
                        variant='outline'
                        className='px-1.5 py-0 text-[10px]'
                      >
                        自定义
                      </Badge>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <DialogFooter className='flex-wrap gap-2 sm:justify-between'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            asChild
            onClick={() => onOpenChange(false)}
          >
            <Link to='/users'>
              <ExternalLink className='mr-1.5 size-3.5' />
              前往用户管理
            </Link>
          </Button>
          <Button type='button' size='sm' onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
