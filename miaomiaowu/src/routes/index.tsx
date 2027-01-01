import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadProfileOrRedirect } from '@/lib/route-guards'

export const Route = createFileRoute('/')({
  beforeLoad: async ({ context }) => {
    await loadProfileOrRedirect(context.queryClient, {
      missingTokenRedirect: '/login',
      errorRedirect: '/login',
      fetchMode: 'ensure',
    })

    throw redirect({ to: '/subscription' })
  },
})
