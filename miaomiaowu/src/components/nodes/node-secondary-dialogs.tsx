import { useState } from 'react'
import { Copy, Globe, Loader2, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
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
import { type IpMenuState, type ParsedNode } from './types'

interface NodeSecondaryDialogsProps {
  // Single Tag Manage
  tagManageNode: ParsedNode | null
  allUniqueTags: string[]
  isUpdatingTags: boolean
  onCloseTagManage: () => void
  onSaveSingleNodeTags: (nodeId: number, tags: string[]) => void

  // Batch Tag Manage
  batchTagOpen: boolean
  selectedCount: number
  isBatchUpdatingTags: boolean
  onBatchTagOpenChange: (open: boolean) => void
  onSaveBatchTags: (tag: string, mode: 'add' | 'replace' | 'remove') => void

  // Batch Rename
  batchRenameOpen: boolean
  batchRenameInitialText: string
  isBatchRenaming: boolean
  onBatchRenameOpenChange: (open: boolean) => void
  onSubmitBatchRename: (names: string[]) => void

  // Reality Options
  realityOpen: boolean
  realityCandidateCount: number
  isUpdatingReality: boolean
  onRealityOpenChange: (open: boolean) => void
  onSubmitRealityOptions: (mlkemEnabled: boolean) => void

  // Temp Subscription
  tempSubOpen: boolean
  tempSubNodeCount: number
  tempSubUrl: string
  isCreatingTempSub: boolean
  onTempSubOpenChange: (open: boolean) => void
  onCreateTempSub: (expireSeconds: number, maxAccess: number) => void

  // Chain / Relay Proxy
  exchangeSourceNode: ParsedNode | null
  savedNodes: ParsedNode[]
  isCreatingRelay: boolean
  onCloseExchange: () => void
  onCreateRelayNode: (sourceNode: ParsedNode, proxyNodeId: number) => void

  // DNS IP Picker
  ipMenuState: IpMenuState | null
  onCloseIpMenu: () => void
  onSelectIp: (nodeId: string, ip: string) => void

  // Manual URI Copy Fallback
  uriDialogText: string | null
  onCloseUriDialog: () => void

  // Clear All Confirm
  clearAllOpen: boolean
  totalSavedCount: number
  isClearingAll: boolean
  onClearAllOpenChange: (open: boolean) => void
  onConfirmClearAll: () => void
}

function SingleTagDialogContent({
  tagManageNode,
  allUniqueTags,
  isUpdatingTags,
  onCloseTagManage,
  onSaveSingleNodeTags,
}: {
  tagManageNode: ParsedNode
  allUniqueTags: string[]
  isUpdatingTags: boolean
  onCloseTagManage: () => void
  onSaveSingleNodeTags: (nodeId: number, tags: string[]) => void
}) {
  const [singleTags, setSingleTags] = useState<string[]>(() =>
    tagManageNode.tags?.length
      ? tagManageNode.tags
      : tagManageNode.tag
        ? [tagManageNode.tag]
        : []
  )
  const [newTagInput, setNewTagInput] = useState('')

  const addSingleTag = (tag: string) => {
    const t = tag.trim()
    if (!t || singleTags.includes(t)) return
    setSingleTags((prev) => [...prev, t])
    setNewTagInput('')
  }

  return (
    <DialogContent className='max-w-sm'>
      <DialogHeader>
        <DialogTitle>管理节点标签</DialogTitle>
        <DialogDescription>
          为「{tagManageNode.node_name}」添加或移除分类标签
        </DialogDescription>
      </DialogHeader>
      <div className='space-y-3'>
        <div className='flex flex-wrap gap-1.5'>
          {singleTags.length === 0 ? (
            <span className='text-muted-foreground text-xs'>暂无标签</span>
          ) : (
            singleTags.map((tag) => (
              <Badge key={tag} variant='secondary' className='gap-1 pr-1'>
                <span>{tag}</span>
                <button
                  type='button'
                  aria-label={`移除标签 ${tag}`}
                  title={`移除标签 ${tag}`}
                  onClick={() =>
                    setSingleTags((prev) => prev.filter((t) => t !== tag))
                  }
                  className='hover:text-destructive rounded p-0.5'
                >
                  <X className='size-3' />
                </button>
              </Badge>
            ))
          )}
        </div>
        <div className='flex gap-2'>
          <Input
            value={newTagInput}
            onChange={(e) => setNewTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addSingleTag(newTagInput)
              }
            }}
            placeholder='输入新标签名称'
            className='h-9 text-sm'
          />
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='h-9 w-9 shrink-0'
            aria-label='添加标签'
            title='添加标签'
            onClick={() => addSingleTag(newTagInput)}
          >
            <Plus className='size-4' />
          </Button>
        </div>
        {allUniqueTags.length > 0 && (
          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs'>已有标签：</div>
            <div className='flex flex-wrap gap-1'>
              {allUniqueTags
                .filter((t) => !singleTags.includes(t))
                .map((t) => (
                  <Badge
                    key={t}
                    variant='outline'
                    className='hover:bg-muted cursor-pointer text-xs'
                    onClick={() => addSingleTag(t)}
                  >
                    + {t}
                  </Badge>
                ))}
            </div>
          </div>
        )}
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onCloseTagManage}>
          取消
        </Button>
        <Button
          type='button'
          disabled={isUpdatingTags}
          onClick={() => onSaveSingleNodeTags(tagManageNode.id, singleTags)}
        >
          {isUpdatingTags ? '保存中...' : '保存'}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

