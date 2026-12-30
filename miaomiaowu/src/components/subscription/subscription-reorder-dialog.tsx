import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Loader2,
  RotateCcw,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
import {
  type DialogCloseGuardState,
  useGuardedDialogClose,
} from '@/hooks/use-guarded-dialog-close'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { type AdminSubscribeFile } from '@/components/subscription/subscription-form-dialog'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

type ReorderItem = Pick<AdminSubscribeFile, 'id' | 'name' | 'filename'>

type SubscriptionReorderDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  files: ReorderItem[]
}

export function SubscriptionReorderDialog({
  open,
  onOpenChange,
  files,
}: SubscriptionReorderDialogProps) {
  const innerKey = open ? files.map((file) => file.id).join('-') : 'closed'
  const {
    confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-lg'>
          {open ? (
            <SubscriptionReorderInner
              key={innerKey}
              initialFiles={files}
              onGuardStateChange={setGuardState}
              onRequestClose={requestClose}
              onForceClose={forceClose}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <UnsavedChangesAlertDialog
        open={confirmDiscardOpen}
        onCancel={handleCancelDiscard}
        onDiscard={handleConfirmDiscard}
      />
    </>
  )
}

function SortableSubscriptionRow({
  file,
  index,
  total,
  disabled,
  onMoveUp,
  onMoveDown,
}: {
  file: ReorderItem
  index: number
  total: number
  disabled: boolean
  onMoveUp: () => void
  onMoveDown: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: file.id, disabled })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'bg-card flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-shadow',
        isDragging && 'ring-primary/40 z-10 shadow-md ring-2'
      )}
    >
      <button
        type='button'
        disabled={disabled}
        aria-label={`拖拽排序 ${file.name}`}
        className='text-muted-foreground hover:text-foreground shrink-0 cursor-grab touch-none rounded p-1 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40'
        {...attributes}
        {...listeners}
      >
        <GripVertical className='size-4' />
      </button>

      <span className='bg-muted text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-medium'>
        {index + 1}
      </span>

      <div className='min-w-0 flex-1'>
        <p className='truncate text-sm font-medium'>{file.name}</p>
        <p className='text-muted-foreground truncate font-mono text-xs'>
          {file.filename}
        </p>
      </div>

      <div className='flex shrink-0 items-center gap-1'>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-7'
          disabled={disabled || index === 0}
          aria-label={`上移 ${file.name}`}
          onClick={onMoveUp}
        >
          <ArrowUp className='size-3.5' />
        </Button>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-7'
          disabled={disabled || index === total - 1}
          aria-label={`下移 ${file.name}`}
          onClick={onMoveDown}
        >
          <ArrowDown className='size-3.5' />
        </Button>
      </div>
    </div>
  )
}

function SubscriptionReorderInner({
  initialFiles,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
}: {
  initialFiles: ReorderItem[]
  onGuardStateChange: (state: DialogCloseGuardState) => void
  onRequestClose: () => void
  onForceClose: () => void
}) {
  const queryClient = useQueryClient()
  const [items, setItems] = useState<ReorderItem[]>(initialFiles)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  const isDirty = useMemo(() => {
    if (items.length !== initialFiles.length) return true
    return items.some((item, idx) => item.id !== initialFiles[idx]?.id)
  }, [items, initialFiles])

  const reorderMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      await api.put('/api/admin/subscribe-files/reorder', { ids })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-files'],
      })
      toast.success('订阅排序已更新')
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  useEffect(() => {
    onGuardStateChange({ isDirty, isPending: reorderMutation.isPending })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, reorderMutation.isPending, onGuardStateChange])

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    setItems((prev) => {
      const oldIndex = prev.findIndex((item) => item.id === active.id)
      const newIndex = prev.findIndex((item) => item.id === over.id)
      if (oldIndex === -1 || newIndex === -1) return prev
      return arrayMove(prev, oldIndex, newIndex)
    })
  }

  const moveItem = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= items.length) return
    setItems((prev) => arrayMove(prev, fromIndex, toIndex))
  }

  return (
    <div className='min-w-0 space-y-4'>
      <DialogHeader>
        <DialogTitle>调整订阅排序</DialogTitle>
        <DialogDescription>
          拖拽或使用上下箭头调整订阅展示顺序，保存后所有用户的订阅列表将按新顺序显示。
        </DialogDescription>
      </DialogHeader>

      {items.length === 0 ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          暂无可排序的订阅。
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={items.map((item) => item.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className='max-h-[50vh] space-y-2 overflow-y-auto pr-1'>
              {items.map((file, index) => (
                <SortableSubscriptionRow
                  key={file.id}
                  file={file}
                  index={index}
                  total={items.length}
                  disabled={reorderMutation.isPending}
                  onMoveUp={() => moveItem(index, index - 1)}
                  onMoveDown={() => moveItem(index, index + 1)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      <DialogFooter className='flex-wrap gap-2 sm:justify-between'>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          disabled={!isDirty || reorderMutation.isPending}
          onClick={() => setItems(initialFiles)}
        >
          <RotateCcw className='mr-1.5 size-3.5' />
          重置顺序
        </Button>
        <div className='flex items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            onClick={onRequestClose}
            disabled={reorderMutation.isPending}
          >
            取消
          </Button>
          <Button
            type='button'
            disabled={
              !isDirty || items.length === 0 || reorderMutation.isPending
            }
            onClick={() => reorderMutation.mutate(items.map((item) => item.id))}
          >
            {reorderMutation.isPending ? (
              <>
                <Loader2 className='mr-2 size-4 animate-spin' />
                保存中...
              </>
            ) : (
              '保存排序'
            )}
          </Button>
        </div>
      </DialogFooter>
    </div>
  )
}
