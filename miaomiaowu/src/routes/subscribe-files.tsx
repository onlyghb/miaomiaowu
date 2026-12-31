import { createFileRoute, redirect } from '@tanstack/react-router'
import { toast } from 'sonner'
import { requireAuth } from '@/lib/route-guards'

export const Route = createFileRoute('/subscribe-files')({
  beforeLoad: () => {
    requireAuth({ redirectTo: '/', replace: true })
    toast.info('该页面已整合至订阅中心', {
      id: 'legacy-subscription-redirect',
    })
    throw redirect({ to: '/subscription', replace: true })
  },
})
