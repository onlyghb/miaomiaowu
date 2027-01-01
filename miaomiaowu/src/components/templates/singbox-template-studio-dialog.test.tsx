import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as guardedDialogClose from '@/hooks/use-guarded-dialog-close'
import { SingboxTemplateStudioDialog } from './singbox-template-studio-dialog'

let capturedDialogProps: {
  open: boolean
  onOpenChange?: (open: boolean) => void
} | null = null

let capturedUnsavedProps: {
  open: boolean
  onCancel: () => void
  onDiscard: () => void
} | null = null

let capturedCloseButtonClick: (() => void) | null = null

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({
    open,
    onOpenChange,
    children,
  }: {
    open: boolean
    onOpenChange?: (open: boolean) => void
    children: ReactNode
  }) => {
    capturedDialogProps = { open, onOpenChange }
    return <div data-testid='dialog'>{children}</div>
  },
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuLabel: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuSeparator: () => <hr />,
}))

vi.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    onClick,
    ...rest
  }: {
    children: ReactNode
    onClick?: () => void
    [key: string]: unknown
  }) => {
    if (children === '关闭' && onClick) {
      capturedCloseButtonClick = onClick
    }
    return (
      <button type='button' onClick={onClick} data-variant={rest.variant}>
        {children}
      </button>
    )
  },
}))

vi.mock('@/components/subscription/unsaved-changes-alert-dialog', () => ({
  UnsavedChangesAlertDialog: (props: {
    open: boolean
    onCancel: () => void
    onDiscard: () => void
  }) => {
    capturedUnsavedProps = props
    return (
      <div
        data-testid='unsaved-changes-dialog'
        data-open={String(props.open)}
      />
    )
  },
}))

vi.mock('./singbox-json-preview', () => ({
  SingboxJsonPreview: () => <div data-testid='json-preview' />,
}))

vi.mock('./singbox-studio-sections', () => ({
  DnsSection: () => null,
  EndpointsSection: () => null,
  HttpClientsSection: () => null,
  OutboundsSection: () => null,
  RouteSection: () => null,
}))

function renderStudioDialog(
  overrides: Partial<Parameters<typeof SingboxTemplateStudioDialog>[0]> = {}
) {
  const onOpenChange = overrides.onOpenChange ?? vi.fn()
  const onSave = overrides.onSave ?? vi.fn()
  const html = renderToStaticMarkup(
    <SingboxTemplateStudioDialog
      open={true}
      mode='edit'
      filename='singbox_v114.json'
      initialContent='{"outbounds":[]}'
      isSaving={false}
      onOpenChange={onOpenChange}
      onSave={onSave}
      {...overrides}
    />
  )
  return { html, onOpenChange, onSave }
}

describe('SingboxTemplateStudioDialog close guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    capturedDialogProps = null
    capturedUnsavedProps = null
    capturedCloseButtonClick = null
  })

  it('closes immediately when clean via Dialog onOpenChange and header close button', () => {
    const onOpenChange = vi.fn()
    renderStudioDialog({ onOpenChange, isSaving: false })

    expect(capturedUnsavedProps?.open).toBe(false)

    capturedDialogProps?.onOpenChange?.(false)
    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)

    capturedCloseButtonClick?.()
    expect(onOpenChange).toHaveBeenCalledTimes(2)
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('blocks dismissal via Dialog onOpenChange and close button while isSaving is true', () => {
    const onOpenChange = vi.fn()
    renderStudioDialog({ onOpenChange, isSaving: true })

    capturedDialogProps?.onOpenChange?.(false)
    capturedCloseButtonClick?.()

    expect(onOpenChange).not.toHaveBeenCalled()
    expect(capturedUnsavedProps?.open).toBe(false)
  })

  it('opens UnsavedChangesAlertDialog on dirty close and closes on discard confirmation', () => {
    const onOpenChange = vi.fn()
    const realUseGuardedDialogClose = guardedDialogClose.useGuardedDialogClose
    const spy = vi
      .spyOn(guardedDialogClose, 'useGuardedDialogClose')
      .mockImplementation((options) => {
        const result = realUseGuardedDialogClose({
          ...options,
          isDirty: true,
        })
        return {
          ...result,
          confirmDiscardOpen: true,
        }
      })

    renderStudioDialog({ onOpenChange, isSaving: false })

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        open: true,
        onOpenChange,
        isDirty: false,
        isPending: false,
      })
    )

    // Requesting close while dirty must not close the dialog immediately
    capturedDialogProps?.onOpenChange?.(false)
    capturedCloseButtonClick?.()
    expect(onOpenChange).not.toHaveBeenCalled()

    // UnsavedChangesAlertDialog receives confirmDiscardOpen and discard/cancel callbacks
    expect(capturedUnsavedProps?.open).toBe(true)

    capturedUnsavedProps?.onCancel()
    expect(onOpenChange).not.toHaveBeenCalled()

    capturedUnsavedProps?.onDiscard()
    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
