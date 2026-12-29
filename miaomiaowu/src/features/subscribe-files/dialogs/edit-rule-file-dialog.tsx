import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { SubscribeFile } from '../types'

interface EditRuleFileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingFile: SubscribeFile | null
  editorValue: string
  onEditorValueChange: (value: string) => void
  isDirty: boolean
  validationError: string | null
  isLoading: boolean
  isSaving: boolean
  latestVersion?: number
  onSave: () => void
  onReset: () => void
}

export function EditRuleFileDialog({
  open,
  onOpenChange,
  editingFile,
  editorValue,
  onEditorValueChange,
  isDirty,
  validationError,
  isLoading,
  isSaving,
  latestVersion,
  onSave,
  onReset,
}: EditRuleFileDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex h-[90vh] max-w-4xl flex-col p-0'>
        <DialogHeader className='px-6 pt-6'>
          <DialogTitle>{editingFile?.name || '编辑文件'}</DialogTitle>
          <DialogDescription>
            编辑 {editingFile?.filename} 的内容，会自动验证 YAML 格式
          </DialogDescription>
        </DialogHeader>

        <div className='flex flex-1 flex-col overflow-hidden px-6'>
          <div className='flex items-center gap-3 py-4'>
            <Button
              size='sm'
              onClick={onSave}
              disabled={!editingFile || !isDirty || isSaving || isLoading}
            >
              {isSaving ? '保存中...' : '保存修改'}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={!isDirty || isLoading || isSaving}
              onClick={onReset}
            >
              还原修改
            </Button>
            {latestVersion ? (
              <Badge variant='secondary'>版本 v{latestVersion}</Badge>
            ) : null}
          </div>

          {validationError ? (
            <div className='border-destructive/60 bg-destructive/10 text-destructive mb-4 rounded-md border p-3 text-sm'>
              {validationError}
            </div>
          ) : null}

          <div className='bg-muted/20 mb-4 flex-1 overflow-hidden rounded-lg border'>
            {isLoading ? (
              <div className='text-muted-foreground p-4 text-center'>
                加载中...
              </div>
            ) : (
              <Textarea
                value={editorValue}
                onChange={(event) => onEditorValueChange(event.target.value)}
                className='h-full w-full resize-none border-0 bg-transparent font-mono text-sm focus-visible:ring-0 focus-visible:ring-offset-0'
                disabled={!editingFile || isSaving}
                spellCheck={false}
              />
            )}
          </div>
        </div>

        <DialogFooter className='px-6 pb-6'>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
