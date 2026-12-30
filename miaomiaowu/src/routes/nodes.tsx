import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { profileQueryFn } from '@/lib/profile'

export const Route = createFileRoute('/nodes')({
  beforeLoad: async ({ context }) => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/' })
    }
    let profile
    try {
      profile = await context.queryClient.fetchQuery({
        queryKey: ['profile'],
        queryFn: profileQueryFn,
      })
    } catch {
      throw redirect({ to: '/login' })
    }
    if (!profile?.is_admin) {
      throw redirect({ to: '/' })
    }
  },
  component: NodesShell,
})

function NodesShell() {
  return <Outlet />
}
