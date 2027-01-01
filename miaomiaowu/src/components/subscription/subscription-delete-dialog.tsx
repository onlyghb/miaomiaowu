import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { canConfirmSubscriptionDelete } from '@/components/subscription/subscription-dialog-guards'
import { type AssignedSubscriptionUser } from '@/components/subscription/subscription-users-dialog'

type SubscriptionDeleteDialogProps = {
  file: { id: number; name: string } | null
  onOpenChange: (open: boolean) => void
}

const MAX_DISPLAY_USERS = 12

export function SubscriptionDeleteDialog({
  file,
  onOpenChange,
}: SubscriptionDeleteDialogProps) {
  const queryClient = useQueryClient()
  const open = Boolean(file)
  const fileId = file?.id

  const {
    data: usersData,
    isPending: isUsersPending,
    isError: isUsersError,
  } = useQuery({
    queryKey: ['admin-subscribe-file-users', fileId],
    queryFn: async () => {
      if (!fileId) return { users: [] as AssignedSubscriptionUser[] }
      const response = await api.get(
        `/api/admin/subscribe-files/${fileId}/users`
      )
      return response.data as { users: AssignedSubscriptionUser[] }
    },
    enabled: open && Boolean(fileId),
    staleTime: 10 * 1000,
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/admin/subscribe-files/${id}`)
    },
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-files'],
      })
      void queryClient.removeQueries({
        queryKey: ['admin-subscribe-file-users', id],
      })
      toast.success('订阅已删除')
      onOpenChange(false)
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const assignedUsers = usersData?.users ?? []
  const visibleUsers = assignedUsers.slice(0, MAX_DISPLAY_USERS)
  const hiddenCount = Math.max(0, assignedUsers.length - visibleUsers.length)
  const canConfirmDelete = canConfirmSubscriptionDelete({
    hasFile: Boolean(file),
    isUsersPending,
    isDeletePending: deleteMutation.isPending,
  })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !deleteMutation.isPending) {
          onOpenChange(false)
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除订阅？</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除订阅「{file?.name}
            」吗？删除后订阅文件将被移除，此操作不可撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className='rounded-lg border p-3 text-xs'>
          {isUsersPending ? (
            <div className='text-muted-foreground flex items-center gap-2'>
              <Loader2 className='size-3.5 animate-spin' />
              <span>正在检查已分配用户...</span>
            </div>
          ) : isUsersError ? (
            <div className='text-destructive flex items-start gap-2'>
              <AlertTriangle className='mt-0.5 size-4 shrink-0' />
              <span>
                无法获取已分配用户列表。删除该订阅会级联清除所有关联用户的订阅分配，请谨慎确认。
              </span>
            </div>
          ) : assignedUsers.length > 0 ? (
            <div className='space-y-2'>
              <div className='text-destructive flex items-start gap-2 font-medium'>
                <AlertTriangle className='mt-0.5 size-4 shrink-0' />
                <span>
                  该订阅当前已分配给 {assignedUsers.length}{' '}
                  位用户，删除后这些用户的订阅链接将立即失效：
                </span>
              </div>
              <div className='flex flex-wrap gap-1.5 pl-6'>
                {visibleUsers.map((user) => (
                  <Badge
                    key={user.username}
                    variant='secondary'
                    className='font-normal'
                  >
                    {user.username}
                  </Badge>
                ))}
                {hiddenCount > 0 ? (
                  <Badge variant='outline' className='font-normal'>
                    +{hiddenCount} 位
                  </Badge>
                ) : null}
              </div>
            </div>
          ) : (
            <div className='text-muted-foreground flex items-center gap-2'>
              <Users className='size-3.5 shrink-0' />
              <span>当前未分配给任何用户，删除不会影响现有用户访问。</span>
            </div>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteMutation.isPending}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={!canConfirmDelete}
            className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
            onClick={(event) => {
              event.preventDefault()
              if (!file || !canConfirmDelete) return
              deleteMutation.mutate(file.id)
            }}
          >
            {deleteMutation.isPending ? (
              <>
                <Loader2 className='mr-2 size-4 animate-spin' />
                删除中...
              </>
            ) : (
              '确认删除'
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
