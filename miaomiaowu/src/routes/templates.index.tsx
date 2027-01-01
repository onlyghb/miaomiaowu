import { useMemo, useRef, useState } from 'react'
import { AxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  Copy,
  Download,
  FileCode2,
  GitCompareArrows,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { useProfileQuery } from '@/lib/profile'
import { requireAuth } from '@/lib/route-guards'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { QueryErrorAlert } from '@/components/query-error-alert'
import { generateCloneFilename } from '@/components/templates/singbox-studio-helpers'
import { SingboxTemplateDiffDialog } from '@/components/templates/singbox-template-diff-dialog'
import { SingboxTemplateStudioDialog } from '@/components/templates/singbox-template-studio-dialog'
import {
  DEFAULT_SINGBOX_V114_TEMPLATE,
  type SingboxTemplateSummary,
  type SingboxTemplateValidationResult,
} from '@/components/templates/singbox-template-types'

export const Route = createFileRoute('/templates/')({
  beforeLoad: () => {
    requireAuth()
  },
  component: SingboxTemplatesPage,
})

function SingboxTemplatesPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [studioMode, setStudioMode] = useState<'create' | 'edit' | null>(null)
  const [studioName, setStudioName] = useState('')
  const [studioInitialContent, setStudioInitialContent] = useState(
    DEFAULT_SINGBOX_V114_TEMPLATE
  )
  const [studioValidationError, setStudioValidationError] =
    useState<SingboxTemplateValidationResult | null>(null)
  const [renamingTarget, setRenamingTarget] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deletingTarget, setDeletingTarget] = useState<string | null>(null)
  const [diffTargets, setDiffTargets] = useState<{
    left: string
    right: string
  } | null>(null)

  const { data: profile } = useProfileQuery()
  const isAdmin = Boolean(profile?.is_admin)

  const {
    data: templateListData,
    isLoading,
    isError: isTemplatesError,
    isFetching: isTemplatesFetching,
    refetch: refetchTemplates,
  } = useQuery<{
    templates: string[]
    summaries?: SingboxTemplateSummary[]
  }>({
    queryKey: ['rule-templates'],
    queryFn: async () => (await api.get('/api/admin/rule-templates')).data,
    enabled: Boolean(auth.accessToken),
  })
  const templates = useMemo(
    () => templateListData?.templates ?? [],
    [templateListData?.templates]
  )
  const summaryByName = useMemo(() => {
    const map = new Map<string, SingboxTemplateSummary>()
    for (const s of templateListData?.summaries ?? []) {
      map.set(s.name, s)
    }
    return map
  }, [templateListData?.summaries])

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return templates
    return templates.filter((name) => name.toLowerCase().includes(q))
  }, [templates, searchQuery])

  const { data: defaultTemplateData } = useQuery<{
    default_singbox_template_filename: string
  }>({
    queryKey: ['user-default-template'],
    queryFn: async () => (await api.get('/api/user/default-template')).data,
    enabled: Boolean(auth.accessToken),
  })
  const defaultFilename =
    defaultTemplateData?.default_singbox_template_filename ?? ''

  const setDefaultMutation = useMutation({
    mutationFn: async (filename: string) =>
      (
        await api.put('/api/user/default-template', {
          default_singbox_template_filename: filename,
        })
      ).data,
    onSuccess: (_data, filename) => {
      queryClient.invalidateQueries({ queryKey: ['user-default-template'] })
      toast.success(
        filename
          ? `已设 ${filename} 为默认 sing-box 模板`
          : '已恢复使用内置模板'
      )
    },
    onError: handleServerError,
  })

  const saveMutation = useMutation({
    mutationFn: async ({
      name,
      content,
    }: {
      name: string
      content: string
    }) => {
      const normalized = name.toLowerCase().endsWith('.json')
        ? name
        : `${name}.json`
      return (
        await api.put(
          `/api/admin/rule-templates/${encodeURIComponent(normalized)}`,
          { content }
        )
      ).data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      toast.success('模板保存成功')
      setStudioMode(null)
      setStudioName('')
      setStudioValidationError(null)
    },
    onError: (error) => {
      if (error instanceof AxiosError) {
        const data = error.response?.data as
          | { validation?: SingboxTemplateValidationResult }
          | undefined
        if (data?.validation) {
          setStudioValidationError(data.validation)
        }
      }
      handleServerError(error)
    },
  })

  const cloneMutation = useMutation({
    mutationFn: async (sourceName: string) => {
      const res = await api.get<{ content?: string }>(
        `/api/admin/rule-templates/${encodeURIComponent(sourceName)}`
      )
      const content = res.data?.content ?? ''
      const targetName = generateCloneFilename(sourceName, templates)
      await api.put(
        `/api/admin/rule-templates/${encodeURIComponent(targetName)}`,
        { content }
      )
      return targetName
    },
    onSuccess: (targetName) => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      toast.success(`已克隆模板为 ${targetName}`)
    },
    onError: handleServerError,
  })

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData()
      formData.append('template', file)
      return (
        await api.post('/api/admin/rule-templates/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      ).data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      toast.success('模板上传成功')
    },
    onError: handleServerError,
  })

  const renameMutation = useMutation({
    mutationFn: async ({
      oldName,
      newName: targetName,
    }: {
      oldName: string
      newName: string
    }) =>
      (
        await api.post('/api/admin/rule-templates/rename', {
          old_name: oldName,
          new_name: targetName,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['user-default-template'] })
      toast.success('模板重命名成功')
      setRenamingTarget(null)
    },
    onError: handleServerError,
  })

  const deleteMutation = useMutation({
    mutationFn: async (name: string) =>
      (
        await api.delete(
          `/api/admin/rule-templates/${encodeURIComponent(name)}`
        )
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['user-default-template'] })
      toast.success('模板已删除')
      setDeletingTarget(null)
    },
    onError: handleServerError,
  })

  const openEditor = async (name: string) => {
    try {
      const res = await api.get(
        `/api/admin/rule-templates/${encodeURIComponent(name)}`
      )
      setStudioValidationError(null)
      setStudioName(name)
      setStudioInitialContent(
        res.data?.content ?? DEFAULT_SINGBOX_V114_TEMPLATE
      )
      setStudioMode('edit')
    } catch (error) {
      handleServerError(error)
    }
  }

  const openCreateStudio = () => {
    setStudioValidationError(null)
    setStudioName('singbox_v114_custom.json')
    setStudioInitialContent(DEFAULT_SINGBOX_V114_TEMPLATE)
    setStudioMode('create')
  }

  const handleExportTemplate = async (name: string) => {
    try {
      const res = await api.get<{ content?: string }>(
        `/api/admin/rule-templates/${encodeURIComponent(name)}`
      )
      const content = res.data?.content ?? ''
      const blob = new Blob([content], {
        type: 'application/json;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name.toLowerCase().endsWith('.json')
        ? name
        : `${name}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      toast.success(`已导出 ${name}`)
    } catch (error) {
      handleServerError(error)
    }
  }

  const openDiffModal = (sourceName: string) => {
    const other = templates.find((t) => t !== sourceName) ?? sourceName
    setDiffTargets({ left: sourceName, right: other })
  }

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-5xl px-4 py-8 pt-24 sm:px-6'>
        <div className='flex flex-wrap items-start justify-between gap-4'>
          <section className='space-y-2'>
            <h1 className='text-3xl font-semibold tracking-tight'>
              sing-box 模板管理
            </h1>
            <p className='text-muted-foreground text-sm'>
              管理与编排 sing-box 1.14 JSON 订阅模板。
            </p>
          </section>
          <div className='flex flex-wrap items-center gap-2'>
            {templates.length >= 2 && (
              <Button
                variant='outline'
                size='sm'
                onClick={() => openDiffModal(templates[0])}
              >
                <GitCompareArrows className='mr-1.5 size-4' />
                对比差异
              </Button>
            )}
            {isAdmin && (
              <>
                <input
                  ref={fileInputRef}
                  type='file'
                  accept='.json,application/json'
                  className='hidden'
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) {
                      uploadMutation.mutate(file)
                    }
                    e.target.value = ''
                  }}
                />
                <Button
                  variant='outline'
                  size='sm'
                  disabled={uploadMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className='mr-1.5 size-4' />
                  上传 .json
                </Button>
                <Button size='sm' onClick={openCreateStudio}>
                  <Plus className='mr-1.5 size-4' />
                  新建模板
                </Button>
              </>
            )}
          </div>
        </div>

        <Card className='mt-8'>
          <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <div>
              <CardTitle>模板列表</CardTitle>
              <CardDescription>
                当前默认模板：{defaultFilename || '内置默认模板'} · 共{' '}
                {templates.length} 个模板
              </CardDescription>
            </div>
            <div className='relative w-full sm:w-64'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='搜索模板文件名...'
                aria-label='搜索模板文件名'
                className='h-8 pl-8 text-xs'
              />
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className='space-y-3 rounded-xl border p-4 shadow-xs'
                  >
                    <Skeleton className='h-5 w-48' />
                    <div className='flex items-center gap-2'>
                      <Skeleton className='h-5 w-16' />
                      <Skeleton className='h-5 w-16' />
                      <Skeleton className='h-5 w-20' />
                    </div>
                    <div className='flex items-center gap-1.5 pt-1'>
                      <Skeleton className='h-8 w-20' />
                      <Skeleton className='h-8 w-24' />
                    </div>
                  </div>
                ))}
              </div>
            ) : isTemplatesError ? (
              <QueryErrorAlert
                title='加载模板列表失败'
                description='无法获取 sing-box 模板列表，请检查网络连接后重试。'
                isRetrying={isTemplatesFetching}
                onRetry={() => void refetchTemplates()}
              />
            ) : templates.length === 0 ? (
              <p className='text-muted-foreground py-8 text-center text-sm'>
                暂无自定义 sing-box 模板。点击右上角「新建模板」或「上传
                .json」添加。
              </p>
            ) : filteredTemplates.length === 0 ? (
              <p className='text-muted-foreground py-8 text-center text-sm'>
                未找到匹配「{searchQuery}」的模板文件。
              </p>
            ) : (
              <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
                {filteredTemplates.map((name) => {
                  const isDefault = defaultFilename === name
                  const summary = summaryByName.get(name)
                  return (
                    <div
                      key={name}
                      className='bg-card hover:border-primary/40 flex flex-col justify-between gap-3 rounded-xl border p-4 shadow-xs transition-colors'
                    >
                      <div className='space-y-2.5'>
                        <div className='flex flex-wrap items-start justify-between gap-2'>
                          <div className='flex min-w-0 items-center gap-2'>
                            <FileCode2 className='text-primary size-4 shrink-0' />
                            <span className='truncate font-mono text-sm font-semibold'>
                              {name}
                            </span>
                            {isDefault && (
                              <Badge variant='secondary' className='shrink-0'>
                                默认
                              </Badge>
                            )}
                          </div>

                          {summary &&
                            (summary.valid ? (
                              <Badge
                                variant='secondary'
                                className='shrink-0 gap-1 bg-teal-500/15 text-[11px] text-teal-700 dark:text-teal-300'
                              >
                                <ShieldCheck className='size-3' />
                                1.14 有效
                              </Badge>
                            ) : (
                              <Badge
                                variant='secondary'
                                className='bg-destructive/15 text-destructive shrink-0 gap-1 text-[11px]'
                              >
                                <AlertTriangle className='size-3' />
                                {summary.error_count} 错误
                                {summary.deprecated_count > 0
                                  ? ` · ${summary.deprecated_count} 弃用`
                                  : ''}
                              </Badge>
                            ))}
                        </div>

                        {summary && (
                          <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]'>
                            <span className='bg-muted/60 rounded-md border px-2 py-0.5'>
                              出站 {summary.outbound_count}
                            </span>
                            <span className='bg-muted/60 rounded-md border px-2 py-0.5'>
                              规则 {summary.rule_count}
                            </span>
                            {summary.dns_server_count > 0 && (
                              <span className='bg-muted/60 rounded-md border px-2 py-0.5'>
                                DNS {summary.dns_server_count}
                              </span>
                            )}
                            {summary.endpoint_count > 0 && (
                              <span className='bg-muted/60 rounded-md border px-2 py-0.5'>
                                端点 {summary.endpoint_count}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className='flex flex-wrap items-center justify-between gap-1.5 border-t pt-3'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <Button
                            variant={isDefault ? 'secondary' : 'outline'}
                            size='sm'
                            className='h-7 px-2 text-xs'
                            disabled={setDefaultMutation.isPending}
                            onClick={() =>
                              setDefaultMutation.mutate(isDefault ? '' : name)
                            }
                          >
                            <Star
                              className={`mr-1 size-3.5 ${isDefault ? 'fill-current' : ''}`}
                            />
                            {isDefault ? '取消默认' : '设为默认'}
                          </Button>
                          <Button
                            variant='outline'
                            size='sm'
                            className='h-7 px-2 text-xs'
                            onClick={() => void handleExportTemplate(name)}
                          >
                            <Download className='mr-1 size-3.5' />
                            导出
                          </Button>
                          {templates.length >= 2 && (
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-7 px-2 text-xs'
                              onClick={() => openDiffModal(name)}
                            >
                              <GitCompareArrows className='mr-1 size-3.5' />
                              对比
                            </Button>
                          )}
                        </div>

                        {isAdmin && (
                          <div className='flex flex-wrap items-center gap-1'>
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-7 px-2 text-xs'
                              onClick={() => void openEditor(name)}
                            >
                              <Pencil className='mr-1 size-3.5' />
                              编辑
                            </Button>
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-7 px-2 text-xs'
                              disabled={cloneMutation.isPending}
                              onClick={() => cloneMutation.mutate(name)}
                            >
                              <Copy className='mr-1 size-3.5' />
                              克隆
                            </Button>
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-7 px-2 text-xs'
                              onClick={() => {
                                setRenamingTarget(name)
                                setRenameValue(name)
                              }}
                            >
                              重命名
                            </Button>
                            <Button
                              variant='ghost'
                              size='icon'
                              className='text-destructive hover:text-destructive size-7'
                              title='删除模板'
                              aria-label={`删除模板 ${name}`}
                              onClick={() => setDeletingTarget(name)}
                            >
                              <Trash2 className='size-3.5' />
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </main>

      {/* sing-box 1.14 Visual Template Studio (Create / Edit) */}
      <SingboxTemplateStudioDialog
        open={studioMode !== null}
        mode={studioMode ?? 'edit'}
        filename={studioName}
        initialContent={studioInitialContent}
        isSaving={saveMutation.isPending}
        externalValidation={studioValidationError}
        onFilenameChange={setStudioName}
        onOpenChange={(open) => {
          if (!open) {
            setStudioMode(null)
            setStudioValidationError(null)
          }
        }}
        onSave={(name, content) => {
          saveMutation.mutate({ name, content })
        }}
      />

      {/* 模板差异对比 */}
      <SingboxTemplateDiffDialog
        open={Boolean(diffTargets)}
        templates={templates}
        initialLeft={diffTargets?.left ?? ''}
        initialRight={diffTargets?.right ?? ''}
        onOpenChange={(open) => {
          if (!open) setDiffTargets(null)
        }}
      />

      {/* 重命名模板 */}
      <Dialog
        open={Boolean(renamingTarget)}
        onOpenChange={(open) => {
          if (!open) setRenamingTarget(null)
        }}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>重命名模板</DialogTitle>
            <DialogDescription>
              将 {renamingTarget} 重命名为新的 .json 文件名。
            </DialogDescription>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            placeholder='new-name.json'
          />
          <DialogFooter>
            <Button variant='outline' onClick={() => setRenamingTarget(null)}>
              取消
            </Button>
            <Button
              disabled={!renameValue.trim() || renameMutation.isPending}
              onClick={() => {
                if (!renamingTarget) return
                renameMutation.mutate({
                  oldName: renamingTarget,
                  newName: renameValue.trim(),
                })
              }}
            >
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认 */}
      <AlertDialog
        open={Boolean(deletingTarget)}
        onOpenChange={(open) => {
          if (!open) setDeletingTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除模板？</AlertDialogTitle>
            <AlertDialogDescription>
              即将永久删除模板「{deletingTarget}」，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deletingTarget) {
                  deleteMutation.mutate(deletingTarget)
                }
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
