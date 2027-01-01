import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'

export interface BooleanSettingCardProps {
  queryKey: readonly unknown[]
  endpoint: string
  defaultEnabled: boolean
  title: string
  description: string
  switchLabel: string
  enabledDescription: string
  disabledDescription: string
  enabledToast: string
  disabledToast: string
  ariaLabel: string
  extraHint?: string
}

export function BooleanSettingCard({
  queryKey,
  endpoint,
  defaultEnabled,
  title,
  description,
  switchLabel,
  enabledDescription,
  disabledDescription,
  enabledToast,
  disabledToast,
  ariaLabel,
  extraHint,
}: BooleanSettingCardProps) {
  const queryClient = useQueryClient()
  const { data: enabled = defaultEnabled, isLoading } = useQuery({
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- caller owns the stable queryKey for endpoint/defaultEnabled
    queryKey,
    queryFn: async () => {
      const data = (await api.get<{ enabled?: boolean }>(endpoint)).data
      return defaultEnabled ? data?.enabled !== false : data?.enabled === true
    },
  })
  const save = useMutation({
    mutationFn: async (next: boolean) => api.put(endpoint, { enabled: next }),
    onSuccess: (_res, next) => {
      queryClient.setQueryData(queryKey, next)
      toast.success(next ? enabledToast : disabledToast)
    },
    onError: (e: { response?: { data?: { message?: string } } }) =>
      toast.error(e.response?.data?.message || '保存失败'),
  })

  return (
    <Card>
      <CardHeader className='pb-4'>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
          <div className={extraHint ? 'min-w-0 space-y-1' : 'min-w-0'}>
            <div className='text-sm font-medium'>{switchLabel}</div>
            <p className='text-muted-foreground text-xs'>
              {enabled ? enabledDescription : disabledDescription}
            </p>
            {extraHint ? (
              <p className='text-muted-foreground text-xs'>{extraHint}</p>
            ) : null}
          </div>
          <Switch
            className='shrink-0'
            checked={enabled}
            disabled={isLoading || save.isPending}
            onCheckedChange={(on) => save.mutate(on)}
            aria-label={ariaLabel}
          />
        </div>
      </CardContent>
    </Card>
  )
}
