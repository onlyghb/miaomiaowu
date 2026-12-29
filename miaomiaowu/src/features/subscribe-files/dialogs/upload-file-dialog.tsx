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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { SubscribeFile, UploadFormState } from '../types'

interface UploadFileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  files: SubscribeFile[]
  uploadForm: UploadFormState
  onUploadFormChange: (form: UploadFormState) => void
  onUploadFileChange: (file: File | null) => void
  isPending: boolean
  onUpload: () => void
}

export function UploadFileDialog({
  open,
  onOpenChange,
  files,
  uploadForm,
  onUploadFormChange,
  onUploadFileChange,
  isPending,
  onUpload,
}: UploadFileDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>上传文件</DialogTitle>
          <DialogDescription>
            上传本地文件作为订阅配置，或覆盖已有订阅的文件内容
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-4 py-4'>
          <div className='space-y-2'>
            <Label>覆盖已有订阅</Label>
            <Select
              value={String(uploadForm.overwrite_id)}
              onValueChange={(val) =>
                onUploadFormChange({
                  ...uploadForm,
                  overwrite_id: Number(val),
                })
              }
            >
              <SelectTrigger>
                <SelectValue placeholder='新建订阅' />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='0'>新建订阅</SelectItem>
                {files.map((f) => (
                  <SelectItem key={f.id} value={String(f.id)}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='flex items-center justify-between'>
            <Label htmlFor='upload-raw-output'>这不是 Clash 配置</Label>
            <Switch
              id='upload-raw-output'
              checked={uploadForm.raw_output}
              onCheckedChange={(checked) =>
                onUploadFormChange({
                  ...uploadForm,
                  raw_output: checked,
                })
              }
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='upload-file'>选择文件 *</Label>
            <Input
              id='upload-file'
              type='file'
              accept={uploadForm.raw_output ? undefined : '.yaml,.yml'}
              onChange={(e) => onUploadFileChange(e.target.files?.[0] || null)}
            />
          </div>
          {uploadForm.overwrite_id === 0 && (
            <>
              <div className='space-y-2'>
                <Label htmlFor='upload-name'>订阅名称（可选）</Label>
                <Input
                  id='upload-name'
                  placeholder='留空则使用文件名'
                  value={uploadForm.name}
                  onChange={(e) =>
                    onUploadFormChange({
                      ...uploadForm,
                      name: e.target.value,
                    })
                  }
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='upload-filename'>文件名（可选）</Label>
                <Input
                  id='upload-filename'
                  placeholder='留空则使用原文件名'
                  value={uploadForm.filename}
                  onChange={(e) =>
                    onUploadFormChange({
                      ...uploadForm,
                      filename: e.target.value,
                    })
                  }
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='upload-description'>说明（可选）</Label>
                <Textarea
                  id='upload-description'
                  placeholder='订阅说明信息'
                  value={uploadForm.description}
                  onChange={(e) =>
                    onUploadFormChange({
                      ...uploadForm,
                      description: e.target.value,
                    })
                  }
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={onUpload} disabled={isPending}>
            {isPending
              ? '上传中...'
              : uploadForm.overwrite_id > 0
                ? '覆盖上传'
                : '上传'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
