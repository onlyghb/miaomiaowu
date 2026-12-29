import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, FileText, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  ACL4SSR_PRESETS,
  Aethersailor_PRESETS,
  ALL_TEMPLATE_PRESETS,
  type ACL4SSRPreset,
} from '@/lib/template-presets'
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTable } from '@/components/data-table'
import type { Template, TemplateFormData } from '../types'
import { ConfigPreviewDialog } from './config-preview-dialogs'

interface V2TemplateDialogsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  dbTemplates: Template[]
}

const DEFAULT_TEMPLATE_FORM: TemplateFormData = {
  name: '',
  category: 'clash',
  template_url: '',
  rule_source: '',
  use_proxy: false,
  enable_include_all: true,
}

export function V2TemplateDialogs({
  open,
  onOpenChange,
  dbTemplates,
}: V2TemplateDialogsProps) {
  const queryClient = useQueryClient()

  const [isTemplateFormDialogOpen, setIsTemplateFormDialogOpen] =
    useState(false)
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null)
  const [templateFormData, setTemplateFormData] = useState<TemplateFormData>(
    DEFAULT_TEMPLATE_FORM
  )

  const [deletingTemplateId, setDeletingTemplateId] = useState<number | null>(
    null
  )

  const [isTemplatePreviewDialogOpen, setIsTemplatePreviewDialogOpen] =
    useState(false)
  const [templatePreviewContent, setTemplatePreviewContent] = useState('')
  const [isTemplatePreviewLoading, setIsTemplatePreviewLoading] =
    useState(false)

  const [isSourcePreviewDialogOpen, setIsSourcePreviewDialogOpen] =
    useState(false)
  const [sourcePreviewContent, setSourcePreviewContent] = useState('')
  const [sourcePreviewTitle, setSourcePreviewTitle] = useState('')
  const [isSourcePreviewLoading, setIsSourcePreviewLoading] = useState(false)

  const resetTemplateForm = () => {
    setTemplateFormData(DEFAULT_TEMPLATE_FORM)
    setEditingTemplate(null)
  }

  const createTemplateMutation = useMutation({
    mutationFn: async (template: TemplateFormData) => {
      const response = await api.post('/api/admin/templates', template)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.v2Templates,
      })
      setIsTemplateFormDialogOpen(false)
      resetTemplateForm()
      toast.success('模板已创建')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '创建模板时出错')
    },
  })

  const updateTemplateMutation = useMutation({
    mutationFn: async ({
      id,
      ...template
    }: TemplateFormData & { id: number }) => {
      const response = await api.put(`/api/admin/templates/${id}`, template)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.v2Templates,
      })
      setIsTemplateFormDialogOpen(false)
      resetTemplateForm()
      toast.success('模板已更新')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '更新模板时出错')
    },
  })

  const deleteTemplateMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/admin/templates/${id}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.v2Templates,
      })
      setDeletingTemplateId(null)
      toast.success('模板已删除')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '删除模板时出错')
    },
  })

  const handleCreateTemplate = () => {
    resetTemplateForm()
    setIsTemplateFormDialogOpen(true)
  }

  const handleEditTemplate = (template: Template) => {
    setEditingTemplate(template)
    setTemplateFormData({
      name: template.name,
      category: template.category,
      template_url: template.template_url,
      rule_source: template.rule_source,
      use_proxy: template.use_proxy,
      enable_include_all: template.enable_include_all,
    })
    setIsTemplateFormDialogOpen(true)
  }

  const handleDeleteTemplate = (id: number) => {
    setDeletingTemplateId(id)
  }

  const handlePreviewTemplate = async (template: Template) => {
    if (!template.rule_source) {
      toast.error('请先配置规则源')
      return
    }

    setIsTemplatePreviewLoading(true)
    setIsTemplatePreviewDialogOpen(true)

    try {
      const response = await api.post('/api/admin/templates/convert', {
        template_url: template.template_url,
        rule_source: template.rule_source,
        category: template.category,
        use_proxy: template.use_proxy,
        enable_include_all: template.enable_include_all,
      })
      setTemplatePreviewContent(response.data.content)
    } catch (error: any) {
      toast.error(error.response?.data?.error || '生成预览时出错')
      setIsTemplatePreviewDialogOpen(false)
    } finally {
      setIsTemplatePreviewLoading(false)
    }
  }

  const handlePreviewSource = async (template: Template) => {
    if (!template.rule_source) {
      toast.error('请先配置规则源')
      return
    }

    setIsSourcePreviewLoading(true)
    setIsSourcePreviewDialogOpen(true)
    setSourcePreviewTitle(template.name)

    try {
      const response = await api.post('/api/admin/templates/fetch-source', {
        url: template.rule_source,
        use_proxy: template.use_proxy,
      })
      setSourcePreviewContent(response.data.content)
    } catch (error: any) {
      toast.error(error.response?.data?.error || '获取源文件时出错')
      setIsSourcePreviewDialogOpen(false)
    } finally {
      setIsSourcePreviewLoading(false)
    }
  }

  const handleSubmitTemplate = () => {
    if (!templateFormData.name.trim()) {
      toast.error('请输入模板名称')
      return
    }

    if (!templateFormData.rule_source.trim()) {
      toast.error('请输入规则源地址')
      return
    }

    const submitData = {
      ...templateFormData,
      rule_source:
        templateFormData.use_proxy &&
        !templateFormData.rule_source.startsWith('https://1ms.cc/')
          ? `https://1ms.cc/${templateFormData.rule_source}`
          : templateFormData.rule_source,
      category: 'clash' as const,
      enable_include_all: true,
    }

    if (editingTemplate) {
      updateTemplateMutation.mutate({ id: editingTemplate.id, ...submitData })
    } else {
      createTemplateMutation.mutate(submitData)
    }
  }

  const getAvailablePresets = () => {
    const existingNames = new Set(dbTemplates.map((t) => t.name))
    const existingUrls = new Set(dbTemplates.map((t) => t.rule_source))

    const filterPresets = (presets: ACL4SSRPreset[]) =>
      presets.filter(
        (p) => !existingNames.has(p.name) && !existingUrls.has(p.url)
      )

    return {
      aethersailor: filterPresets(Aethersailor_PRESETS),
      acl4ssr: filterPresets(ACL4SSR_PRESETS),
    }
  }

  const handleTemplatePresetSelect = (presetUrl: string) => {
    const preset = ALL_TEMPLATE_PRESETS.find((p) => p.url === presetUrl)
    if (preset) {
      setTemplateFormData({
        ...templateFormData,
        name: preset.name,
        rule_source: preset.url,
      })
    }
  }

  return (
    <>
      {/* 模板管理主对话框 */}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader className='flex flex-row items-center justify-between'>
            <div>
              <DialogTitle>模板管理</DialogTitle>
              <DialogDescription>管理 ACL4SSR 规则模板</DialogDescription>
            </div>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='flex justify-end'>
              <Button onClick={handleCreateTemplate}>
                <Plus className='mr-2 h-4 w-4' />
                新建模板
              </Button>
            </div>
            <DataTable
              columns={[
                {
                  header: '名称',
                  cell: (template: Template) => (
                    <span className='font-medium'>{template.name}</span>
                  ),
                },
                {
                  header: '规则源',
                  cell: (template: Template) => (
                    <span
                      className='text-muted-foreground block max-w-[180px] truncate text-sm'
                      title={template.rule_source}
                    >
                      {template.rule_source
                        ? template.rule_source.split('/').pop()
                        : '未配置'}
                    </span>
                  ),
                },
                {
                  header: '操作',
                  cell: (template: Template) => (
                    <div className='flex items-center gap-1'>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => handlePreviewSource(template)}
                        title='查看源文件'
                      >
                        <FileText className='h-4 w-4' />
                      </Button>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => handlePreviewTemplate(template)}
                        title='预览生成结果'
                      >
                        <Eye className='h-4 w-4' />
                      </Button>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => handleEditTemplate(template)}
                        title='编辑'
                      >
                        <Pencil className='h-4 w-4' />
                      </Button>
                      <Button
                        variant='ghost'
                        size='icon'
                        onClick={() => handleDeleteTemplate(template.id)}
                        title='删除'
                      >
                        <Trash2 className='text-destructive h-4 w-4' />
                      </Button>
                    </div>
                  ),
                },
              ]}
              mobileCard={{
                header: (template) => (
                  <div className='truncate text-sm font-medium'>
                    {template.name}
                  </div>
                ),
                fields: [
                  {
                    label: '规则源',
                    value: (template) => (
                      <span
                        className='text-muted-foreground block truncate'
                        title={template.rule_source}
                      >
                        {template.rule_source
                          ? template.rule_source.split('/').pop()
                          : '未配置'}
                      </span>
                    ),
                  },
                ],
                actions: (template) => (
                  <>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handlePreviewSource(template)}
                      title='查看源文件'
                    >
                      <FileText className='mr-1 h-4 w-4' />
                      源文件
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handlePreviewTemplate(template)}
                      title='预览生成结果'
                    >
                      <Eye className='mr-1 h-4 w-4' />
                      预览
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handleEditTemplate(template)}
                      title='编辑'
                    >
                      <Pencil className='mr-1 h-4 w-4' />
                      编辑
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='text-destructive hover:text-destructive'
                      onClick={() => handleDeleteTemplate(template.id)}
                      title='删除'
                    >
                      <Trash2 className='h-4 w-4' />
                    </Button>
                  </>
                ),
              }}
              data={dbTemplates}
              getRowKey={(template: Template) => template.id}
              emptyText='暂无模板，点击上方按钮创建'
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* 模板表单对话框 */}
      <Dialog
        open={isTemplateFormDialogOpen}
        onOpenChange={setIsTemplateFormDialogOpen}
      >
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {editingTemplate ? '编辑模板' : '新建模板'}
            </DialogTitle>
            <DialogDescription>配置模板名称和规则源地址</DialogDescription>
          </DialogHeader>

          <div className='space-y-4 py-4'>
            <div className='space-y-2'>
              <Label htmlFor='template-name'>
                模板名称 <span className='text-destructive'>*</span>
              </Label>
              <div className='flex gap-2'>
                <Input
                  id='template-name'
                  value={templateFormData.name}
                  onChange={(e) =>
                    setTemplateFormData({
                      ...templateFormData,
                      name: e.target.value,
                    })
                  }
                  placeholder='输入模板名称'
                  className='flex-1'
                />
                {!editingTemplate &&
                  (() => {
                    const available = getAvailablePresets()
                    const hasPresets =
                      available.aethersailor.length > 0 ||
                      available.acl4ssr.length > 0
                    return hasPresets ? (
                      <Select onValueChange={handleTemplatePresetSelect}>
                        <SelectTrigger className='w-[140px]'>
                          <SelectValue placeholder='选择预设' />
                        </SelectTrigger>
                        <SelectContent>
                          {available.aethersailor.length > 0 && (
                            <SelectGroup>
                              <SelectLabel>Aethersailor</SelectLabel>
                              {available.aethersailor.map((preset) => (
                                <SelectItem key={preset.url} value={preset.url}>
                                  {preset.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          )}
                          {available.acl4ssr.length > 0 && (
                            <SelectGroup>
                              <SelectLabel>ACL4SSR</SelectLabel>
                              {available.acl4ssr.map((preset) => (
                                <SelectItem key={preset.url} value={preset.url}>
                                  {preset.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          )}
                        </SelectContent>
                      </Select>
                    ) : null
                  })()}
              </div>
            </div>

            <div className='space-y-2'>
              <Label htmlFor='rule-source'>
                规则源地址 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id='rule-source'
                value={templateFormData.rule_source}
                onChange={(e) =>
                  setTemplateFormData({
                    ...templateFormData,
                    rule_source: e.target.value,
                  })
                }
                placeholder='ACL4SSR 配置 URL'
              />
              <p className='text-muted-foreground text-xs'>
                ACL4SSR 格式的规则配置 URL
              </p>
            </div>

            <div className='flex items-center justify-between'>
              <div className='space-y-0.5'>
                <Label>使用代理下载</Label>
                <p className='text-muted-foreground text-xs'>
                  启用后自动通过 1ms.cc 代理下载
                </p>
              </div>
              <Switch
                checked={templateFormData.use_proxy}
                onCheckedChange={(checked) =>
                  setTemplateFormData({
                    ...templateFormData,
                    use_proxy: checked,
                  })
                }
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setIsTemplateFormDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              onClick={handleSubmitTemplate}
              disabled={
                createTemplateMutation.isPending ||
                updateTemplateMutation.isPending ||
                !templateFormData.name.trim() ||
                !templateFormData.rule_source.trim()
              }
            >
              {(createTemplateMutation.isPending ||
                updateTemplateMutation.isPending) && (
                <Loader2 className='mr-2 h-4 w-4 animate-spin' />
              )}
              {editingTemplate ? '保存' : '创建'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 模板删除确认对话框 */}
      <ConfirmDialog
        open={deletingTemplateId !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDeletingTemplateId(null)
        }}
        title='确认删除'
        desc='确定要删除这个模板吗？此操作无法撤销。'
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={deleteTemplateMutation.isPending}
        handleConfirm={() => {
          if (deletingTemplateId !== null) {
            deleteTemplateMutation.mutate(deletingTemplateId)
          }
        }}
      />

      {/* 模板预览对话框 */}
      <ConfigPreviewDialog
        open={isTemplatePreviewDialogOpen}
        onOpenChange={setIsTemplatePreviewDialogOpen}
        title='配置预览'
        description='生成的配置文件预览'
        content={templatePreviewContent}
        isLoading={isTemplatePreviewLoading}
        loadingText='正在生成预览...'
      />

      {/* 模板源文件预览对话框 */}
      <ConfigPreviewDialog
        open={isSourcePreviewDialogOpen}
        onOpenChange={setIsSourcePreviewDialogOpen}
        title={`源文件预览 - ${sourcePreviewTitle}`}
        content={sourcePreviewContent}
        isLoading={isSourcePreviewLoading}
        loadingText='正在获取源文件...'
        contentClassName='max-h-[80vh] sm:max-w-[75vw]'
      />
    </>
  )
}
