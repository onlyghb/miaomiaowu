import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/subscribe-files/')({
  beforeLoad: ({ location }) => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/login' })
    }
    const extraSearch =
      location.search && typeof location.search === 'object'
        ? (location.search as Record<string, unknown>)
        : {}
    throw redirect({
      to: '/subscription',
      search: {
        ...extraSearch,
        tab: 'manage',
      } as Record<string, unknown>,
      replace: true,
    })
  },
  component: () => null,
})
