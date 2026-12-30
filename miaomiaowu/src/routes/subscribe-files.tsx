import { createFileRoute, redirect } from '@tanstack/react-router'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/subscribe-files')({
  beforeLoad: () => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/', replace: true })
    }
    toast.info('该页面已整合至订阅中心', {
      id: 'legacy-subscription-redirect',
    })
    throw redirect({ to: '/subscription', replace: true })
  },
})
