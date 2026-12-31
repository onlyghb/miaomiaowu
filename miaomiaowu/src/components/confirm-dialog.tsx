import { useId, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  disabled?: boolean
  desc: React.JSX.Element | string
  cancelBtnText?: string
  confirmText?: React.ReactNode
  destructive?: boolean
  handleConfirm: () => void
  isLoading?: boolean
  className?: string
  children?: React.ReactNode
  confirmKeyword?: string
  confirmKeywordLabel?: React.ReactNode
  confirmKeywordPlaceholder?: string
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const {
    open,
    onOpenChange,
    title,
    desc,
    children,
    className,
    confirmText,
    cancelBtnText,
    destructive,
    isLoading,
    disabled = false,
    handleConfirm,
    confirmKeyword,
    confirmKeywordLabel,
    confirmKeywordPlaceholder,
  } = props

  const keywordInputId = useId()
  const [keywordInput, setKeywordInput] = useState('')
  const [prevOpen, setPrevOpen] = useState(open)

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open) {
      setKeywordInput('')
    }
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setKeywordInput('')
    }
    onOpenChange(nextOpen)
  }

  const keywordMatched =
    !confirmKeyword || keywordInput.trim() === confirmKeyword

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className={cn(className && className)}>
        <AlertDialogHeader className='text-start'>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div>{desc}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {confirmKeyword ? (
          <div className='space-y-2'>
            <Label htmlFor={keywordInputId}>
              {confirmKeywordLabel ?? `请输入 ${confirmKeyword} 以确认操作`}
            </Label>
            <Input
              id={keywordInputId}
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              placeholder={confirmKeywordPlaceholder ?? confirmKeyword}
              autoComplete='off'
              disabled={isLoading}
            />
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isLoading}>
            {cancelBtnText ?? 'Cancel'}
          </AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={handleConfirm}
            disabled={disabled || isLoading || !keywordMatched}
          >
            {confirmText ?? 'Continue'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
