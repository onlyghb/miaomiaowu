import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { Pencil, Plus, Save, Star, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { profileQueryFn } from '@/lib/profile'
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const DEFAULT_SINGBOX_TEMPLATE = JSON.stringify(
  {
    log: { level: 'info', timestamp: true },
    dns: {
      servers: [
        { tag: 'google', address: 'tls://8.8.8.8' },
        { tag: 'local', address: '223.5.5.5', detour: 'direct' },
      ],
      final: 'google',
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: 7890,
      },
    ],
    outbounds: [
      {
        type: 'selector',
        tag: 'proxy',
        outbounds: ['auto', '{all}', 'direct'],
      },
      {
        type: 'urltest',
        tag: 'auto',
        outbounds: ['{all}'],
        url: 'https://www.gstatic.com/generate_204',
        interval: '5m',
      },
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      auto_detect_interface: true,
      final: 'proxy',
    },
  },
  null,
  2
)

export const Route = createFileRoute('/templates-v3/')({
  beforeLoad: () => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/' })
    }
  },
  component: SingboxTemplatesPage,
})

function SingboxTemplatesPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [editingName, setEditingName] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState('')
  const [isNewDialogOpen, setIsNewDialogOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newContent, setNewContent] = useState(DEFAULT_SINGBOX_TEMPLATE)
  const [renamingTarget, setRenamingTarget] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deletingTarget, setDeletingTarget] = useState<string | null>(null)

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })
  const isAdmin = Boolean(profile?.is_admin)

  const { data: templateListData, isLoading } = useQuery<{
    templates: string[]
  }>({
    queryKey: ['rule-templates'],
    queryFn: async () => (await api.get('/api/admin/rule-templates')).data,
    enabled: Boolean(auth.accessToken),
  })
  const templates = templateListData?.templates ?? []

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
      setEditingName(null)
      setIsNewDialogOpen(false)
      setNewName('')
      setNewContent(DEFAULT_SINGBOX_TEMPLATE)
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
      setEditingName(name)
      setEditingContent(res.data?.content ?? '')
    } catch (error) {
      handleServerError(error)
    }
  }

  const validateJSON = (text: string): boolean => {
    try {
      JSON.parse(text)
      return true
    } catch (err) {
      toast.error(
        `JSON 格式错误: ${err instanceof Error ? err.message : '无效 JSON'}`
      )
      return false
    }
  }

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-5xl px-4 py-8 pt-24 sm:px-6'>
        <div className='flex flex-wrap items-start justify-between gap-4'>
          <section className='space-y-1.5'>
            <h1 className='text-3xl font-semibold tracking-tight'>
              sing-box 模板管理
            </h1>
            <p className='text-muted-foreground text-sm'>
              管理 sing-box JSON 模板。未指定默认模板时，订阅下发将使用内置的
              sing-box 配置模板。
            </p>
          </section>
          {isAdmin && (
            <div className='flex flex-wrap items-center gap-2'>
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
              <Button size='sm' onClick={() => setIsNewDialogOpen(true)}>
                <Plus className='mr-1.5 size-4' />
                新建模板
              </Button>
            </div>
          )}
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
              <p className='text-muted-foreground text-sm'>加载中...</p>
            ) : templates.length === 0 ? (
              <p className='text-muted-foreground py-8 text-center text-sm'>
                暂无自定义 sing-box 模板。点击右上角「新建模板」或「上传
                .json」添加。
              </p>
            ) : (
              <div className='divide-y rounded-md border'>
                {templates.map((name) => {
                  const isDefault = defaultFilename === name
                  return (
                    <div
                      key={name}
                      className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'
                    >
                      <div className='flex items-center gap-2'>
                        <span className='font-mono text-sm font-medium'>
                          {name}
                        </span>
                        {isDefault && <Badge variant='secondary'>默认</Badge>}
                      </div>
                      <div className='flex items-center gap-1.5'>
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
                            <Button
                              variant='outline'
                              size='sm'
                              onClick={() => void openEditor(name)}
                            >
                              <Pencil className='mr-1.5 size-3.5' />
                              编辑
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

      {/* 新建模板 */}
      <Dialog open={isNewDialogOpen} onOpenChange={setIsNewDialogOpen}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>新建 sing-box 模板</DialogTitle>
            <DialogDescription>
              使用占位符 {'{all}'} 注入所有节点标签，文件名自动补全 .json 后缀。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='new-template-name'>模板文件名</Label>
              <Input
                id='new-template-name'
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder='custom-singbox.json'
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='new-template-content'>JSON 内容</Label>
              <Textarea
                id='new-template-content'
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                rows={16}
                className='font-mono text-xs'
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setIsNewDialogOpen(false)}>
              取消
            </Button>
            <Button
              disabled={!newName.trim() || saveMutation.isPending}
              onClick={() => {
                if (!validateJSON(newContent)) return
                saveMutation.mutate({
                  name: newName.trim(),
                  content: newContent,
                })
              }}
            >
              <Save className='mr-1.5 size-4' />
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑模板 */}
      <Dialog
        open={Boolean(editingName)}
        onOpenChange={(open) => {
          if (!open) setEditingName(null)
        }}
      >
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>编辑模板：{editingName}</DialogTitle>
            <DialogDescription>
              修改 sing-box JSON 模板内容并保存。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={editingContent}
            onChange={(e) => setEditingContent(e.target.value)}
            rows={18}
            className='font-mono text-xs'
          />
          <DialogFooter>
            <Button variant='outline' onClick={() => setEditingName(null)}>
              取消
            </Button>
            <Button
              disabled={saveMutation.isPending}
              onClick={() => {
                if (!editingName || !validateJSON(editingContent)) return
                saveMutation.mutate({
                  name: editingName,
                  content: editingContent,
                })
              }}
            >
              <Save className='mr-1.5 size-4' />
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
