import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileCode2, Globe, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  type DialogCloseGuardState,
  useGuardedDialogClose,
} from '@/hooks/use-guarded-dialog-close'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { isSubscriptionImportDirty } from '@/components/subscription/subscription-dialog-guards'
import { type AdminSubscribeFile } from '@/components/subscription/subscription-form-dialog'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

export type ImportDialogTab = 'import' | 'upload' | 'config'

const NEW_UPLOAD_TARGET = '__new__'

type SubscriptionImportDialogProps = {
  open: boolean
  initialTab: ImportDialogTab
  onOpenChange: (open: boolean) => void
  existingFiles: AdminSubscribeFile[]
}

export function SubscriptionImportDialog({
  open,
  initialTab,
  onOpenChange,
  existingFiles,
}: SubscriptionImportDialogProps) {
  const {
    confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
          {open ? (
            <SubscriptionImportInner
              key={`${initialTab}-${open}`}
              initialTab={initialTab}
              existingFiles={existingFiles}
              onGuardStateChange={setGuardState}
              onRequestClose={requestClose}
              onForceClose={forceClose}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <UnsavedChangesAlertDialog
        open={confirmDiscardOpen}
        onCancel={handleCancelDiscard}
        onDiscard={handleConfirmDiscard}
      />
    </>
  )
}

function SubscriptionImportInner({
  initialTab,
  existingFiles,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
}: {
  initialTab: ImportDialogTab
  existingFiles: AdminSubscribeFile[]
  onGuardStateChange: (state: DialogCloseGuardState) => void
  onRequestClose: () => void
  onForceClose: () => void
}) {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<ImportDialogTab>(initialTab)

  // Tab 1: Remote import state
  const [importName, setImportName] = useState('')
  const [importUrl, setImportUrl] = useState('')
  const [importFilename, setImportFilename] = useState('')
  const [importDescription, setImportDescription] = useState('')

  // Tab 2: Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [overwriteId, setOverwriteId] = useState<string>(NEW_UPLOAD_TARGET)
  const [rawOutput, setRawOutput] = useState(false)
  const [uploadName, setUploadName] = useState('')
  const [uploadFilename, setUploadFilename] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')

  // Tab 3: Create from config state
  const [configName, setConfigName] = useState('')
  const [configFilename, setConfigFilename] = useState('')
  const [configDescription, setConfigDescription] = useState('')
  const [configContent, setConfigContent] = useState('')

  const [formError, setFormError] = useState<string | null>(null)

  const invalidateLists = () => {
    void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-subscribe-files'] })
  }

  const importMutation = useMutation({
    mutationFn: async () => {
      const response = await api.post('/api/admin/subscribe-files/import', {
        name: importName.trim(),
        url: importUrl.trim(),
        filename: importFilename.trim(),
        description: importDescription.trim(),
      })
      return response.data
    },
    onSuccess: () => {
      invalidateLists()
      toast.success('远程订阅导入成功')
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!uploadFile) {
        throw new Error('请选择要上传的文件')
      }
      const formData = new FormData()
      formData.append('file', uploadFile)
      formData.append('raw_output', rawOutput ? 'true' : 'false')

      if (overwriteId !== NEW_UPLOAD_TARGET) {
        formData.append('overwrite_id', overwriteId)
      } else {
        if (uploadName.trim()) {
          formData.append('name', uploadName.trim())
        }
        if (uploadFilename.trim()) {
          formData.append('filename', uploadFilename.trim())
        }
        if (uploadDescription.trim()) {
          formData.append('description', uploadDescription.trim())
        }
      }

      const response = await api.post(
        '/api/admin/subscribe-files/upload',
        formData
      )
      return response.data
    },
    onSuccess: () => {
      invalidateLists()
      toast.success(
        overwriteId !== NEW_UPLOAD_TARGET
          ? '订阅文件已覆盖更新'
          : '订阅文件上传成功'
      )
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const createFromConfigMutation = useMutation({
    mutationFn: async () => {
      const response = await api.post(
        '/api/admin/subscribe-files/create-from-config',
        {
          name: configName.trim(),
          filename: configFilename.trim(),
          description: configDescription.trim(),
          content: configContent,
        }
      )
      return response.data
    },
    onSuccess: () => {
      invalidateLists()
      toast.success('已从配置创建订阅')
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const isPending =
    importMutation.isPending ||
    uploadMutation.isPending ||
    createFromConfigMutation.isPending

  const isDirty = isSubscriptionImportDirty({
    importName,
    importUrl,
    importFilename,
    importDescription,
    hasUploadFile: Boolean(uploadFile),
    overwriteId,
    defaultOverwriteId: NEW_UPLOAD_TARGET,
    rawOutput,
    uploadName,
    uploadFilename,
    uploadDescription,
    configName,
    configFilename,
    configDescription,
    configContent,
  })

  useEffect(() => {
    onGuardStateChange({ isDirty, isPending })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, isPending, onGuardStateChange])

  const isOverwriteMode = overwriteId !== NEW_UPLOAD_TARGET

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)

    if (activeTab === 'import') {
      if (!importName.trim()) {
        setFormError('请输入订阅名称')
        return
      }
      if (!importUrl.trim()) {
        setFormError('请输入远程订阅 URL')
        return
      }
      if (!/^https?:\/\//i.test(importUrl.trim())) {
        setFormError('订阅 URL 需以 http:// 或 https:// 开头')
        return
      }
      importMutation.mutate()
      return
    }

    if (activeTab === 'upload') {
      if (!uploadFile) {
        setFormError('请选择要上传的订阅文件')
        return
      }
      uploadMutation.mutate()
      return
    }

    if (!configName.trim()) {
      setFormError('请输入订阅名称')
      return
    }
    if (!configContent.trim()) {
      setFormError('请输入配置内容')
      return
    }
    createFromConfigMutation.mutate()
  }

  return (
    <form onSubmit={handleSubmit} className='space-y-5'>
      <DialogHeader>
        <DialogTitle>导入 / 上传订阅</DialogTitle>
        <DialogDescription>
          支持从远程 URL
          导入、上传本地文件（或覆盖已有订阅），以及直接粘贴配置创建订阅。
        </DialogDescription>
      </DialogHeader>

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setFormError(null)
          setActiveTab(value as ImportDialogTab)
        }}
      >
        <TabsList className='grid w-full grid-cols-3'>
          <TabsTrigger value='import' disabled={isPending}>
            <Globe className='mr-1.5 size-3.5' />
            远程导入
          </TabsTrigger>
          <TabsTrigger value='upload' disabled={isPending}>
            <Upload className='mr-1.5 size-3.5' />
            上传文件
          </TabsTrigger>
          <TabsTrigger value='config' disabled={isPending}>
            <FileCode2 className='mr-1.5 size-3.5' />
            从配置创建
          </TabsTrigger>
        </TabsList>

        <TabsContent value='import' className='mt-4 space-y-4'>
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='import-name'>
                订阅名称 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id='import-name'
                value={importName}
                onChange={(e) => {
                  setFormError(null)
                  setImportName(e.target.value)
                }}
                placeholder='例如：远程机场订阅'
                disabled={isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='import-filename'>文件名（可选）</Label>
              <Input
                id='import-filename'
                value={importFilename}
                onChange={(e) => setImportFilename(e.target.value)}
                placeholder='留空自动从响应头或时间戳生成'
                disabled={isPending}
              />
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='import-url'>
              订阅 URL <span className='text-destructive'>*</span>
            </Label>
            <Input
              id='import-url'
              type='url'
              value={importUrl}
              onChange={(e) => {
                setFormError(null)
                setImportUrl(e.target.value)
              }}
              placeholder='https://example.com/subscribe'
              disabled={isPending}
            />
            <p className='text-muted-foreground text-[11px]'>
              服务端将拉取远程 sing-box JSON（兼容传统
              YAML）订阅内容并保存到本地订阅目录。
            </p>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='import-desc'>订阅描述（可选）</Label>
            <Textarea
              id='import-desc'
              value={importDescription}
              onChange={(e) => setImportDescription(e.target.value)}
              placeholder='可选备注信息'
              rows={2}
              disabled={isPending}
            />
          </div>
        </TabsContent>

        <TabsContent value='upload' className='mt-4 space-y-4'>
          <div className='space-y-1.5'>
            <Label htmlFor='upload-overwrite'>上传目标</Label>
            <Select
              value={overwriteId}
              disabled={isPending}
              onValueChange={(value) => {
                setFormError(null)
                setOverwriteId(value)
                if (value !== NEW_UPLOAD_TARGET) {
                  const target = existingFiles.find(
                    (f) => String(f.id) === value
                  )
                  if (target) {
                    setRawOutput(Boolean(target.raw_output))
                  }
                }
              }}
            >
              <SelectTrigger id='upload-overwrite' className='w-full'>
                <SelectValue placeholder='选择新建订阅或覆盖已有订阅' />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW_UPLOAD_TARGET}>新建订阅文件</SelectItem>
                {existingFiles.map((file) => (
                  <SelectItem key={file.id} value={String(file.id)}>
                    覆盖：{file.name} ({file.filename})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='upload-file-input'>
              选择文件 <span className='text-destructive'>*</span>
            </Label>
            <input
              ref={fileInputRef}
              id='upload-file-input'
              type='file'
              accept={rawOutput ? undefined : '.json,.yaml,.yml,.txt'}
              disabled={isPending}
              onChange={(e) => {
                setFormError(null)
                const selected = e.target.files?.[0] ?? null
                setUploadFile(selected)
              }}
              className='border-input bg-background file:bg-muted file:text-foreground hover:file:bg-muted/80 block w-full cursor-pointer rounded-md border px-3 py-2 text-xs file:mr-3 file:cursor-pointer file:rounded file:border-0 file:px-2.5 file:py-1 file:text-xs file:font-medium'
            />
            {uploadFile ? (
              <p className='text-muted-foreground text-xs'>
                已选择：{uploadFile.name}（{(uploadFile.size / 1024).toFixed(1)}{' '}
                KB）
              </p>
            ) : null}
          </div>

          <label
            htmlFor='upload-raw-output'
            className='bg-muted/30 flex cursor-pointer items-start gap-2.5 rounded-lg border p-3'
          >
            <Checkbox
              id='upload-raw-output'
              checked={rawOutput}
              disabled={isPending}
              onCheckedChange={(checked) => setRawOutput(Boolean(checked))}
              className='mt-0.5'
            />
            <div className='space-y-0.5'>
              <span className='text-xs font-medium'>
                原始输出模式 (raw_output)
              </span>
              <p className='text-muted-foreground text-[11px]'>
                跳过 sing-box JSON / 传统 YAML
                格式校验，允许任意扩展名，客户端拉取时直接原样输出文件内容。
              </p>
            </div>
          </label>

          {!isOverwriteMode ? (
            <>
              <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='upload-name'>订阅名称（可选）</Label>
                  <Input
                    id='upload-name'
                    value={uploadName}
                    onChange={(e) => setUploadName(e.target.value)}
                    placeholder='留空默认使用上传文件名'
                    disabled={isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='upload-filename'>保存文件名（可选）</Label>
                  <Input
                    id='upload-filename'
                    value={uploadFilename}
                    onChange={(e) => setUploadFilename(e.target.value)}
                    placeholder='留空沿用原文件名'
                    disabled={isPending}
                  />
                </div>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='upload-desc'>订阅描述（可选）</Label>
                <Textarea
                  id='upload-desc'
                  value={uploadDescription}
                  onChange={(e) => setUploadDescription(e.target.value)}
                  placeholder='可选备注信息'
                  rows={2}
                  disabled={isPending}
                />
              </div>
            </>
          ) : (
            <p className='text-muted-foreground text-xs'>
              覆盖模式将直接替换目标订阅的物理文件内容，并同步更新其原始输出状态。
            </p>
          )}
        </TabsContent>

        <TabsContent value='config' className='mt-4 space-y-4'>
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='config-name'>
                订阅名称 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id='config-name'
                value={configName}
                onChange={(e) => {
                  setFormError(null)
                  setConfigName(e.target.value)
                }}
                placeholder='例如：自定义 sing-box 订阅'
                disabled={isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='config-filename'>文件名（可选）</Label>
              <Input
                id='config-filename'
                value={configFilename}
                onChange={(e) => setConfigFilename(e.target.value)}
                placeholder='留空按订阅名称自动生成 (.json，兼容 .yaml)'
                disabled={isPending}
              />
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='config-desc'>订阅描述（可选）</Label>
            <Input
              id='config-desc'
              value={configDescription}
              onChange={(e) => setConfigDescription(e.target.value)}
              placeholder='可选备注信息'
              disabled={isPending}
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='config-content'>
              配置内容 <span className='text-destructive'>*</span>
            </Label>
            <Textarea
              id='config-content'
              value={configContent}
              onChange={(e) => {
                setFormError(null)
                setConfigContent(e.target.value)
              }}
              placeholder='粘贴完整 sing-box JSON（兼容传统 YAML）配置内容...'
              spellCheck={false}
              disabled={isPending}
              className='max-h-[40vh] min-h-[220px] resize-y font-mono text-xs leading-relaxed'
            />
          </div>
        </TabsContent>
      </Tabs>

      {formError ? (
        <p className='text-destructive text-xs font-medium'>{formError}</p>
      ) : null}

      <DialogFooter>
        <Button
          type='button'
          variant='outline'
          onClick={onRequestClose}
          disabled={isPending}
        >
          取消
        </Button>
        <Button type='submit' disabled={isPending}>
          {isPending ? (
            <>
              <Loader2 className='mr-2 size-4 animate-spin' />
              处理中...
            </>
          ) : activeTab === 'import' ? (
            '开始导入'
          ) : activeTab === 'upload' ? (
            isOverwriteMode ? (
              '确认覆盖上传'
            ) : (
              '上传并创建'
            )
          ) : (
            '创建订阅'
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
