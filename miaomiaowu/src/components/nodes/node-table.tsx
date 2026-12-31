import React, { useState } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Globe,
  GripVertical,
  Link2,
  Loader2,
  MoreHorizontal,
  Pencil,
  QrCode,
  Route as RouteIcon,
  Tag,
  Trash2,
  Undo2,
  X,
  Zap,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { cn, getPageNumbers } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Twemoji } from '@/components/twemoji'
import { NodeConfigActions } from './node-config-actions'
import { NodeDeleteDialog } from './node-delete-dialog'
import { NodeProtocolBadge } from './node-protocol-badge'
import { NodeRelayIndicator } from './node-relay-indicator'
import { extractNodeEndpoint } from './singbox-utils'
import {
  isIpAddress,
  type EditingNodeState,
  type ParsedNode,
  type TcpingResult,
  type TempNode,
} from './types'

interface NodeTableProps {
  nodes: TempNode[]
  totalFilteredNodes: number
  selectedNodeIds: Set<number>
  activeInspectNodeId: string | null
  hiddenNodeIds: Set<number>
  showHiddenNodes: boolean
  nodeIdToName: Map<number, string>
  tcpingResults: Record<string, TcpingResult>
  resolvingIpFor: string | null
  addingRegionEmojiFor: string | null
  editingNode: EditingNodeState | null
  isUpdatingNodeName: boolean
  isDeletingNode: boolean
  activeDragId: string | null
  dragOverlayNodes: TempNode[]
  page: number
  pageSize: number
  totalPages: number
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  onDragStart: (event: DragStartEvent) => void
  onDragEnd: (event: DragEndEvent) => void
  onDragCancel: () => void
  onToggleSelect: (dbId: number, checked: boolean) => void
  onToggleSelectAllPage: (checked: boolean) => void
  onInspectNode: (node: TempNode) => void
  onTcping: (node: TempNode) => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
  onOpenTagManage: (dbId: number, tag: string) => void
  onOpenExchange: (dbNode: ParsedNode) => void
  onUnbindRelayGroup: (nodeId: number) => void
  onResolveIp: (node: TempNode) => void
  onRestoreServer: (node: TempNode) => void
  onAddSingleRegionEmoji: (node: TempNode) => void
  onNameEditStart: (node: { id: string; name: string }) => void
  onNameEditChange: (value: string) => void
  onNameEditSubmit: (node: TempNode) => void
  onNameEditCancel: () => void
  onDelete: (dbId: number | undefined) => void
  onDeleteTemp: (id: string) => void
}

function LatencyPill({
  result,
  onClick,
}: {
  result?: TcpingResult
  onClick: (e: React.MouseEvent) => void
}) {
  if (result?.loading) {
    return (
      <span className='bg-muted text-muted-foreground inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-xs'>
        <Loader2 className='size-3 animate-spin' />
        测速中
      </span>
    )
  }

  if (result?.success && typeof result.latency === 'number') {
    const toneClass =
      result.latency < 100
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : result.latency < 250
          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
    return (
      <button
        type='button'
        onClick={onClick}
        aria-label={`延迟 ${result.latency} 毫秒，点击重新测速`}
        title='点击重新 TCPing 测速'
        className={cn(
          'inline-flex items-center rounded px-2 py-0.5 font-mono text-xs font-medium tabular-nums transition-opacity hover:opacity-80',
          toneClass
        )}
      >
        {result.latency} ms
      </button>
    )
  }

  if (result && result.success === false && !result.loading) {
    return (
      <button
        type='button'
        onClick={onClick}
        aria-label='测速超时，点击重试'
        title={result.error || 'TCPing 超时，点击重试'}
        className='bg-destructive/15 text-destructive inline-flex items-center rounded px-2 py-0.5 font-mono text-xs hover:opacity-80'
      >
        超时
      </button>
    )
  }

  return (
    <button
      type='button'
      onClick={onClick}
      aria-label='点击执行 TCPing 延迟测试'
      title='点击执行 TCPing 延迟测试'
      className='text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs transition-colors'
    >
      <Zap className='size-3' />
      <span>测速</span>
    </button>
  )
}

