import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { SUBSCRIPTION_QUERY_KEYS } from '@/hooks/use-subscription-queries'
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
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTable } from '@/components/data-table'

interface LegacyTemplateDialogsProps {
  manageOpen: boolean
  onManageOpenChange: (open: boolean) => void
  oldTemplates: string[]
  directEditFilename: string | null
  onDirectEditClose: () => void
}

export function LegacyTemplateDialogs({
  manageOpen,
  onManageOpenChange,
  oldTemplates,
  directEditFilename,
  onDirectEditClose,
}: LegacyTemplateDialogsProps) {
  const queryClient = useQueryClient()

  const [oldTemplateEditDialogOpen, setOldTemplateEditDialogOpen] =
    useState(false)
  const [editingOldTemplate, setEditingOldTemplate] = useState<string | null>(
    null
  )
  const [oldTemplateContent, setOldTemplateContent] = useState('')
  const [isOldTemplateLoading, setIsOldTemplateLoading] = useState(false)

  const [deletingOldTemplate, setDeletingOldTemplate] = useState<string | null>(
    null
  )

  const [isOldTemplateRenameDialogOpen, setIsOldTemplateRenameDialogOpen] =
    useState(false)
  const [renamingOldTemplate, setRenamingOldTemplate] = useState<string | null>(
    null
  )
  const [newOldTemplateName, setNewOldTemplateName] = useState('')

  const handleEditOldTemplate = async (filename: string) => {
    setEditingOldTemplate(filename)
    setIsOldTemplateLoading(true)
    setOldTemplateEditDialogOpen(true)

    try {
      const response = await api.get(`/api/admin/rule-templates/${filename}`)
      setOldTemplateContent(response.data.content || '')
    } catch (error: any) {
      toast.error(error.response?.data?.error || '获取模板内容失败')
      setOldTemplateEditDialogOpen(false)
      onDirectEditClose()
    } finally {
      setIsOldTemplateLoading(false)
    }
  }

  useEffect(() => {
    if (directEditFilename) {
      void handleEditOldTemplate(directEditFilename)
    }
  }, [directEditFilename])

  const updateOldTemplateMutation = useMutation({
    mutationFn: async ({
      filename,
      content,
    }: {
      filename: string
      content: string
    }) => {
      await api.put(`/api/admin/rule-templates/${filename}`, { content })
    },
    onSuccess: () => {
      setOldTemplateEditDialogOpen(false)
      setEditingOldTemplate(null)
      setOldTemplateContent('')
      onDirectEditClose()
      toast.success('模板已保存')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '保存模板时出错')
    },
  })

  const deleteOldTemplateMutation = useMutation({
    mutationFn: async (filename: string) => {
      await api.delete(`/api/admin/rule-templates/${filename}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.ruleTemplates,
      })
      setDeletingOldTemplate(null)
      toast.success('模板已删除')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '删除模板时出错')
    },
  })

  const uploadOldTemplateMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData()
      formData.append('template', file)
      const response = await api.post(
        '/api/admin/rule-templates/upload',
        formData
      )
      return response.data
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.ruleTemplates,
      })
      toast.success(`模板 ${data.filename} 上传成功`)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '上传模板时出错')
    },
  })

  const renameOldTemplateMutation = useMutation({
    mutationFn: async ({
      oldName,
      newName,
    }: {
      oldName: string
      newName: string
    }) => {
      const response = await api.post('/api/admin/rule-templates/rename', {
        old_name: oldName,
        new_name: newName,
      })
      return response.data
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.ruleTemplates,
      })
      setIsOldTemplateRenameDialogOpen(false)
      setRenamingOldTemplate(null)
      setNewOldTemplateName('')
      toast.success(`模板已重命名为 ${data.filename}`)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '重命名模板时出错')
    },
  })

  const handleSaveOldTemplate = () => {
    if (!editingOldTemplate) return
    updateOldTemplateMutation.mutate({
      filename: editingOldTemplate,
      content: oldTemplateContent,
    })
  }

  const handleUploadOldTemplate = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.yaml,.yml'
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) {
        uploadOldTemplateMutation.mutate(file)
      }
    }
    input.click()
  }

  const handleRenameOldTemplate = (filename: string) => {
    setRenamingOldTemplate(filename)
    setNewOldTemplateName(filename.replace(/\.(yaml|yml)$/, ''))
    setIsOldTemplateRenameDialogOpen(true)
  }

  const handleConfirmRenameOldTemplate = () => {
    if (!renamingOldTemplate || !newOldTemplateName.trim()) return
    renameOldTemplateMutation.mutate({
      oldName: renamingOldTemplate,
      newName: newOldTemplateName.trim(),
    })
  }

  return (
    <>
      {/* 旧模板管理对话框 */}
      <Dialog open={manageOpen} onOpenChange={onManageOpenChange}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>模板管理</DialogTitle>
            <DialogDescription>
              管理 rule_templates 目录下的 YAML 模板文件
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='flex justify-end'>
              <Button
                size='sm'
                onClick={handleUploadOldTemplate}
                disabled={uploadOldTemplateMutation.isPending}
              >
                <Upload className='mr-2 h-4 w-4' />
                {uploadOldTemplateMutation.isPending ? '上传中...' : '上传模板'}
              </Button>
            </div>
            <DataTable
              columns={[
                {
                  header: '文件名',
                  cell: (filename: string) => (
                    <span className='font-medium'>{filename}</span>
                  ),
                },
                {
                  header: '操作',
                  cell: (filename: string) => (
                    <div className='flex items-center gap-1'>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => handleRenameOldTemplate(filename)}
                        title='重命名'
                      >
                        <Pencil className='h-4 w-4' />
                      </Button>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => setDeletingOldTemplate(filename)}
                        title='删除'
                      >
                        <Trash2 className='text-destructive h-4 w-4' />
                      </Button>
                    </div>
                  ),
                },
              ]}
              mobileCard={{
                header: (filename) => (
                  <div className='truncate text-sm font-medium'>{filename}</div>
                ),
                actions: (filename) => (
                  <>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handleRenameOldTemplate(filename)}
                    >
                      <Pencil className='mr-1 h-4 w-4' />
                      重命名
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='text-destructive hover:text-destructive flex-1'
                      onClick={() => setDeletingOldTemplate(filename)}
                    >
                      <Trash2 className='mr-1 h-4 w-4' />
                      删除
                    </Button>
                  </>
                ),
              }}
              data={oldTemplates}
              getRowKey={(filename: string) => filename}
              emptyText='暂无模板文件'
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* 旧模板编辑对话框 */}
      <Dialog
        open={oldTemplateEditDialogOpen}
        onOpenChange={(isOpen) => {
          setOldTemplateEditDialogOpen(isOpen)
          if (!isOpen) {
            setEditingOldTemplate(null)
            onDirectEditClose()
          }
        }}
      >
        <DialogContent className='max-h-[90vh] sm:max-w-[80vw]'>
          <DialogHeader>
            <DialogTitle>编辑模板 - {editingOldTemplate}</DialogTitle>
            <DialogDescription>编辑 YAML 模板文件内容</DialogDescription>
          </DialogHeader>

          <div className='max-h-[60vh] overflow-auto'>
            {isOldTemplateLoading ? (
              <div className='flex items-center justify-center py-8'>
                <span className='text-muted-foreground'>
                  正在加载模板内容...
                </span>
              </div>
            ) : (
              <Textarea
                className='min-h-[400px] font-mono text-xs'
                value={oldTemplateContent}
                onChange={(e) => setOldTemplateContent(e.target.value)}
                placeholder='模板内容'
              />
            )}
          </div>

          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => {
                setOldTemplateEditDialogOpen(false)
                setEditingOldTemplate(null)
                onDirectEditClose()
              }}
            >
              取消
            </Button>
            <Button
              onClick={handleSaveOldTemplate}
              disabled={
                updateOldTemplateMutation.isPending || isOldTemplateLoading
              }
            >
              {updateOldTemplateMutation.isPending ? '保存中...' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 旧模板删除确认对话框 */}
      <ConfirmDialog
        open={deletingOldTemplate !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDeletingOldTemplate(null)
        }}
        title='确认删除'
        desc={`确定要删除模板文件 "${deletingOldTemplate ?? ''}" 吗？此操作不可恢复。`}
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={deleteOldTemplateMutation.isPending}
        handleConfirm={() => {
          if (deletingOldTemplate) {
            deleteOldTemplateMutation.mutate(deletingOldTemplate)
          }
        }}
      />

      {/* 旧模板重命名对话框 */}
      <Dialog
        open={isOldTemplateRenameDialogOpen}
        onOpenChange={setIsOldTemplateRenameDialogOpen}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>重命名模板</DialogTitle>
            <DialogDescription>
              将 "{renamingOldTemplate}" 重命名为新文件名
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-4 py-4'>
            <div className='space-y-2'>
              <Label htmlFor='new-template-name'>新文件名</Label>
              <div className='flex items-center gap-2'>
                <Input
                  id='new-template-name'
                  value={newOldTemplateName}
                  onChange={(e) => setNewOldTemplateName(e.target.value)}
                  placeholder='输入新的模板名称'
                />
                <span className='text-muted-foreground'>.yaml</span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setIsOldTemplateRenameDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              onClick={handleConfirmRenameOldTemplate}
              disabled={
                !newOldTemplateName.trim() ||
                renameOldTemplateMutation.isPending
              }
            >
              {renameOldTemplateMutation.isPending ? '重命名中...' : '确认'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
