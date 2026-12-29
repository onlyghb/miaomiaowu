import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/subscribe-files/custom')({
  beforeLoad: () => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/' })
    }
    throw redirect({
      to: '/subscription',
      search: { tab: 'manage' } as Record<string, unknown>,
      replace: true,
    })
  },
  component: () => null,
})
