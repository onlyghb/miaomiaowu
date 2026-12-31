import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { BRAND_SLUG } from '@/config/brand'
import { Download, Upload, HardDrive, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { getApiErrorMessage } from '@/lib/handle-server-error'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface BackupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function formatFileSize(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex++
  }
  return `${value >= 10 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`
}

export function BackupDialog({ open, onOpenChange }: BackupDialogProps) {
  const [backupFile, setBackupFile] = useState<File | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false)

  // Download backup
  const handleDownload = async () => {
    setIsDownloading(true)
    try {
      const response = await api.get('/api/admin/backup/download', {
        responseType: 'blob',
      })
      const url = window.URL.createObjectURL(new Blob([response.data]))
      const link = document.createElement('a')
      link.href = url
      const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, '-')
        .slice(0, 19)
      link.setAttribute('download', `${BRAND_SLUG}-backup-${timestamp}.zip`)
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
      toast.success('备份下载成功')
    } catch {
      toast.error('备份下载失败')
    } finally {
      setIsDownloading(false)
    }
  }

  // Restore backup
  const restoreMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData()
      formData.append('backup', file)
      return api.post('/api/admin/backup/restore', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
    },
    onSuccess: () => {
      toast.success('备份恢复成功，请刷新页面')
      setRestoreConfirmOpen(false)
      setBackupFile(null)
      onOpenChange(false)
      // Reload page after a short delay
      setTimeout(() => {
        window.location.reload()
      }, 1500)
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, '备份恢复失败'))
    },
  })

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setRestoreConfirmOpen(false)
    }
    onOpenChange(nextOpen)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='flex items-center gap-2'>
              <HardDrive className='size-5' /> 数据备份
            </DialogTitle>
            <DialogDescription>
              备份包含数据库和订阅文件，恢复后页面会自动刷新
            </DialogDescription>
          </DialogHeader>

          <div className='space-y-6'>
            {/* Download backup */}
            <div className='space-y-2'>
              <Label>下载备份</Label>
              <Button
                onClick={handleDownload}
                disabled={isDownloading}
                className='w-full'
              >
                <Download className='mr-2 size-4' />
                {isDownloading ? '正在生成备份...' : '下载当前数据备份'}
              </Button>
            </div>

            {/* Restore backup */}
            <div className='space-y-3'>
              <Label>恢复备份</Label>
              <Input
                type='file'
                accept='.zip'
                onChange={(e) => setBackupFile(e.target.files?.[0] || null)}
                className='cursor-pointer'
              />
              <Button
                onClick={() => backupFile && setRestoreConfirmOpen(true)}
                disabled={!backupFile || restoreMutation.isPending}
                variant='destructive'
                className='w-full'
              >
                <Upload className='mr-2 size-4' />
                {restoreMutation.isPending ? '恢复中...' : '恢复备份'}
              </Button>
              <div className='text-muted-foreground flex items-start gap-2 text-xs'>
                <AlertTriangle className='text-destructive size-4 shrink-0' />
                <span>恢复备份将覆盖当前所有数据，请谨慎操作</span>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={restoreConfirmOpen && Boolean(backupFile)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !restoreMutation.isPending) {
            setRestoreConfirmOpen(false)
          }
        }}
        title={
          <span className='flex items-center gap-2'>
            <AlertTriangle className='text-destructive size-5 shrink-0' />
            确认恢复数据备份？
          </span>
        }
        desc='此操作将立即覆盖当前所有数据库记录和订阅文件，并在完成后自动刷新页面。此操作不可撤销。'
        confirmKeyword='确认恢复'
        confirmKeywordLabel='请输入 确认恢复 以解锁恢复操作'
        confirmKeywordPlaceholder='确认恢复'
        cancelBtnText='取消'
        confirmText={restoreMutation.isPending ? '恢复中...' : '确认恢复'}
        destructive
        isLoading={restoreMutation.isPending}
        handleConfirm={() => {
          if (backupFile) {
            restoreMutation.mutate(backupFile)
          }
        }}
      >
        {backupFile && (
          <div className='bg-muted/40 flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-sm'>
            <span className='truncate font-mono text-xs sm:text-sm'>
              {backupFile.name}
            </span>
            <span className='text-muted-foreground shrink-0 font-mono text-xs'>
              {formatFileSize(backupFile.size)}
            </span>
          </div>
        )}
      </ConfirmDialog>
    </>
  )
}
