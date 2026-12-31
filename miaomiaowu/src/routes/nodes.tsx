import { Outlet, createFileRoute } from '@tanstack/react-router'
import { requireAdmin } from '@/lib/route-guards'

export const Route = createFileRoute('/nodes')({
  beforeLoad: async ({ context }) => {
    await requireAdmin(context.queryClient, {
      missingTokenRedirect: '/',
      errorRedirect: '/login',
      nonAdminRedirect: '/',
      fetchMode: 'fetch',
    })
  },
  component: NodesShell,
})

function NodesShell() {
  return <Outlet />
}
