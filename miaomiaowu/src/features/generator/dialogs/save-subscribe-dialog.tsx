import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

interface SaveSubscribeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isPermanentSubscribe: boolean
  subscribeName: string
  onSubscribeNameChange: (value: string) => void
  subscribeFilename: string
  onSubscribeFilenameChange: (value: string) => void
  subscribeDescription: string
  onSubscribeDescriptionChange: (value: string) => void
  nameError?: string
  isPending: boolean
  onSave: () => void
}

export function SaveSubscribeDialog({
  open,
  onOpenChange,
  isPermanentSubscribe,
  subscribeName,
  onSubscribeNameChange,
  subscribeFilename,
  onSubscribeFilenameChange,
  subscribeDescription,
  onSubscribeDescriptionChange,
  nameError,
  isPending,
  onSave,
}: SaveSubscribeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isPermanentSubscribe ? '生成永久订阅' : '保存为订阅'}
          </DialogTitle>
          <DialogDescription>
            {isPermanentSubscribe
              ? '自动包含全部已启用节点，链接长期有效。新增、删除或修改节点后，在客户端更新订阅即可同步，无需重新生成。'
              : '将生成的配置保存为订阅文件，保存后可以在订阅管理中查看和使用'}
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-4 py-4'>
          {isPermanentSubscribe && (
            <p className='bg-muted text-muted-foreground rounded-md p-3 text-sm'>
              使用基础 Clash
              配置，包含节点选择组和全局代理规则，不受本页节点勾选和规则选择影响。保存后可在订阅管理中绑定模板。
            </p>
          )}
          <div className='space-y-2'>
            <Label htmlFor='subscribe-name'>
              订阅名称 <span className='text-destructive'>*</span>
            </Label>
            <Input
              id='subscribe-name'
              placeholder='例如：我的订阅'
              value={subscribeName}
              aria-invalid={Boolean(nameError)}
              onChange={(e) => onSubscribeNameChange(e.target.value)}
            />
            {nameError && (
              <p className='text-destructive text-xs' role='alert'>
                {nameError}
              </p>
            )}
          </div>
          <div className='space-y-2'>
            <Label htmlFor='subscribe-filename'>文件名（可选）</Label>
            <Input
              id='subscribe-filename'
              placeholder='默认使用订阅名称'
              value={subscribeFilename}
              onChange={(e) => onSubscribeFilenameChange(e.target.value)}
            />
            <p className='text-muted-foreground text-xs'>
              文件将保存到 subscribes 目录，自动添加 .yaml 扩展名
            </p>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='subscribe-description'>说明（可选）</Label>
            <Textarea
              id='subscribe-description'
              placeholder='订阅说明...'
              value={subscribeDescription}
              onChange={(e) => onSubscribeDescriptionChange(e.target.value)}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={onSave} disabled={isPending}>
            {isPending && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {isPermanentSubscribe ? '创建永久订阅' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
