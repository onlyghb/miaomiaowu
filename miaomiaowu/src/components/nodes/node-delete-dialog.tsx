import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { type TempNode } from './types'

interface NodeDeleteDialogProps {
  node: TempNode
  isDeletingNode: boolean
  onDelete: (dbId: number | undefined) => void
  onDeleteTemp: (id: string) => void
  triggerVariant?: 'outline' | 'ghost'
  triggerClassName?: string
}

export function NodeDeleteDialog({
  node,
  isDeletingNode,
  onDelete,
  onDeleteTemp,
  triggerVariant = 'ghost',
  triggerClassName,
}: NodeDeleteDialogProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant={triggerVariant}
          size='sm'
          className={triggerClassName}
          disabled={Boolean(node.isSaved && isDeletingNode)}
        >
          删除
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除节点 &quot;{node.name || '未知'}&quot; 吗？
            {node.isSaved && '此操作不可撤销。'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() =>
              node.isSaved ? onDelete(node.dbId) : onDeleteTemp(node.id)
            }
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
