import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'

interface MissingNodesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  missingNodes: string[]
  proxyGroupNames: string[]
  replacementChoice: string
  onReplacementChoiceChange: (choice: string) => void
  onConfirm: () => void
  confirmLabel: string
}

export function MissingNodesDialog({
  open,
  onOpenChange,
  missingNodes,
  proxyGroupNames,
  replacementChoice,
  onReplacementChoiceChange,
  onConfirm,
  confirmLabel,
}: MissingNodesDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-md'>
        <DialogHeader>
          <DialogTitle>发现缺失节点</DialogTitle>
          <DialogDescription>
            以下节点在 rules 中被引用，但不存在于代理组与节点中
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-4'>
          {/* 缺失节点列表 */}
          <div className='max-h-[200px] space-y-1 overflow-y-auto rounded-md border p-3'>
            {missingNodes.map((node, index) => (
              <div
                key={index}
                className='bg-muted rounded px-2 py-1 font-mono text-sm'
              >
                {node}
              </div>
            ))}
          </div>

          {/* 替换选项 */}
          <div className='space-y-2'>
            <Label>选择替换为：</Label>
            <div className='grid grid-cols-3 gap-2'>
              <Button
                variant={replacementChoice === 'DIRECT' ? 'default' : 'outline'}
                onClick={() => onReplacementChoiceChange('DIRECT')}
                className='w-full'
              >
                DIRECT
              </Button>
              <Button
                variant={replacementChoice === 'REJECT' ? 'default' : 'outline'}
                onClick={() => onReplacementChoiceChange('REJECT')}
                className='w-full'
              >
                REJECT
              </Button>
              {proxyGroupNames.map((name) => (
                <Button
                  key={name}
                  variant={replacementChoice === name ? 'default' : 'outline'}
                  onClick={() => onReplacementChoiceChange(name)}
                  className='w-full'
                >
                  {name}
                </Button>
              ))}
            </div>
            <p className='text-muted-foreground text-xs'>
              将把上述缺失的节点替换为{' '}
              <span className='font-semibold'>{replacementChoice}</span>
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={onConfirm}>{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
