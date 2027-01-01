import {
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

export type DialogCloseGuardState = {
  isDirty: boolean
  isPending: boolean
}

type DialogCloseDecision = 'block' | 'confirm' | 'close'

type GuardedNavigationClickEvent = {
  button?: number
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  defaultPrevented?: boolean
}

type GuardedLinkNavigationDecision = 'ignore' | 'block' | 'confirm' | 'navigate'

export function resolveDialogCloseDecision(
  state: DialogCloseGuardState
): DialogCloseDecision {
  if (state.isPending) return 'block'
  if (state.isDirty) return 'confirm'
  return 'close'
}

export function isModifiedLinkClick(
  event?: GuardedNavigationClickEvent
): boolean {
  if (!event) return false
  return Boolean(
    event.defaultPrevented ||
      (event.button !== undefined && event.button !== 0) ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
  )
}

export function resolveGuardedLinkNavigationDecision(
  state: DialogCloseGuardState,
  event?: GuardedNavigationClickEvent
): GuardedLinkNavigationDecision {
  if (isModifiedLinkClick(event)) {
    return state.isPending ? 'block' : 'ignore'
  }
  const decision = resolveDialogCloseDecision(state)
  if (decision === 'block') return 'block'
  if (decision === 'confirm') return 'confirm'
  return 'navigate'
}

type UseGuardedDialogCloseOptions = {
  open: boolean
  onOpenChange: (open: boolean) => void
  isDirty?: boolean
  isPending?: boolean
}

export function useGuardedDialogClose({
  open,
  onOpenChange,
  isDirty = false,
  isPending = false,
}: UseGuardedDialogCloseOptions) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)
  const guardStateRef = useRef<DialogCloseGuardState>({ isDirty, isPending })
  const pendingActionRef = useRef<(() => void) | null>(null)

  if (!open && confirmDiscardOpen) {
    setConfirmDiscardOpen(false)
  }

  useEffect(() => {
    guardStateRef.current = { isDirty, isPending }
  }, [isDirty, isPending])

  useEffect(() => {
    if (!open) {
      guardStateRef.current = { isDirty: false, isPending: false }
      pendingActionRef.current = null
    }
  }, [open])

  useEffect(() => {
    return () => {
      guardStateRef.current = { isDirty: false, isPending: false }
      pendingActionRef.current = null
    }
  }, [])

  const setGuardState = useCallback((next: DialogCloseGuardState) => {
    guardStateRef.current = next
  }, [])

  const requestClose = useCallback(() => {
    const decision = resolveDialogCloseDecision(guardStateRef.current)
    if (decision === 'block') return
    if (decision === 'confirm') {
      pendingActionRef.current = null
      setConfirmDiscardOpen(true)
      return
    }
    pendingActionRef.current = null
    guardStateRef.current = { isDirty: false, isPending: false }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }, [onOpenChange])

  const handleGuardedLinkClick = useCallback(
    (
      event: ReactMouseEvent<HTMLAnchorElement>,
      onNavigate: () => void
    ): void => {
      const decision = resolveGuardedLinkNavigationDecision(
        guardStateRef.current,
        event
      )
      if (decision === 'ignore') {
        return
      }
      event.preventDefault()
      if (decision === 'block') {
        return
      }
      if (decision === 'confirm') {
        pendingActionRef.current = onNavigate
        setConfirmDiscardOpen(true)
        return
      }
      pendingActionRef.current = null
      guardStateRef.current = { isDirty: false, isPending: false }
      setConfirmDiscardOpen(false)
      onOpenChange(false)
      onNavigate()
    },
    [onOpenChange]
  )

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        pendingActionRef.current = null
        setConfirmDiscardOpen(false)
        onOpenChange(true)
        return
      }
      requestClose()
    },
    [onOpenChange, requestClose]
  )

  const forceClose = useCallback(() => {
    pendingActionRef.current = null
    guardStateRef.current = { isDirty: false, isPending: false }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }, [onOpenChange])

  const handleCancelDiscard = useCallback(() => {
    pendingActionRef.current = null
    setConfirmDiscardOpen(false)
  }, [])

  const handleConfirmDiscard = useCallback(() => {
    const pendingAction = pendingActionRef.current
    pendingActionRef.current = null
    guardStateRef.current = { isDirty: false, isPending: false }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
    pendingAction?.()
  }, [onOpenChange])

  return {
    confirmDiscardOpen: open && confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleGuardedLinkClick,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  }
}
