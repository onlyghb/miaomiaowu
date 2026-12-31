import { useEffect } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { requireAuth } from '@/lib/route-guards'

export const Route = createFileRoute('/change-password')({
  beforeLoad: () => {
    requireAuth()
  },
  component: ChangePasswordRedirect,
})

function ChangePasswordRedirect() {
  const navigate = useNavigate()
  const { auth } = useAuthStore()

  useEffect(() => {
    if (!auth.accessToken) {
      navigate({ to: '/', replace: true })
      return
    }
    navigate({ to: '/settings', replace: true })
  }, [auth.accessToken, navigate])

  return null
}
