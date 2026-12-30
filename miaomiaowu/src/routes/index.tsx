import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { profileQueryFn } from '@/lib/profile'

export const Route = createFileRoute('/')({
  beforeLoad: async ({ context }) => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/login' })
    }

    let profile
    try {
      profile = await context.queryClient.ensureQueryData({
        queryKey: ['profile'],
        queryFn: profileQueryFn,
      })
    } catch {
      throw redirect({ to: '/login' })
    }

    if (profile?.is_admin) {
      throw redirect({ to: '/nodes', search: { action: undefined } })
    }

    throw redirect({ to: '/subscription' })
  },
})
