import { Edit, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { SubscribeFile } from '../types'

interface EditConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingConfigFile: SubscribeFile | null
  configContent: string
  onConfigContentChange: (value: string) => void
  isSaving: boolean
  onEditNodes: (file: SubscribeFile) => void
  onSaveConfig: () => void
}

export function EditConfigDialog({
  open,
  onOpenChange,
  editingConfigFile,
  configContent,
  onConfigContentChange,
  isSaving,
  onEditNodes,
  onSaveConfig,
}: EditConfigDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex max-h-[90vh] w-[95vw] flex-col sm:w-[80vw] sm:!max-w-[80vw]'>
        <DialogHeader>
          <DialogTitle>编辑配置 - {editingConfigFile?.name}</DialogTitle>
          <DialogDescription>{editingConfigFile?.filename}</DialogDescription>
          <div className='flex justify-center gap-2 md:justify-end'>
            <Button
              variant='outline'
              size='sm'
              className='flex-1 md:flex-none'
              onClick={() =>
                editingConfigFile && onEditNodes(editingConfigFile)
              }
            >
              <Edit className='mr-2 h-4 w-4' />
              编辑节点
            </Button>
            <Button
              size='sm'
              className='flex-1 md:flex-none'
              onClick={onSaveConfig}
              disabled={isSaving}
            >
              <Save className='mr-2 h-4 w-4' />
              {isSaving ? '保存中...' : '保存'}
            </Button>
          </div>
        </DialogHeader>
        <div className='flex-1 space-y-4 overflow-y-auto'>
          <div className='bg-muted/30 rounded-lg border'>
            <Textarea
              value={configContent}
              onChange={(e) => onConfigContentChange(e.target.value)}
              className='min-h-[400px] resize-none border-0 bg-transparent font-mono text-xs'
              placeholder='加载配置中...'
            />
          </div>
          <div className='flex justify-end gap-2'>
            <Button onClick={onSaveConfig} disabled={isSaving}>
              <Save className='mr-2 h-4 max-w-md' />
              {isSaving ? '保存中...' : '保存'}
            </Button>
          </div>
          <div className='bg-muted/50 rounded-lg border p-4'>
            <h3 className='mb-2 font-semibold'>使用说明</h3>
            <ul className='text-muted-foreground space-y-1 text-sm'>
              <li>• 点击"保存"按钮将修改保存到配置文件</li>
              <li>• 支持直接编辑 YAML 内容</li>
              <li>• 保存前会自动验证 YAML 格式</li>
              <li>• 支持 Clash、Clash Meta、Mihomo 等客户端</li>
            </ul>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
