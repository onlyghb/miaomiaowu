import {
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Users,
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
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { areUsernameSetsEqual } from '@/components/subscription/subscription-discovery'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

export type AssignedSubscriptionUser = {
  username: string
  user_short_code: string
  custom_user_short_code: string
}

type AdminUserSummary = {
  username: string
  nickname?: string
  user_short_code?: string
  custom_user_short_code?: string
}

type MergedUserItem = {
  username: string
  nickname: string
  userShortCode: string
  customUserShortCode: string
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
  const {
    confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleGuardedLinkClick,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-md'>
          {file ? (
            <SubscriptionUsersDialogInner
              key={file.id}
              file={file}
              onGuardStateChange={setGuardState}
              onRequestClose={requestClose}
              onForceClose={forceClose}
              onGuardedLinkClick={handleGuardedLinkClick}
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

function SubscriptionUsersDialogInner({
  file,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
  onGuardedLinkClick,
}: {
  file: { id: number; name: string }
  onGuardStateChange: (state: DialogCloseGuardState) => void
  onRequestClose: () => void
  onForceClose: () => void
  onGuardedLinkClick: (
    event: ReactMouseEvent<HTMLAnchorElement>,
    onNavigate: () => void
  ) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [searchQuery, setSearchQuery] = useState('')
  const [draftSelection, setDraftSelection] = useState<string[] | null>(null)

  const assignedQuery = useQuery({
    queryKey: ['admin-subscribe-file-users', file.id],
    queryFn: async () => {
      const response = await api.get(
        `/api/admin/subscribe-files/${file.id}/users`
      )
      return response.data as { users: AssignedSubscriptionUser[] }
    },
    staleTime: 15 * 1000,
  })

  const allUsersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: async () => {
      const response = await api.get('/api/admin/users')
      return response.data as { users: AdminUserSummary[] }
    },
    staleTime: 30 * 1000,
  })

  const assignedUsers = useMemo(
    () => assignedQuery.data?.users ?? [],
    [assignedQuery.data?.users]
  )

  const assignedUsernames = useMemo(
    () => assignedUsers.map((user) => user.username),
    [assignedUsers]
  )

  const mergedUsers = useMemo<MergedUserItem[]>(() => {
    const map = new Map<string, MergedUserItem>()
    for (const user of allUsersQuery.data?.users ?? []) {
      map.set(user.username, {
        username: user.username,
        nickname: user.nickname ?? '',
        userShortCode: user.user_short_code ?? '',
        customUserShortCode: user.custom_user_short_code ?? '',
      })
    }
    for (const assigned of assignedUsers) {
      const existing = map.get(assigned.username)
      if (existing) {
        map.set(assigned.username, {
          ...existing,
          userShortCode: existing.userShortCode || assigned.user_short_code,
          customUserShortCode:
            existing.customUserShortCode || assigned.custom_user_short_code,
        })
      } else {
        map.set(assigned.username, {
          username: assigned.username,
          nickname: '',
          userShortCode: assigned.user_short_code,
          customUserShortCode: assigned.custom_user_short_code,
        })
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.username.localeCompare(b.username)
    )
  }, [allUsersQuery.data?.users, assignedUsers])

  const selectedUsernames = draftSelection ?? assignedUsernames

  const selectedSet = useMemo(
    () => new Set(selectedUsernames),
    [selectedUsernames]
  )

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return mergedUsers
    return mergedUsers.filter((user) => {
      const haystack = [
        user.username,
        user.nickname,
        user.userShortCode,
        user.customUserShortCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [mergedUsers, searchQuery])

  const isPending = assignedQuery.isPending || allUsersQuery.isPending
  const isError = assignedQuery.isError || allUsersQuery.isError
  const isFetching = assignedQuery.isFetching || allUsersQuery.isFetching

  const isDirty = useMemo(() => {
    if (draftSelection === null) return false
    return !areUsernameSetsEqual(draftSelection, assignedUsernames)
  }, [draftSelection, assignedUsernames])

  const saveMutation = useMutation({
    mutationFn: async (usernames: string[]) => {
      const response = await api.put(
        `/api/admin/subscribe-files/${file.id}/users`,
        { usernames }
      )
      return response.data as { users: AssignedSubscriptionUser[] }
    },
    onSuccess: () => {
      toast.success('用户分配已保存')
      queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-file-users'],
      })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  useEffect(() => {
    onGuardStateChange({
      isDirty,
      isPending: saveMutation.isPending,
    })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, onGuardStateChange, saveMutation.isPending])

  const toggleUser = (username: string) => {
    const next = new Set(selectedUsernames)
    if (next.has(username)) {
      next.delete(username)
    } else {
      next.add(username)
    }
    setDraftSelection(Array.from(next))
  }

  const handleSelectAllVisible = () => {
    const next = new Set(selectedUsernames)
    for (const user of filteredUsers) {
      next.add(user.username)
    }
    setDraftSelection(Array.from(next))
  }

  const handleClearAll = () => {
    setDraftSelection([])
  }

  const handleRetry = () => {
    void assignedQuery.refetch()
    void allUsersQuery.refetch()
  }

  return (
    <div className='min-w-0 space-y-4'>
      <DialogHeader>
        <div className='flex min-w-0 items-center gap-2'>
          <DialogTitle className='min-w-0 truncate'>
            分配用户 · {file.name}
          </DialogTitle>
          {!isPending && !isError ? (
            <Badge variant='secondary' className='shrink-0'>
              已选 {selectedSet.size} / {mergedUsers.length} 位
            </Badge>
          ) : null}
        </div>
        <DialogDescription>
          勾选要分配此订阅的用户，保存后立即生效。
        </DialogDescription>
      </DialogHeader>

      {isPending ? (
        <div className='space-y-2 py-2'>
          <Skeleton className='h-9 w-full rounded-md' />
          <Skeleton className='h-11 w-full rounded-lg' />
          <Skeleton className='h-11 w-full rounded-lg' />
          <Skeleton className='h-11 w-full rounded-lg' />
        </div>
      ) : isError ? (
        <Alert variant='destructive'>
          <AlertCircle />
          <AlertTitle>加载用户分配信息失败</AlertTitle>
          <AlertDescription className='mt-2 flex items-center justify-between gap-2'>
            <span>无法获取用户列表或该订阅的分配信息。</span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={isFetching}
              onClick={handleRetry}
            >
              <RefreshCw
                className={cn('mr-1.5 size-3.5', isFetching && 'animate-spin')}
              />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : mergedUsers.length === 0 ? (
        <div className='flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center'>
          <Users className='text-muted-foreground size-8 opacity-60' />
          <p className='text-sm font-medium'>暂无可分配的用户</p>
          <p className='text-muted-foreground text-xs'>
            请先前往用户管理页面创建用户后再进行分配。
          </p>
        </div>
      ) : (
        <div className='space-y-3'>
          <div className='flex items-center gap-2'>
            <div className='relative min-w-0 flex-1'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='搜索用户名、昵称或短码...'
                className='h-8 pl-8 text-xs'
                disabled={saveMutation.isPending}
              />
            </div>
            <div className='flex shrink-0 items-center gap-1 text-xs'>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='text-primary h-7 px-2 text-xs'
                disabled={saveMutation.isPending || filteredUsers.length === 0}
                onClick={handleSelectAllVisible}
              >
                全选
              </Button>
              <span className='text-border'>|</span>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='text-muted-foreground h-7 px-2 text-xs'
                disabled={saveMutation.isPending || selectedSet.size === 0}
                onClick={handleClearAll}
              >
                清空
              </Button>
            </div>
          </div>

          {filteredUsers.length === 0 ? (
            <div className='text-muted-foreground rounded-lg border border-dashed py-6 text-center text-xs'>
              未找到匹配的用户
            </div>
          ) : (
            <div className='max-h-[45vh] divide-y overflow-y-auto rounded-lg border'>
              {filteredUsers.map((user) => {
                const checked = selectedSet.has(user.username)
                const effectiveCode =
                  user.customUserShortCode || user.userShortCode
                const isCustom = Boolean(user.customUserShortCode)
                const checkboxId = `sub-assign-user-${file.id}-${user.username}`

                return (
                  <label
                    key={user.username}
                    htmlFor={checkboxId}
                    className={cn(
                      'hover:bg-muted/50 flex min-w-0 cursor-pointer items-center justify-between gap-3 px-3 py-2.5 transition-colors',
                      checked && 'bg-primary/5'
                    )}
                  >
                    <span className='flex min-w-0 items-center gap-2.5'>
                      <Checkbox
                        id={checkboxId}
                        checked={checked}
                        disabled={saveMutation.isPending}
                        onCheckedChange={() => toggleUser(user.username)}
                      />
                      <span className='flex min-w-0 items-center gap-1.5'>
                        <span className='truncate text-sm font-medium'>
                          {user.username}
                        </span>
                        {user.nickname && user.nickname !== user.username ? (
                          <span className='text-muted-foreground truncate text-xs'>
                            ({user.nickname})
                          </span>
                        ) : null}
                      </span>
                      {isCustom ? (
                        <Badge
                          variant='secondary'
                          className='shrink-0 px-1.5 py-0 text-[10px]'
                        >
                          自定义
                        </Badge>
                      ) : null}
                    </span>
                    <span className='shrink-0'>
                      {effectiveCode ? (
                        <code className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-xs'>
                          {effectiveCode}
                        </code>
                      ) : (
                        <span className='text-muted-foreground text-xs'>
                          无短码
                        </span>
                      )}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </div>
      )}

      <DialogFooter className='flex-wrap gap-2 sm:justify-between'>
        <Button type='button' variant='outline' size='sm' asChild>
          <Link
            to='/users'
            onClick={(event) =>
              onGuardedLinkClick(event, () => void navigate({ to: '/users' }))
            }
          >
            <ExternalLink className='mr-1.5 size-3.5' />
            前往用户管理
          </Link>
        </Button>
        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={saveMutation.isPending}
            onClick={onRequestClose}
          >
            取消
          </Button>
          <Button
            type='button'
            size='sm'
            disabled={
              isPending || isError || !isDirty || saveMutation.isPending
            }
            onClick={() => saveMutation.mutate(Array.from(selectedSet))}
          >
            {saveMutation.isPending ? (
              <>
                <Loader2 className='mr-1.5 size-3.5 animate-spin' />
                保存中...
              </>
            ) : (
              '保存分配'
            )}
          </Button>
        </div>
      </DialogFooter>
    </div>
  )
}