function BatchRenameDialogContent({
  selectedCount,
  initialText,
  isBatchRenaming,
  onClose,
  onSubmitBatchRename,
}: {
  selectedCount: number
  initialText: string
  isBatchRenaming: boolean
  onClose: () => void
  onSubmitBatchRename: (lines: string[]) => void
}) {
  const [renameText, setRenameText] = useState(initialText)

  return (
    <DialogContent className='flex max-h-[80vh] flex-col sm:max-w-2xl'>
      <DialogHeader>
        <DialogTitle>批量修改节点名称</DialogTitle>
        <DialogDescription>
          每行对应一个已选节点的新名称（共 {selectedCount}{' '}
          行），顺序与当前列表一致。
        </DialogDescription>
      </DialogHeader>
      <Textarea
        value={renameText}
        onChange={(e) => setRenameText(e.target.value)}
        className='min-h-[240px] font-mono text-xs'
      />
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          取消
        </Button>
        <Button
          type='button'
          disabled={isBatchRenaming}
          onClick={() => {
            const lines = renameText
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
            onSubmitBatchRename(lines)
          }}
        >
          {isBatchRenaming ? '保存中...' : '确认修改'}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

function ExchangeRelayDialogContent({
  exchangeSourceNode,
  savedNodes,
  isCreatingRelay,
  onCloseExchange,
  onCreateRelayNode,
}: {
  exchangeSourceNode: ParsedNode
  savedNodes: ParsedNode[]
  isCreatingRelay: boolean
  onCloseExchange: () => void
  onCreateRelayNode: (sourceNode: ParsedNode, relayNodeId: number) => void
}) {
  const [selectedRelayId, setSelectedRelayId] = useState<string>('')

  return (
    <DialogContent className='max-w-md'>
      <DialogHeader>
        <DialogTitle>创建链式代理节点</DialogTitle>
        <DialogDescription>
          为落地节点「{exchangeSourceNode.node_name}
          」选择一个前置中转节点。
        </DialogDescription>
      </DialogHeader>
      <div className='space-y-2'>
        <Label htmlFor='relay-proxy-select'>前置中转节点</Label>
        <Select value={selectedRelayId} onValueChange={setSelectedRelayId}>
          <SelectTrigger id='relay-proxy-select'>
            <SelectValue placeholder='请选择前置节点' />
          </SelectTrigger>
          <SelectContent>
            {savedNodes
              .filter((n) => n.id !== exchangeSourceNode.id)
              .map((n) => (
                <SelectItem key={n.id} value={String(n.id)}>
                  {n.node_name} ({n.protocol.toUpperCase()})
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onCloseExchange}>
          取消
        </Button>
        <Button
          type='button'
          disabled={!selectedRelayId || isCreatingRelay}
          onClick={() =>
            onCreateRelayNode(exchangeSourceNode, Number(selectedRelayId))
          }
        >
          {isCreatingRelay ? '创建中...' : '创建链式节点'}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function NodeSecondaryDialogs({
  tagManageNode,
  allUniqueTags,
  isUpdatingTags,
  onCloseTagManage,
  onSaveSingleNodeTags,
  batchTagOpen,
  selectedCount,
  isBatchUpdatingTags,
  onBatchTagOpenChange,
  onSaveBatchTags,
  batchRenameOpen,
  batchRenameInitialText,
  isBatchRenaming,
  onBatchRenameOpenChange,
  onSubmitBatchRename,
  realityOpen,
  realityCandidateCount,
  isUpdatingReality,
  onRealityOpenChange,
  onSubmitRealityOptions,
  tempSubOpen,
  tempSubNodeCount,
  tempSubUrl,
  isCreatingTempSub,
  onTempSubOpenChange,
  onCreateTempSub,
  exchangeSourceNode,
  savedNodes,
  isCreatingRelay,
  onCloseExchange,
  onCreateRelayNode,
  ipMenuState,
  onCloseIpMenu,
  onSelectIp,
  uriDialogText,
  onCloseUriDialog,
  clearAllOpen,
  totalSavedCount,
  isClearingAll,
  onClearAllOpenChange,
  onConfirmClearAll,
}: NodeSecondaryDialogsProps) {
  // Batch tag local state
  const [batchTagInput, setBatchTagInput] = useState('')
  const [batchTagMode, setBatchTagMode] = useState<
    'add' | 'replace' | 'remove'
  >('add')

  // Reality options local state
  const [mlkemEnabled, setMlkemEnabled] = useState(true)

  // Temp subscription local state
  const [expireSeconds, setExpireSeconds] = useState(3600)
  const [maxAccess, setMaxAccess] = useState(5)

  return (
    <>
      {/* Single Node Tag Manage Dialog */}
      <Dialog
        open={Boolean(tagManageNode)}
        onOpenChange={(open) => !open && onCloseTagManage()}
      >
        {tagManageNode && (
          <SingleTagDialogContent
            key={tagManageNode.id}
            tagManageNode={tagManageNode}
            allUniqueTags={allUniqueTags}
            isUpdatingTags={isUpdatingTags}
            onCloseTagManage={onCloseTagManage}
            onSaveSingleNodeTags={onSaveSingleNodeTags}
          />
        )}
      </Dialog>

      {/* Batch Tag Manage Dialog */}
      <Dialog open={batchTagOpen} onOpenChange={onBatchTagOpenChange}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>批量管理标签</DialogTitle>
            <DialogDescription>
              对选中的 {selectedCount} 个节点批量添加、替换或移除标签
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            <div className='space-y-1.5'>
              <Label htmlFor='batch-tag-mode'>操作模式</Label>
              <Select
                value={batchTagMode}
                onValueChange={(v) =>
                  setBatchTagMode(v as 'add' | 'replace' | 'remove')
                }
              >
                <SelectTrigger id='batch-tag-mode'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='add'>追加标签</SelectItem>
                  <SelectItem value='replace'>替换为该标签</SelectItem>
                  <SelectItem value='remove'>移除该标签</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='batch-tag-name'>标签名称</Label>
              <Input
                id='batch-tag-name'
                value={batchTagInput}
                onChange={(e) => setBatchTagInput(e.target.value)}
                placeholder='输入标签名称'
              />
            </div>
            {allUniqueTags.length > 0 && (
              <div className='flex flex-wrap gap-1'>
                {allUniqueTags.map((t) => (
                  <Badge
                    key={t}
                    variant={batchTagInput === t ? 'default' : 'outline'}
                    className='cursor-pointer text-xs'
                    onClick={() => setBatchTagInput(t)}
                  >
                    {t}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => onBatchTagOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type='button'
              disabled={!batchTagInput.trim() || isBatchUpdatingTags}
              onClick={() => {
                onSaveBatchTags(batchTagInput.trim(), batchTagMode)
                setBatchTagInput('')
              }}
            >
              {isBatchUpdatingTags ? '处理中...' : '应用'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch Rename Dialog */}
      <Dialog open={batchRenameOpen} onOpenChange={onBatchRenameOpenChange}>
        {batchRenameOpen && (
          <BatchRenameDialogContent
            key={batchRenameInitialText}
            selectedCount={selectedCount}
            initialText={batchRenameInitialText}
            isBatchRenaming={isBatchRenaming}
            onClose={() => onBatchRenameOpenChange(false)}
            onSubmitBatchRename={onSubmitBatchRename}
          />
        )}
      </Dialog>

      {/* VLESS REALITY Options Dialog */}
      <Dialog open={realityOpen} onOpenChange={onRealityOpenChange}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>VLESS REALITY 参数配置</DialogTitle>
            <DialogDescription>
              批量配置选中的 {realityCandidateCount} 个 VLESS REALITY 节点参数。
            </DialogDescription>
          </DialogHeader>
          <div className='flex items-center justify-between rounded-lg border p-3'>
            <div>
              <div className='text-sm font-medium'>
                启用 ML-KEM-768 抗量子协商
              </div>
              <div className='text-muted-foreground text-xs'>
                同步更新 sing-box 1.14 REALITY 握手参数
              </div>
            </div>
            <Switch checked={mlkemEnabled} onCheckedChange={setMlkemEnabled} />
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => onRealityOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type='button'
              disabled={isUpdatingReality}
              onClick={() => onSubmitRealityOptions(mlkemEnabled)}
            >
              {isUpdatingReality ? '应用中...' : '应用到所选节点'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Temporary Subscription Dialog */}
      <Dialog open={tempSubOpen} onOpenChange={onTempSubOpenChange}>
        <DialogContent className='max-w-md'>
          <DialogHeader>
            <DialogTitle>生成临时订阅</DialogTitle>
            <DialogDescription>
              为当前选中的 {tempSubNodeCount} 个节点创建限时临时订阅链接。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            <div className='grid grid-cols-2 gap-3'>
              <div className='space-y-1.5'>
                <Label htmlFor='temp-sub-expire'>有效时长 (秒)</Label>
                <Input
                  id='temp-sub-expire'
                  type='number'
                  min={60}
                  value={expireSeconds}
                  onChange={(e) =>
                    setExpireSeconds(
                      Math.max(60, Number(e.target.value) || 3600)
                    )
                  }
                  className='font-mono text-xs'
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='temp-sub-max'>最大访问次数</Label>
                <Input
                  id='temp-sub-max'
                  type='number'
                  min={1}
                  value={maxAccess}
                  onChange={(e) =>
                    setMaxAccess(Math.max(1, Number(e.target.value) || 5))
                  }
                  className='font-mono text-xs'
                />
              </div>
            </div>

            {tempSubUrl && (
              <div className='space-y-1.5'>
                <Label>临时订阅地址</Label>
                <div className='flex gap-2'>
                  <Input
                    readOnly
                    value={tempSubUrl}
                    className='font-mono text-xs'
                  />
                  <Button
                    type='button'
                    variant='outline'
                    size='icon'
                    aria-label='复制临时订阅链接'
                    title='复制临时订阅链接'
                    onClick={() => {
                      void navigator.clipboard.writeText(tempSubUrl)
                      toast.success('已复制临时订阅链接')
                    }}
                  >
                    <Copy className='size-4' />
                  </Button>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => onTempSubOpenChange(false)}
            >
              关闭
            </Button>
            <Button
              type='button'
              disabled={isCreatingTempSub}
              onClick={() => onCreateTempSub(expireSeconds, maxAccess)}
            >
              {isCreatingTempSub ? (
                <>
                  <Loader2 className='mr-1.5 size-4 animate-spin' />
                  生成中...
                </>
              ) : (
                '生成链接'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Chain / Relay Proxy Dialog */}
      <Dialog
        open={Boolean(exchangeSourceNode)}
        onOpenChange={(open) => !open && onCloseExchange()}
      >
        {exchangeSourceNode && (
          <ExchangeRelayDialogContent
            key={exchangeSourceNode.id}
            exchangeSourceNode={exchangeSourceNode}
            savedNodes={savedNodes}
            isCreatingRelay={isCreatingRelay}
            onCloseExchange={onCloseExchange}
            onCreateRelayNode={onCreateRelayNode}
          />
        )}
      </Dialog>

      {/* DNS IP Resolution Picker Dialog */}
      <Dialog
        open={Boolean(ipMenuState)}
        onOpenChange={(open) => !open && onCloseIpMenu()}
      >
        <DialogContent className='max-w-sm'>
          <DialogHeader>
            <DialogTitle>选择解析出的 IP 地址</DialogTitle>
            <DialogDescription>
              检测到多个 DNS 解析结果，点击选择要替换的服务器 IP：
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-1.5'>
            {ipMenuState?.ips.map((ip) => (
              <Button
                key={ip}
                type='button'
                variant='outline'
                className='w-full justify-start gap-2 font-mono text-xs'
                onClick={() => onSelectIp(ipMenuState.nodeId, ip)}
              >
                <Globe className='size-3.5' />
                <span>{ip}</span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Manual Copy URI Fallback Dialog */}
      <Dialog
        open={Boolean(uriDialogText)}
        onOpenChange={(open) => !open && onCloseUriDialog()}
      >
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>复制节点 URI</DialogTitle>
            <DialogDescription>
              浏览器未授权自动剪贴板写入，请手动复制下方节点链接：
            </DialogDescription>
          </DialogHeader>
          <Textarea
            readOnly
            value={uriDialogText ?? ''}
            className='min-h-[120px] font-mono text-xs'
          />
          <DialogFooter>
            <Button type='button' onClick={onCloseUriDialog}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear All Nodes Confirmation */}
      <AlertDialog open={clearAllOpen} onOpenChange={onClearAllOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认清空所有节点</AlertDialogTitle>
            <AlertDialogDescription>
              确定要清空所有已保存的节点吗？此操作不可撤销，将删除{' '}
              {totalSavedCount} 个节点。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isClearingAll}
              onClick={onConfirmClearAll}
            >
              {isClearingAll ? '清空中...' : '确认清空'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
