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

/**
 * 正规 CA 证书节点不固定证书指纹(从妙妙屋X 移植,默认关)。
 * 开了之后,证书由公共 CA 签发的节点在订阅里不带证书指纹(HY2 的 pinSHA256 等)、
 * 也不跳过证书验证,客户端按域名正常校验,证书续期后不用重新拉订阅;自签证书照旧固定指纹。
 */
export function CACertNoPinCard() {
  const queryClient = useQueryClient()
  const queryKey = ['ca-cert-no-pin']
  const { data: enabled = false, isLoading } = useQuery({
    queryKey,
    queryFn: async () =>
      (await api.get('/api/admin/system-settings/ca-cert-no-pin')).data
        ?.enabled === true,
  })
  const save = useMutation({
    mutationFn: async (next: boolean) =>
      api.put('/api/admin/system-settings/ca-cert-no-pin', { enabled: next }),
    onSuccess: (_res, next) => {
      queryClient.setQueryData(queryKey, next)
      toast.success(
        next
          ? '已开启:正规 CA 证书节点不再固定证书指纹'
          : '已关闭:节点照旧固定证书指纹'
      )
    },
    onError: (e: { response?: { data?: { message?: string } } }) =>
      toast.error(e.response?.data?.message || '保存失败'),
  })

  return (
    <Card>
      <CardHeader className='pb-4'>
        <CardTitle>正规 CA 证书节点不固定证书指纹</CardTitle>
        <CardDescription>
          避免正规 CA
          证书续期后因指纹固定导致连接失败；自签证书节点仍会固定指纹。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
          <div className='min-w-0 space-y-1'>
            <div className='text-sm font-medium'>启用不固定指纹</div>
            <p className='text-muted-foreground text-xs'>
              {enabled
                ? '已开启：正规 CA 节点不固定指纹并按域名正常校验证书；自签证书节点仍固定指纹。'
                : '已关闭：所有 TLS 节点均固定证书指纹。'}
            </p>
            <p className='text-muted-foreground text-xs'>
              每日校验 TCP TLS 节点证书（结果见日志管理）；QUIC 节点（HY2 /
              TUIC）照旧固定指纹。
            </p>
          </div>
          <Switch
            className='shrink-0'
            checked={enabled}
            disabled={isLoading || save.isPending}
            onCheckedChange={(on) => save.mutate(on)}
            aria-label='正规 CA 证书节点不固定证书指纹'
          />
        </div>
      </CardContent>
    </Card>
  )
}
