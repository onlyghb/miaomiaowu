import { useCallback, useEffect, useRef, useState } from 'react'

export type DialogCloseGuardState = {
  isDirty: boolean
  isPending: boolean
}

type DialogCloseDecision = 'block' | 'confirm' | 'close'

export function resolveDialogCloseDecision(
  state: DialogCloseGuardState
): DialogCloseDecision {
  if (state.isPending) return 'block'
  if (state.isDirty) return 'confirm'
  return 'close'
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

  useEffect(() => {
    guardStateRef.current = { isDirty, isPending }
  }, [isDirty, isPending])

  const setGuardState = useCallback((next: DialogCloseGuardState) => {
    guardStateRef.current = next
  }, [])

  const requestClose = useCallback(() => {
    const decision = resolveDialogCloseDecision(guardStateRef.current)
    if (decision === 'block') return
    if (decision === 'confirm') {
      setConfirmDiscardOpen(true)
      return
    }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }, [onOpenChange])

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        setConfirmDiscardOpen(false)
        onOpenChange(true)
        return
      }
      requestClose()
    },
    [onOpenChange, requestClose]
  )

  const forceClose = useCallback(() => {
    guardStateRef.current = { isDirty: false, isPending: false }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }, [onOpenChange])

  const handleCancelDiscard = useCallback(() => {
    setConfirmDiscardOpen(false)
  }, [])

  const handleConfirmDiscard = useCallback(() => {
    guardStateRef.current = { isDirty: false, isPending: false }
    setConfirmDiscardOpen(false)
    onOpenChange(false)
  }, [onOpenChange])

  return {
    confirmDiscardOpen: open && confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  }
}
