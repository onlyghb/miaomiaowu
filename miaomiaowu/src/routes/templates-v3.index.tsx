import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/templates-v3/')({
  beforeLoad: () => {
    throw redirect({ to: '/templates', replace: true })
  },
})
