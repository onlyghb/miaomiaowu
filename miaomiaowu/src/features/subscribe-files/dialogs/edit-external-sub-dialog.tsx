import type { Dispatch, SetStateAction } from 'react'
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
import type { EditExternalSubFormState, ExternalSubscription } from '../types'

interface EditExternalSubDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingExternalSub: ExternalSubscription | null
  form: EditExternalSubFormState
  onFormChange: Dispatch<SetStateAction<EditExternalSubFormState>>
  isPending: boolean
  onSave: () => void
}

export function EditExternalSubDialog({
  open,
  onOpenChange,
  editingExternalSub,
  form,
  onFormChange,
  isPending,
  onSave,
}: EditExternalSubDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>编辑外部订阅</DialogTitle>
          <DialogDescription>
            修改外部订阅的地址、节点名前缀和流量统计方式
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-4'>
          <div className='space-y-2'>
            <Label>订阅地址</Label>
            <Input
              value={form.url}
              onChange={(e) =>
                onFormChange((prev) => ({
                  ...prev,
                  url: e.target.value,
                }))
              }
              placeholder='https://example.com/subscribe'
            />
          </div>
          <div className='space-y-2'>
            <div className='flex items-center justify-between gap-2'>
              <Label htmlFor='edit-sub-name-prefix'>节点名前缀</Label>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-xs'
                onClick={() => {
                  const name = (editingExternalSub?.name || '').trim()
                  if (!name) return
                  onFormChange((prev) => ({
                    ...prev,
                    name_prefix: `〖${name}〗`,
                  }))
                }}
              >
                使用订阅名
              </Button>
            </div>
            <Input
              id='edit-sub-name-prefix'
              value={form.name_prefix}
              onChange={(e) =>
                onFormChange((prev) => ({
                  ...prev,
                  name_prefix: e.target.value,
                }))
              }
              placeholder='例如 〖机场A〗，留空则不加前缀'
              className='font-mono text-sm'
            />
            <p className='text-muted-foreground text-xs'>
              给节点名加前缀，例如〖机场A〗香港。保存后立即生效。
            </p>
          </div>
          <div className='space-y-2'>
            <Label>流量统计方式</Label>
            <Select
              value={form.traffic_mode}
              onValueChange={(value: 'download' | 'upload' | 'both' | 'none') =>
                onFormChange((prev) => ({
                  ...prev,
                  traffic_mode: value,
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='both'>上下行 (download + upload)</SelectItem>
                <SelectItem value='download'>仅下行 (download)</SelectItem>
                <SelectItem value='upload'>仅上行 (upload)</SelectItem>
                <SelectItem value='none'>不统计 (none)</SelectItem>
              </SelectContent>
            </Select>
            <p className='text-muted-foreground text-xs'>
              选择如何计算已用流量：上下行为两者相加，仅下行或仅上行则只计算对应流量
            </p>
          </div>
          <div className='space-y-2 rounded-md border p-3'>
            <div className='flex items-center justify-between gap-3'>
              <div className='space-y-1'>
                <Label
                  htmlFor='edit-sub-auto-update'
                  className='cursor-pointer text-sm font-medium'
                >
                  定时更新此订阅
                </Label>
                <p className='text-muted-foreground text-xs'>
                  开启后服务端按间隔自动拉取并同步节点
                </p>
              </div>
              <Switch
                id='edit-sub-auto-update'
                checked={form.auto_update}
                onCheckedChange={(checked) =>
                  onFormChange((prev) => ({
                    ...prev,
                    auto_update: checked,
                  }))
                }
              />
            </div>
            {form.auto_update && (
              <div className='flex flex-wrap items-center gap-2 pt-1'>
                <Label
                  htmlFor='edit-sub-update-interval'
                  className='text-sm whitespace-nowrap'
                >
                  更新间隔
                </Label>
                <Select
                  value={String(form.update_interval_minutes)}
                  onValueChange={(v) =>
                    onFormChange((prev) => ({
                      ...prev,
                      update_interval_minutes: Number(v),
                    }))
                  }
                >
                  <SelectTrigger
                    id='edit-sub-update-interval'
                    className='w-[160px]'
                  >
                    <SelectValue placeholder='选择间隔' />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='30'>30 分钟</SelectItem>
                    <SelectItem value='60'>1 小时</SelectItem>
                    <SelectItem value='180'>3 小时</SelectItem>
                    <SelectItem value='360'>6 小时</SelectItem>
                    <SelectItem value='720'>12 小时</SelectItem>
                    <SelectItem value='1440'>24 小时</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={onSave} disabled={isPending || !form.url}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
