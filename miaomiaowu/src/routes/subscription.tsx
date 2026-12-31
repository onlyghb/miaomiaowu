import { Outlet, createFileRoute } from '@tanstack/react-router'
import { requireAuth } from '@/lib/route-guards'

export const Route = createFileRoute('/subscription')({
  beforeLoad: () => {
    requireAuth()
  },
  component: SubscriptionShell,
})

function SubscriptionShell() {
  return <Outlet />
}