function RowActionsMenu({
  node,
  server,
  resolvingIp,
  addingEmoji,
  isDeletingNode,
  onInspectNode,
  onTcping,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
  onOpenTagManage,
  onOpenExchange,
  onResolveIp,
  onRestoreServer,
  onAddSingleRegionEmoji,
  onNameEditStart,
  onRequestDelete,
}: {
  node: TempNode
  server: string
  resolvingIp: boolean
  addingEmoji: boolean
  isDeletingNode: boolean
  onInspectNode: (node: TempNode) => void
  onTcping: (node: TempNode) => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
  onOpenTagManage: (dbId: number, tag: string) => void
  onOpenExchange: (dbNode: ParsedNode) => void
  onResolveIp: (node: TempNode) => void
  onRestoreServer: (node: TempNode) => void
  onAddSingleRegionEmoji: (node: TempNode) => void
  onNameEditStart: (node: { id: string; name: string }) => void
  onRequestDelete: (node: TempNode) => void
}) {
  const hasOriginalServer = Boolean(
    node.dbNode?.original_server || node.originalServer
  )
  const canResolveIp = Boolean(server && !isIpAddress(server))

  return (
    <div
      className='flex items-center justify-end gap-0.5'
      onClick={(e) => e.stopPropagation()}
    >
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='h-8 w-8'
        aria-label={`检查并编辑节点 ${node.name}`}
        title='检查 / 编辑 sing-box 配置'
        onClick={() => onInspectNode(node)}
      >
        <Eye className='size-4' />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='h-8 w-8'
            aria-label={`节点 ${node.name} 更多操作`}
            title='更多操作'
          >
            <MoreHorizontal className='size-4' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='w-48'>
          <DropdownMenuItem
            className='cursor-pointer gap-2'
            onClick={() => onInspectNode(node)}
          >
            <Eye className='size-4' />
            <span>检查 / 编辑配置</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className='cursor-pointer gap-2'
            onClick={() => onTcping(node)}
          >
            <Zap className='size-4' />
            <span>TCPing 测速</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className='cursor-pointer gap-2'
            onClick={() => onNameEditStart({ id: node.id, name: node.name })}
          >
            <Pencil className='size-4' />
            <span>重命名节点</span>
          </DropdownMenuItem>

          {node.isSaved && node.dbNode && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => node.dbNode && onCopyUri(node.dbNode)}
              >
                <Copy className='size-4' />
                <span>复制分享 URI</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => node.dbNode && onShowQrCode(node.dbNode)}
              >
                <QrCode className='size-4' />
                <span>显示二维码</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => node.dbId && onOpenTempSub(node.dbId)}
              >
                <Link2 className='size-4' />
                <span>生成临时订阅</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() =>
                  node.dbId &&
                  onOpenTagManage(
                    node.dbId,
                    node.dbNode?.tags?.[0] || node.tag || ''
                  )
                }
              >
                <Tag className='size-4' />
                <span>管理标签</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                disabled={addingEmoji}
                onClick={() => onAddSingleRegionEmoji(node)}
              >
                <Flag className='size-4' />
                <span>{addingEmoji ? '识别地区中...' : '添加地区旗帜'}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => node.dbNode && onOpenExchange(node.dbNode)}
              >
                <RouteIcon className='size-4' />
                <span>设置链式 / 中转代理</span>
              </DropdownMenuItem>
            </>
          )}

          {(canResolveIp || hasOriginalServer) && <DropdownMenuSeparator />}
          {canResolveIp && (
            <DropdownMenuItem
              className='cursor-pointer gap-2'
              disabled={resolvingIp}
              onClick={() => onResolveIp(node)}
            >
              <Globe className='size-4' />
              <span>{resolvingIp ? '解析 IP 中...' : 'DNS 解析为 IP'}</span>
            </DropdownMenuItem>
          )}
          {hasOriginalServer && (
            <DropdownMenuItem
              className='cursor-pointer gap-2'
              onClick={() => onRestoreServer(node)}
            >
              <Undo2 className='size-4' />
              <span>恢复原始域名</span>
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />
          <DropdownMenuItem
            className='text-destructive focus:text-destructive cursor-pointer gap-2'
            disabled={Boolean(node.isSaved && isDeletingNode)}
            onClick={() => onRequestDelete(node)}
          >
            <Trash2 className='size-4' />
            <span>删除节点</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

interface SortableDesktopRowProps {
  node: TempNode
  isSelected: boolean
  isActiveInspector: boolean
  isHidden: boolean
  nodeIdToName: Map<number, string>
  tcpingResult?: TcpingResult
  resolvingIp: boolean
  addingEmoji: boolean
  editingNode: EditingNodeState | null
  isUpdatingNodeName: boolean
  isDeletingNode: boolean
  onToggleSelect: (dbId: number, checked: boolean) => void
  onInspectNode: (node: TempNode) => void
  onTcping: (node: TempNode) => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
  onOpenTagManage: (dbId: number, tag: string) => void
  onOpenExchange: (dbNode: ParsedNode) => void
  onUnbindRelayGroup: (nodeId: number) => void
  onResolveIp: (node: TempNode) => void
  onRestoreServer: (node: TempNode) => void
  onAddSingleRegionEmoji: (node: TempNode) => void
  onNameEditStart: (node: { id: string; name: string }) => void
  onNameEditChange: (value: string) => void
  onNameEditSubmit: (node: TempNode) => void
  onNameEditCancel: () => void
  onRequestDelete: (node: TempNode) => void
}

const SortableDesktopRow = React.memo(function SortableDesktopRow({
  node,
  isSelected,
  isActiveInspector,
  isHidden,
  nodeIdToName,
  tcpingResult,
  resolvingIp,
  addingEmoji,
  editingNode,
  isUpdatingNodeName,
  isDeletingNode,
  onToggleSelect,
  onInspectNode,
  onTcping,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
  onOpenTagManage,
  onOpenExchange,
  onUnbindRelayGroup,
  onResolveIp,
  onRestoreServer,
  onAddSingleRegionEmoji,
  onNameEditStart,
  onNameEditChange,
  onNameEditSubmit,
  onNameEditCancel,
  onRequestDelete,
}: SortableDesktopRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: node.id,
    disabled: !node.isSaved,
    animateLayoutChanges: () => false,
  })

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  const { server, port, resourceKind } = extractNodeEndpoint(node)
  const serverPortText = server ? (port ? `${server}:${port}` : server) : '-'
  const tags = node.dbNode?.tags?.length
    ? node.dbNode.tags
    : node.tag
      ? [node.tag]
      : []
  const isEditingName = editingNode?.id === node.id

  return (
    <TableRow
      ref={setNodeRef}
      style={style}
      onClick={() => onInspectNode(node)}
      className={cn(
        'cursor-pointer transition-colors',
        isDragging && 'opacity-40',
        isActiveInspector && 'bg-primary/10 hover:bg-primary/15',
        !isActiveInspector && isSelected && 'bg-muted/50'
      )}
    >
      {/* Selection + Drag Handle */}
      <TableCell
        className={cn(
          'w-16 py-2.5 pl-3',
          isActiveInspector && 'border-l-primary border-l-2'
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className='flex items-center gap-1.5'>
          {node.isSaved && node.dbId ? (
            <>
              <button
                type='button'
                {...attributes}
                {...listeners}
                aria-label={`拖拽排序 ${node.name}`}
                title='拖拽调整节点顺序'
                className='text-muted-foreground hover:text-foreground cursor-grab touch-none rounded p-0.5 active:cursor-grabbing'
              >
                <GripVertical className='size-4' />
              </button>
              <Checkbox
                checked={isSelected}
                aria-label={`选择节点 ${node.name}`}
                onCheckedChange={(checked) =>
                  node.dbId && onToggleSelect(node.dbId, Boolean(checked))
                }
              />
            </>
          ) : (
            <span className='text-muted-foreground pl-5 text-xs'>新</span>
          )}
        </div>
      </TableCell>

      {/* Node Name + Region + Relay Indicator */}
      <TableCell className='max-w-[260px] py-2.5'>
        {isEditingName ? (
          <div
            className='flex items-center gap-1'
            onClick={(e) => e.stopPropagation()}
          >
            <Input
              value={editingNode.value}
              onChange={(e) => onNameEditChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onNameEditSubmit(node)
                if (e.key === 'Escape') onNameEditCancel()
              }}
              autoFocus
              className='h-7 text-xs'
            />
            <Button
              type='button'
              size='icon'
              variant='ghost'
              className='h-7 w-7 shrink-0'
              disabled={isUpdatingNodeName}
              aria-label='保存节点名称'
              title='保存节点名称'
              onClick={() => onNameEditSubmit(node)}
            >
              <Check className='size-3.5' />
            </Button>
            <Button
              type='button'
              size='icon'
              variant='ghost'
              className='h-7 w-7 shrink-0'
              aria-label='取消重命名'
              title='取消重命名'
              onClick={onNameEditCancel}
            >
              <X className='size-3.5' />
            </Button>
          </div>
        ) : (
          <div className='min-w-0 space-y-0.5'>
            <div className='flex items-center gap-1.5'>
              <span className='truncate text-sm font-medium'>
                <Twemoji>{node.name || '未命名节点'}</Twemoji>
              </span>
              {isHidden && (
                <Badge
                  variant='outline'
                  className='text-muted-foreground shrink-0 gap-1 text-[10px]'
                >
                  <EyeOff className='size-3' />
                  已隐藏
                </Badge>
              )}
            </div>
            <NodeRelayIndicator
              dbNode={node.dbNode}
              nodeIdToName={nodeIdToName}
              onUnbindRelayGroup={onUnbindRelayGroup}
            />
          </div>
        )}
      </TableCell>

      {/* Protocol Badge */}
      <TableCell className='py-2.5 whitespace-nowrap'>
        <div className='flex items-center gap-1'>
          <NodeProtocolBadge node={node} />
          {resourceKind === 'endpoint' && (
            <Badge
              variant='outline'
              className='text-muted-foreground px-1 py-0 font-mono text-[10px]'
              title='sing-box 1.14 Endpoint'
            >
              EP
            </Badge>
          )}
        </div>
      </TableCell>

      {/* Server & Port */}
      <TableCell className='text-muted-foreground max-w-[240px] py-2.5 font-mono text-xs tabular-nums'>
        <span className='block truncate' title={serverPortText}>
          {serverPortText}
        </span>
      </TableCell>

      {/* Latency */}
      <TableCell className='py-2.5 whitespace-nowrap'>
        <LatencyPill
          result={tcpingResult}
          onClick={(e) => {
            e.stopPropagation()
            onTcping(node)
          }}
        />
      </TableCell>

      {/* Tags */}
      <TableCell
        className='max-w-[180px] py-2.5'
        onClick={(e) => e.stopPropagation()}
      >
        <div className='flex flex-wrap items-center gap-1'>
          {tags.length > 0 ? (
            tags.slice(0, 3).map((tag) => (
              <button
                key={tag}
                type='button'
                onClick={() => node.dbId && onOpenTagManage(node.dbId, tag)}
                className='bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground border-border rounded border px-1.5 py-0.5 text-[11px] transition-colors'
              >
                {tag}
              </button>
            ))
          ) : (
            <span className='text-muted-foreground text-xs'>-</span>
          )}
          {tags.length > 3 && (
            <span className='text-muted-foreground text-[11px]'>
              +{tags.length - 3}
            </span>
          )}
        </div>
      </TableCell>

      {/* Compact Primary + Overflow Actions */}
      <TableCell className='w-20 py-2.5 pr-3 text-right'>
        <RowActionsMenu
          node={node}
          server={server}
          resolvingIp={resolvingIp}
          addingEmoji={addingEmoji}
          isDeletingNode={isDeletingNode}
          onInspectNode={onInspectNode}
          onTcping={onTcping}
          onCopyUri={onCopyUri}
          onShowQrCode={onShowQrCode}
          onOpenTempSub={onOpenTempSub}
          onOpenTagManage={onOpenTagManage}
          onOpenExchange={onOpenExchange}
          onResolveIp={onResolveIp}
          onRestoreServer={onRestoreServer}
          onAddSingleRegionEmoji={onAddSingleRegionEmoji}
          onNameEditStart={onNameEditStart}
          onRequestDelete={onRequestDelete}
        />
      </TableCell>
    </TableRow>
  )
})

export function NodeTable({
  nodes,
  totalFilteredNodes,
  selectedNodeIds,
  activeInspectNodeId,
  hiddenNodeIds,
  showHiddenNodes,
  nodeIdToName,
  tcpingResults,
  resolvingIpFor,
  addingRegionEmojiFor,
  editingNode,
  isUpdatingNodeName,
  isDeletingNode,
  activeDragId,
  dragOverlayNodes,
  page,
  pageSize,
  totalPages,
  onPageChange,
  onPageSizeChange,
  onDragStart,
  onDragEnd,
  onDragCancel,
  onToggleSelect,
  onToggleSelectAllPage,
  onInspectNode,
  onTcping,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
  onOpenTagManage,
  onOpenExchange,
  onUnbindRelayGroup,
  onResolveIp,
  onRestoreServer,
  onAddSingleRegionEmoji,
  onNameEditStart,
  onNameEditChange,
  onNameEditSubmit,
  onNameEditCancel,
  onDelete,
  onDeleteTemp,
}: NodeTableProps) {
  const [deleteTarget, setDeleteTarget] = useState<TempNode | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 5 },
    })
  )

  const selectablePageIds = nodes
    .filter((n) => n.isSaved && n.dbId !== undefined)
    .map((n) => n.dbId!)

  const allPageSelected =
    selectablePageIds.length > 0 &&
    selectablePageIds.every((id) => selectedNodeIds.has(id))

  const somePageSelected =
    !allPageSelected && selectablePageIds.some((id) => selectedNodeIds.has(id))

  const pageNumbers = getPageNumbers(page, totalPages)
  const startIndex = totalFilteredNodes === 0 ? 0 : (page - 1) * pageSize + 1
  const endIndex = Math.min(page * pageSize, totalFilteredNodes)

  return (
    <div className='bg-card border-border overflow-hidden rounded-xl border shadow-xs'>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        <SortableContext
          items={nodes.map((n) => n.id)}
          strategy={verticalListSortingStrategy}
        >
          {/* Desktop & Tablet Unified Table (md+) */}
          <div className='hidden overflow-x-auto md:block'>
            <Table>
              <TableHeader>
                <TableRow className='bg-muted/40 hover:bg-muted/40'>
                  <TableHead className='w-16 pl-3'>
                    <div className='flex items-center pl-5'>
                      <Checkbox
                        checked={
                          allPageSelected
                            ? true
                            : somePageSelected
                              ? 'indeterminate'
                              : false
                        }
                        aria-label='全选当前页节点'
                        onCheckedChange={(checked) =>
                          onToggleSelectAllPage(Boolean(checked))
                        }
                      />
                    </div>
                  </TableHead>
                  <TableHead className='text-xs font-medium'>
                    节点名称
                  </TableHead>
                  <TableHead className='text-xs font-medium'>协议</TableHead>
                  <TableHead className='text-xs font-medium'>
                    服务器与端口
                  </TableHead>
                  <TableHead className='text-xs font-medium'>延迟</TableHead>
                  <TableHead className='text-xs font-medium'>标签</TableHead>
                  <TableHead className='w-20 pr-3 text-right text-xs font-medium'>
                    操作
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {nodes.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className='text-muted-foreground h-32 text-center text-sm'
                    >
                      暂无匹配的节点，可尝试调整搜索/筛选条件或点击右上角「导入
                      sing-box」。
                    </TableCell>
                  </TableRow>
                ) : (
                  nodes.map((node) => {
                    const nodeKey = node.isSaved ? String(node.dbId) : node.id
                    const isSelected = Boolean(
                      node.dbId && selectedNodeIds.has(node.dbId)
                    )
                    const isHidden = Boolean(
                      showHiddenNodes &&
                        node.isSaved &&
                        node.dbId &&
                        hiddenNodeIds.has(node.dbId)
                    )
                    return (
                      <SortableDesktopRow
                        key={node.id}
                        node={node}
                        isSelected={isSelected}
                        isActiveInspector={activeInspectNodeId === node.id}
                        isHidden={isHidden}
                        nodeIdToName={nodeIdToName}
                        tcpingResult={tcpingResults[nodeKey]}
                        resolvingIp={resolvingIpFor === nodeKey}
                        addingEmoji={addingRegionEmojiFor === nodeKey}
                        editingNode={editingNode}
                        isUpdatingNodeName={isUpdatingNodeName}
                        isDeletingNode={isDeletingNode}
                        onToggleSelect={onToggleSelect}
                        onInspectNode={onInspectNode}
                        onTcping={onTcping}
                        onCopyUri={onCopyUri}
                        onShowQrCode={onShowQrCode}
                        onOpenTempSub={onOpenTempSub}
                        onOpenTagManage={onOpenTagManage}
                        onOpenExchange={onOpenExchange}
                        onUnbindRelayGroup={onUnbindRelayGroup}
                        onResolveIp={onResolveIp}
                        onRestoreServer={onRestoreServer}
                        onAddSingleRegionEmoji={onAddSingleRegionEmoji}
                        onNameEditStart={onNameEditStart}
                        onNameEditChange={onNameEditChange}
                        onNameEditSubmit={onNameEditSubmit}
                        onNameEditCancel={onNameEditCancel}
                        onRequestDelete={setDeleteTarget}
                      />
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {/* Mobile Responsive Cards (< md) sharing the exact same row model */}
          <div className='divide-border divide-y md:hidden'>
            {nodes.length === 0 ? (
              <div className='text-muted-foreground px-4 py-12 text-center text-sm'>
                暂无匹配的节点，可尝试调整筛选条件或点击「导入 sing-box」。
              </div>
            ) : (
              nodes.map((node) => {
                const nodeKey = node.isSaved ? String(node.dbId) : node.id
                const isSelected = Boolean(
                  node.dbId && selectedNodeIds.has(node.dbId)
                )
                const { server, port, resourceKind } = extractNodeEndpoint(node)
                const serverPortText = server
                  ? port
                    ? `${server}:${port}`
                    : server
                  : '-'
                const tags = node.dbNode?.tags?.length
                  ? node.dbNode.tags
                  : node.tag
                    ? [node.tag]
                    : []
                return (
                  <div
                    key={node.id}
                    onClick={() => onInspectNode(node)}
                    className={cn(
                      'space-y-2.5 p-3.5 transition-colors',
                      activeInspectNodeId === node.id && 'bg-primary/10',
                      isSelected && 'bg-muted/40'
                    )}
                  >
                    <div className='flex items-start justify-between gap-2'>
                      <div className='flex min-w-0 items-center gap-2'>
                        {node.isSaved && node.dbId && (
                          <div onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSelected}
                              aria-label={`选择节点 ${node.name}`}
                              onCheckedChange={(checked) =>
                                node.dbId &&
                                onToggleSelect(node.dbId, Boolean(checked))
                              }
                            />
                          </div>
                        )}
                        <div className='min-w-0'>
                          <div className='truncate text-sm font-medium'>
                            <Twemoji>{node.name || '未命名节点'}</Twemoji>
                          </div>
                          <div className='text-muted-foreground truncate font-mono text-xs tabular-nums'>
                            {serverPortText}
                          </div>
                        </div>
                      </div>

                      <LatencyPill
                        result={tcpingResults[nodeKey]}
                        onClick={(e) => {
                          e.stopPropagation()
                          onTcping(node)
                        }}
                      />
                    </div>

                    <div className='flex flex-wrap items-center gap-1.5'>
                      <NodeProtocolBadge node={node} />
                      {resourceKind === 'endpoint' && (
                        <Badge
                          variant='outline'
                          className='font-mono text-[10px]'
                        >
                          EP
                        </Badge>
                      )}
                      {tags.map((tag) => (
                        <Badge
                          key={tag}
                          variant='secondary'
                          className='text-[11px] font-normal'
                        >
                          {tag}
                        </Badge>
                      ))}
                    </div>

                    <div
                      className='flex flex-wrap items-center gap-1.5 pt-0.5'
                      onClick={(e) => e.stopPropagation()}
                    >
                      <NodeConfigActions
                        node={node}
                        variant='mobile'
                        openSingboxDialogOnEdit={false}
                        onEditSingboxConfig={() => onInspectNode(node)}
                        onCopyUri={onCopyUri}
                        onShowQrCode={onShowQrCode}
                        onOpenTempSub={onOpenTempSub}
                      />
                      <NodeDeleteDialog
                        node={node}
                        isDeletingNode={isDeletingNode}
                        onDelete={onDelete}
                        onDeleteTemp={onDeleteTemp}
                        triggerVariant='outline'
                        triggerClassName='text-destructive hover:text-destructive'
                      />
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </SortableContext>

        {typeof document !== 'undefined' &&
          createPortal(
            <DragOverlay>
              {activeDragId && dragOverlayNodes.length > 0 ? (
                <div className='bg-card border-primary/50 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium shadow-lg'>
                  <GripVertical className='text-muted-foreground size-4' />
                  <span className='max-w-[240px] truncate'>
                    {dragOverlayNodes[0].name}
                  </span>
                  {dragOverlayNodes.length > 1 && (
                    <Badge variant='secondary' className='text-xs'>
                      +{dragOverlayNodes.length - 1}
                    </Badge>
                  )}
                </div>
              ) : null}
            </DragOverlay>,
            document.body
          )}
      </DndContext>

      {/* Pagination Footer */}
      {totalFilteredNodes > 0 && (
        <div className='border-border flex flex-col items-center justify-between gap-3 border-t px-4 py-3 text-xs sm:flex-row'>
          <div className='text-muted-foreground flex items-center gap-3'>
            <span className='tabular-nums'>
              显示第 {startIndex} - {endIndex} 条，共 {totalFilteredNodes} 条
            </span>
            <div className='flex items-center gap-1.5'>
              <span>每页</span>
              <Select
                value={String(pageSize)}
                onValueChange={(v) => onPageSizeChange(Number(v))}
              >
                <SelectTrigger
                  aria-label='每页显示条数'
                  className='h-7 w-[72px] text-xs'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[20, 50, 100, 200].map((size) => (
                    <SelectItem
                      key={size}
                      value={String(size)}
                      className='text-xs'
                    >
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {totalPages > 1 && (
            <div className='flex items-center gap-1'>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                aria-label='第一页'
                title='第一页'
                disabled={page <= 1}
                onClick={() => onPageChange(1)}
              >
                <ChevronsLeft className='size-3.5' />
              </Button>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                aria-label='上一页'
                title='上一页'
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
              >
                <ChevronLeft className='size-3.5' />
              </Button>
              {pageNumbers.map((item, idx) =>
                item === '...' ? (
                  <span
                    key={`ellipsis-${idx}`}
                    className='text-muted-foreground px-1.5'
                  >
                    ...
                  </span>
                ) : (
                  <Button
                    key={item}
                    type='button'
                    variant={item === page ? 'default' : 'outline'}
                    size='sm'
                    className='h-7 min-w-7 px-2 text-xs tabular-nums'
                    onClick={() => onPageChange(item as number)}
                  >
                    {item}
                  </Button>
                )
              )}
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                aria-label='下一页'
                title='下一页'
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
              >
                <ChevronRight className='size-3.5' />
              </Button>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                aria-label='最后一页'
                title='最后一页'
                disabled={page >= totalPages}
                onClick={() => onPageChange(totalPages)}
              >
                <ChevronsRight className='size-3.5' />
              </Button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title='确认删除'
        desc={
          deleteTarget
            ? `确定要删除节点 "${deleteTarget.name || '未知'}" 吗？${deleteTarget.isSaved ? '此操作不可撤销。' : ''}`
            : ''
        }
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={Boolean(deleteTarget?.isSaved && isDeletingNode)}
        handleConfirm={() => {
          if (!deleteTarget) return
          if (deleteTarget.isSaved) {
            onDelete(deleteTarget.dbId)
          } else {
            onDeleteTemp(deleteTarget.id)
          }
          setDeleteTarget(null)
        }}
      />
    </div>
  )
}
