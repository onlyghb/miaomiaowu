import { createFileRoute, redirect } from '@tanstack/react-router'
import { enqueueRedirectNotice } from '@/lib/redirect-notice'
import { requireAuth } from '@/lib/route-guards'

export const Route = createFileRoute('/subscribe-files')({
  beforeLoad: () => {
    requireAuth({ redirectTo: '/', replace: true })
    enqueueRedirectNotice({
      id: 'legacy-subscription-redirect',
      message: '该页面已整合至订阅中心',
    })
    throw redirect({ to: '/subscription', replace: true })
  },
})
