import { useRef, useState } from 'react'
import { AxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowLeft,
  FilePlus2,
  Loader2,
  Pencil,
  Plus,
  Star,
  Trash2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { useProfileQuery } from '@/lib/profile'
import { requireAdmin } from '@/lib/route-guards'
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
import { SingboxTemplateStudioDialog } from '@/components/templates/singbox-template-studio-dialog'
import {
  DEFAULT_SINGBOX_V114_TEMPLATE,
  type SingboxTemplateValidationResult,
} from '@/components/templates/singbox-template-types'

export const Route = createFileRoute('/templates/')({
  beforeLoad: async ({ context }) => {
    await requireAdmin(context.queryClient, {
      missingTokenRedirect: '/login',
      errorRedirect: '/login',
      nonAdminRedirect: '/subscription',
      fetchMode: 'fetch',
    })
  },
  component: SingboxTemplatesPage,
})

type TemplateUsageSummary = {
  subscription_count: number
  user_default_count: number
}

type TemplateSubscriptionRef = {
  id: number
  name: string
  filename: string
  all_nodes: boolean
}

type TemplateReferencesResponse = {
  subscriptions: TemplateSubscriptionRef[]
  user_default_count: number
}

const MAX_DISPLAY_SUBSCRIPTIONS = 12

function TemplateImpactBox({
  mode,
  isPending,
  isError,
  references,
}: {
  mode: 'rename' | 'delete'
  isPending: boolean
  isError: boolean
  references?: TemplateReferencesResponse
}) {
  const subs = references?.subscriptions ?? []
  const userDefaultCount = references?.user_default_count ?? 0
  const visibleSubs = subs.slice(0, MAX_DISPLAY_SUBSCRIPTIONS)
  const hiddenCount = Math.max(0, subs.length - visibleSubs.length)
  const hasAllNodes = subs.some((s) => s.all_nodes)
  const hasAnyRef = subs.length > 0 || userDefaultCount > 0

  return (
    <div className='rounded-lg border p-3 text-xs'>
      {isPending ? (
        <div className='text-muted-foreground flex items-center gap-2'>
          <Loader2 className='size-3.5 animate-spin' />
          <span>正在检查模板引用...</span>
        </div>
      ) : isError ? (
        <div className='text-destructive flex items-start gap-2'>
          <AlertTriangle className='mt-0.5 size-4 shrink-0' />
          <span>
            {mode === 'rename'
              ? '无法获取模板引用列表。重命名后服务端仍会尝试同步更新所有关联订阅与用户默认模板。'
              : '无法获取模板引用列表。确认删除时将自动清除关联订阅与用户默认绑定，请谨慎操作。'}
          </span>
        </div>
      ) : hasAnyRef ? (
        <div className='space-y-2'>
          <div
            className={
              mode === 'delete'
                ? 'text-destructive flex items-start gap-2 font-medium'
                : 'text-foreground flex items-start gap-2 font-medium'
            }
          >
            <AlertTriangle className='mt-0.5 size-4 shrink-0' />
            <span>
              {mode === 'rename'
                ? `该模板当前关联了 ${subs.length} 个订阅${userDefaultCount > 0 ? `及 ${userDefaultCount} 位用户的默认设置` : ''}，重命名将同步更新所有引用：`
                : `该模板当前关联了 ${subs.length} 个订阅${userDefaultCount > 0 ? `及 ${userDefaultCount} 位用户的默认设置` : ''}，删除前将自动清除这些绑定：`}
            </span>
          </div>
          {mode === 'delete' && hasAllNodes ? (
            <p className='text-destructive pl-6'>
              包含「全部节点」动态订阅，清除绑定后这些订阅将回退为内置规则生成，避免拉取时出现
              500 错误。
            </p>
          ) : null}
          {subs.length > 0 ? (
            <div className='flex flex-wrap gap-1.5 pl-6'>
              {visibleSubs.map((sub) => (
                <Badge
                  key={sub.id}
                  variant='secondary'
                  className='hover:bg-secondary/80 font-normal'
                  asChild
                >
                  <Link
                    to='/subscription'
                    search={{ focus: String(sub.id) }}
                    title={`在订阅中心查看 ${sub.name}`}
                  >
                    {sub.name}
                    {sub.all_nodes ? ' (全部节点)' : ''}
                  </Link>
                </Badge>
              ))}
              {hiddenCount > 0 ? (
                <Badge variant='outline' className='font-normal'>
                  +{hiddenCount} 个
                </Badge>
              ) : null}
            </div>
          ) : null}
          {userDefaultCount > 0 && subs.length === 0 ? (
            <p className='text-muted-foreground pl-6'>
              共有 {userDefaultCount} 位用户将该模板设为默认 sing-box 模板。
            </p>
          ) : null}
        </div>
      ) : (
        <p className='text-muted-foreground'>
          当前没有订阅或用户默认设置引用该模板，操作不会影响现有订阅。
        </p>
      )}
    </div>
  )
}

function SingboxTemplatesPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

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
    usage?: Record<string, TemplateUsageSummary>
  }>({
    queryKey: ['rule-templates'],
    queryFn: async () => (await api.get('/api/admin/rule-templates')).data,
    enabled: Boolean(auth.accessToken && isAdmin),
  })
  const templates = templateListData?.templates ?? []
  const usageMap = templateListData?.usage ?? {}

  const activeImpactTarget = renamingTarget ?? deletingTarget
  const {
    data: targetReferences,
    isPending: isTargetRefsPending,
    isError: isTargetRefsError,
  } = useQuery<TemplateReferencesResponse>({
    queryKey: ['rule-template-references', activeImpactTarget],
    queryFn: async () => {
      if (!activeImpactTarget) {
        return { subscriptions: [], user_default_count: 0 }
      }
      const res = await api.get(
        `/api/admin/rule-templates/${encodeURIComponent(activeImpactTarget)}/references`
      )
      return res.data as TemplateReferencesResponse
    },
    enabled:
      Boolean(auth.accessToken) && isAdmin && Boolean(activeImpactTarget),
    staleTime: 10 * 1000,
  })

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
      queryClient.invalidateQueries({ queryKey: ['admin-subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      toast.success('模板重命名成功')
      setRenamingTarget(null)
    },
    onError: handleServerError,
  })

  const deleteMutation = useMutation({
    mutationFn: async ({
      name,
      clearBindings,
    }: {
      name: string
      clearBindings: boolean
    }) =>
      (
        await api.delete(
          `/api/admin/rule-templates/${encodeURIComponent(name)}${clearBindings ? '?clear_bindings=true' : ''}`
        )
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['user-default-template'] })
      queryClient.invalidateQueries({ queryKey: ['admin-subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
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

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-5xl px-4 py-8 pt-24 sm:px-6'>
        <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between'>
          <section className='min-w-0 flex-1 space-y-2'>
            <h1 className='text-3xl font-semibold tracking-tight'>
              sing-box 模板管理
            </h1>
            <p className='text-muted-foreground text-sm'>
              管理与编排 sing-box 1.14 JSON 订阅模板。
            </p>
          </section>
          <div className='flex flex-wrap items-center gap-2'>
            <Button variant='outline' size='sm' asChild>
              <Link to='/subscription'>
                <ArrowLeft className='mr-1.5 size-4' />
                返回订阅中心
              </Link>
            </Button>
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
          <CardHeader>
            <CardTitle>模板列表</CardTitle>
            <CardDescription>
              当前默认模板：{defaultFilename || '内置默认模板'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className='divide-y rounded-md border'>
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className='flex items-center justify-between gap-3 px-4 py-3'
                  >
                    <Skeleton className='h-5 w-48' />
                    <div className='flex items-center gap-1.5'>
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
            ) : (
              <div className='divide-y rounded-md border'>
                {templates.map((name) => {
                  const isDefault = defaultFilename === name
                  const usage = usageMap[name]
                  const boundSubs = usage?.subscription_count ?? 0
                  const boundUsers = usage?.user_default_count ?? 0
                  return (
                    <div
                      key={name}
                      className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'
                    >
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='font-mono text-sm font-medium'>
                          {name}
                        </span>
                        {isDefault && <Badge variant='secondary'>默认</Badge>}
                        {isAdmin && boundSubs > 0 ? (
                          <Badge variant='outline' className='text-xs'>
                            已绑定 {boundSubs} 个订阅
                          </Badge>
                        ) : null}
                        {isAdmin && boundUsers > 0 ? (
                          <Badge
                            variant='outline'
                            className='text-muted-foreground text-xs'
                          >
                            {boundUsers} 位默认
                          </Badge>
                        ) : null}
                      </div>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <Button
                          variant={isDefault ? 'secondary' : 'outline'}
                          size='sm'
                          disabled={setDefaultMutation.isPending}
                          onClick={() =>
                            setDefaultMutation.mutate(isDefault ? '' : name)
                          }
                        >
                          <Star
                            className={`mr-1.5 size-3.5 ${isDefault ? 'fill-current' : ''}`}
                          />
                          {isDefault ? '取消默认' : '设为默认'}
                        </Button>
                        {isAdmin && (
                          <>
                            <Button variant='outline' size='sm' asChild>
                              <Link
                                to='/subscription'
                                search={{ action: 'create', template: name }}
                              >
                                <FilePlus2 className='mr-1.5 size-3.5' />
                                创建订阅
                              </Link>
                            </Button>
                            <Button
                              variant='outline'
                              size='sm'
                              onClick={() => void openEditor(name)}
                            >
                              <Pencil className='mr-1.5 size-3.5' />
                              可视化编辑
                            </Button>
                            <Button
                              variant='outline'
                              size='sm'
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
                              aria-label={`删除模板 ${name}`}
                              className='text-destructive hover:text-destructive'
                              onClick={() => setDeletingTarget(name)}
                            >
                              <Trash2 className='size-4' />
                            </Button>
                          </>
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

      {/* 重命名模板 */}
      <Dialog
        open={Boolean(renamingTarget)}
        onOpenChange={(open) => {
          if (!open && !renameMutation.isPending) setRenamingTarget(null)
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
          <TemplateImpactBox
            mode='rename'
            isPending={isTargetRefsPending}
            isError={isTargetRefsError}
            references={targetReferences}
          />
          <DialogFooter>
            <Button
              variant='outline'
              disabled={renameMutation.isPending}
              onClick={() => setRenamingTarget(null)}
            >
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
              {renameMutation.isPending ? (
                <>
                  <Loader2 className='mr-2 size-4 animate-spin' />
                  重命名中...
                </>
              ) : (
                '确认'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认 */}
      <AlertDialog
        open={Boolean(deletingTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeletingTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除模板？</AlertDialogTitle>
            <AlertDialogDescription>
              即将永久删除模板「{deletingTarget}」，此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <TemplateImpactBox
            mode='delete'
            isPending={isTargetRefsPending}
            isError={isTargetRefsError}
            references={targetReferences}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
              onClick={(event) => {
                event.preventDefault()
                if (!deletingTarget) return
                const hasRefs =
                  isTargetRefsError ||
                  (targetReferences?.subscriptions.length ?? 0) > 0 ||
                  (targetReferences?.user_default_count ?? 0) > 0
                deleteMutation.mutate({
                  name: deletingTarget,
                  clearBindings: hasRefs,
                })
              }}
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className='mr-2 size-4 animate-spin' />
                  删除中...
                </>
              ) : (targetReferences?.subscriptions.length ?? 0) > 0 ||
                (targetReferences?.user_default_count ?? 0) > 0 ? (
                '清除绑定并删除'
              ) : (
                '确认删除'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
