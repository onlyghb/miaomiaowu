import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadProfileOrRedirect } from '@/lib/route-guards'

export const Route = createFileRoute('/')({
  beforeLoad: async ({ context }) => {
    const profile = await loadProfileOrRedirect(context.queryClient, {
      missingTokenRedirect: '/login',
      errorRedirect: '/login',
      fetchMode: 'ensure',
    })

    if (profile?.is_admin) {
      throw redirect({ to: '/nodes', search: { action: undefined } })
    }

    throw redirect({ to: '/subscription' })
  },
})
