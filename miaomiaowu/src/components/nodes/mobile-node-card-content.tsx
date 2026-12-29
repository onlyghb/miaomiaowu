import type React from 'react'
import { Activity, Check, Link2, Loader2, Pencil, X, Zap } from 'lucide-react'
import ExchangeIcon from '@/assets/icons/exchange.svg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { FlagEmojiPicker } from '@/components/flag-emoji-picker'
import { Twemoji } from '@/components/twemoji'
import { NodeConfigActions } from './node-config-actions'
import { NodeDeleteDialog } from './node-delete-dialog'
import { NodeProtocolBadge } from './node-protocol-badge'
import { NodeRelayIndicator } from './node-relay-indicator'
import {
  type EditingNodeState,
  getParsedStringField,
  type ParsedNode,
  type TcpingResult,
  type TempNode,
} from './types'

interface MobileNodeCardContentProps {
  mode: 'expanded' | 'virtual'
  node: TempNode
  dragHandle?: React.ReactNode
  isSelected: boolean
  onToggleSelect: (dbId: number, checked: boolean) => void
  editingNode: EditingNodeState | null
  isUpdatingNodeName: boolean
  onNameEditStart: (node: TempNode) => void
  onNameEditChange: (value: string) => void
  onNameEditSubmit: (node: TempNode) => void
  onNameEditCancel: () => void
  onOpenExchange: (dbNode: ParsedNode) => void
  enableProbeBinding?: boolean
  onOpenProbeBinding: (dbNode: ParsedNode) => void
  tcpingResult?: TcpingResult
  isTcpingLoading: boolean
  onTcping: (node: TempNode) => void
  addingEmojiForNode: number | null
  onSetNodeFlag: (dbId: number, flag: string) => void
  onAddSingleNodeEmoji: (dbId: number) => void
  onOpenTempSub: (dbId: number) => void
  nodeIdToName: Map<number, string>
  onUnbindRelayGroup: (nodeId: number) => void
  hiddenBadge: React.ReactNode
  onOpenTagManage: (dbId: number, tag: string) => void
  onEditClashConfig: (node: ParsedNode | TempNode) => void
  onOpenClashDialog: () => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  isDeletingNode: boolean
  onDelete: (dbId: number | undefined) => void
  onDeleteTemp: (id: string) => void
}

export function MobileNodeCardContent({
  mode,
  node,
  dragHandle,
  isSelected,
  onToggleSelect,
  editingNode,
  isUpdatingNodeName,
  onNameEditStart,
  onNameEditChange,
  onNameEditSubmit,
  onNameEditCancel,
  onOpenExchange,
  enableProbeBinding,
  onOpenProbeBinding,
  tcpingResult,
  isTcpingLoading,
  onTcping,
  addingEmojiForNode,
  onSetNodeFlag,
  onAddSingleNodeEmoji,
  onOpenTempSub,
  nodeIdToName,
  onUnbindRelayGroup,
  hiddenBadge,
  onOpenTagManage,
  onEditClashConfig,
  onOpenClashDialog,
  onCopyUri,
  onShowQrCode,
  isDeletingNode,
  onDelete,
  onDeleteTemp,
}: MobileNodeCardContentProps) {
  const isExpanded = mode === 'expanded'
  const isEditing = editingNode?.id === node.id
  const network = getParsedStringField(node.parsed?.network)
  const parsedMode = getParsedStringField(node.parsed?.mode)
  const tags =
    node.isSaved && node.dbNode?.tags?.length
      ? node.dbNode.tags
      : [node.dbNode?.tag || node.tag || '手动输入']

  const renderTcpingButton = () => {
    if (!node.parsed) return null

    if (
      tcpingResult?.success &&
      tcpingResult.latency !== undefined &&
      !isTcpingLoading
    ) {
      const latencyColor =
        tcpingResult.latency < 100
          ? 'text-green-600 hover:text-green-700'
          : tcpingResult.latency < 200
            ? 'text-yellow-500 hover:text-yellow-600'
            : 'text-red-500 hover:text-red-600'

      const button = (
        <Button
          variant='ghost'
          size='sm'
          className={`h-7 px-1.5 font-mono text-xs ${latencyColor}`}
          onClick={() => onTcping(node)}
        >
          {tcpingResult.latency < 1000
            ? `${Math.round(tcpingResult.latency)}ms`
            : `${(tcpingResult.latency / 1000).toFixed(1)}s`}
        </Button>
      )

      if (!isExpanded) return button

      return (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>点击重新测试</TooltipContent>
        </Tooltip>
      )
    }

    if (tcpingResult && !tcpingResult.success && !isTcpingLoading) {
      const button = (
        <Button
          variant='ghost'
          size='sm'
          className='h-7 px-1.5 font-mono text-xs text-red-500 hover:text-red-600'
          onClick={() => onTcping(node)}
        >
          超时
        </Button>
      )

      if (!isExpanded) return button

      return (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            {tcpingResult.error || '连接失败，点击重试'}
          </TooltipContent>
        </Tooltip>
      )
    }

    const defaultButton = (
      <Button
        variant='ghost'
        size='icon'
        className='size-7 text-[#d97757] hover:text-[#c66647]'
        disabled={isTcpingLoading}
        onClick={() => onTcping(node)}
      >
        {isTcpingLoading ? (
          <Loader2 className='size-4 animate-spin' />
        ) : (
          <Zap className='size-4' />
        )}
      </Button>
    )

    if (!isExpanded) return defaultButton

    return (
      <Tooltip>
        <TooltipTrigger asChild>{defaultButton}</TooltipTrigger>
        <TooltipContent>
          {isTcpingLoading ? '测试中...' : 'TCPing 测试'}
        </TooltipContent>
      </Tooltip>
    )
  }

  const badgeRow = (
    <div
      className={
        isExpanded ? 'flex items-center gap-2' : 'mb-1 flex items-center gap-2'
      }
    >
      {isExpanded && dragHandle}
      {node.isSaved && node.dbId && (
        <Checkbox
          className='hidden sm:flex'
          checked={isSelected}
          onCheckedChange={(checked) =>
            onToggleSelect(node.dbId!, Boolean(checked))
          }
          onClick={isExpanded ? undefined : (e) => e.stopPropagation()}
        />
      )}
      <NodeProtocolBadge node={node} />
      {node.isSaved && <Check className='size-4 text-green-600' />}
    </div>
  )

  const headerActions = !isEditing && (
    <div
      className='flex shrink-0 items-center gap-1'
      onClick={(e) => e.stopPropagation()}
    >
      <Button
        variant='ghost'
        size='icon'
        className='size-7 text-[#d97757] hover:text-[#c66647]'
        onClick={() => onNameEditStart(node)}
        disabled={node.isSaved ? isUpdatingNodeName : false}
      >
        <Pencil className='size-4' />
      </Button>
      {node.isSaved && node.dbNode && !node.dbNode.protocol.includes('⇋') && (
        <Button
          variant='ghost'
          size='icon'
          className='size-7 text-[#d97757] hover:text-[#c66647]'
          onClick={() => onOpenExchange(node.dbNode!)}
        >
          <img
            src={ExchangeIcon}
            alt='交换'
            className='size-4 [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]'
          />
        </Button>
      )}
      {isExpanded && enableProbeBinding && node.isSaved && node.dbNode && (
        <Button
          variant='ghost'
          size='icon'
          className='size-7 text-[#d97757] hover:text-[#c66647]'
          onClick={() => onOpenProbeBinding(node.dbNode!)}
        >
          <Activity
            className={`size-4 ${node.dbNode.probe_server ? 'text-green-600' : ''}`}
          />
        </Button>
      )}
      {renderTcpingButton()}
      {isExpanded && node.isSaved && node.dbNode && (
        <FlagEmojiPicker
          onSelect={(flag) => onSetNodeFlag(node.dbNode!.id, flag)}
          onAutoDetect={() => onAddSingleNodeEmoji(node.dbNode!.id)}
          disabled={addingEmojiForNode === node.dbNode.id}
          loading={addingEmojiForNode === node.dbNode.id}
        />
      )}
      {isExpanded && node.isSaved && node.dbId && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='icon'
              className='size-7 text-[#d97757] hover:text-[#c66647]'
              onClick={() => onOpenTempSub(node.dbId!)}
            >
              <Link2 className='size-4' />
            </Button>
          </TooltipTrigger>
          <TooltipContent>生成临时订阅</TooltipContent>
        </Tooltip>
      )}
    </div>
  )

  const nameSection = isEditing ? (
    <div
      className='flex items-center gap-1'
      onClick={(e) => e.stopPropagation()}
    >
      <Input
        value={editingNode.value}
        onChange={(event) => onNameEditChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onNameEditSubmit(node)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onNameEditCancel()
          }
        }}
        className='h-7 min-w-0 flex-1'
        autoFocus
      />
      <Button
        variant='ghost'
        size='icon'
        className='size-7 shrink-0 text-emerald-600'
        onClick={() => onNameEditSubmit(node)}
        disabled={node.isSaved ? isUpdatingNodeName : false}
      >
        <Check className='size-3.5' />
      </Button>
      <Button
        variant='ghost'
        size='icon'
        className='text-muted-foreground size-7 shrink-0'
        onClick={onNameEditCancel}
      >
        <X className='size-3.5' />
      </Button>
    </div>
  ) : (
    <>
      <NodeRelayIndicator
        dbNode={node.dbNode}
        nodeIdToName={nodeIdToName}
        onUnbindRelayGroup={onUnbindRelayGroup}
      />
      <div className='truncate text-sm font-medium'>
        <Twemoji>{node.name || '未知'}</Twemoji>
        {hiddenBadge}
      </div>
    </>
  )

  return (
    <CardContent className='space-y-2 p-3'>
      {isExpanded ? (
        <div>
          <div className='mb-1 flex items-center justify-between gap-2'>
            {badgeRow}
            {headerActions}
          </div>
          {nameSection}
        </div>
      ) : (
        <div className='flex items-start justify-between gap-2'>
          <div className='min-w-0 flex-1'>
            {badgeRow}
            {nameSection}
          </div>
          {headerActions}
        </div>
      )}

      <div className='space-y-1.5'>
        {node.parsed && (
          <div className='flex flex-wrap items-center gap-2 text-xs'>
            <span className='text-muted-foreground shrink-0'>地址:</span>
            <span className='font-mono break-all'>
              {node.parsed.server}:{node.parsed.port}
            </span>
            {network && network !== 'tcp' && (
              <Badge variant='outline' className='text-xs'>
                {network}
              </Badge>
            )}
            {isExpanded && network === 'xhttp' && parsedMode && (
              <Badge variant='outline' className='text-xs'>
                {parsedMode}
              </Badge>
            )}
          </div>
        )}
        <div className='flex flex-wrap items-center gap-2 text-xs'>
          <span className='text-muted-foreground shrink-0'>标签:</span>
          {tags.map((t) => (
            <Badge
              key={t}
              variant='secondary'
              className='hover:bg-primary/20 cursor-pointer text-xs transition-colors'
              onClick={(e) => {
                e.stopPropagation()
                if (node.isSaved && node.dbNode) {
                  onOpenTagManage(node.dbNode.id, t)
                }
              }}
            >
              {t}
            </Badge>
          ))}
          {isExpanded && node.isSaved && node.dbNode?.probe_server && (
            <Badge
              variant='secondary'
              className='flex items-center gap-1 text-xs'
            >
              <Activity className='size-3' />
              {node.dbNode.probe_server}
            </Badge>
          )}
        </div>
      </div>

      <div
        className='flex flex-wrap items-center justify-center gap-2 border-t pt-2'
        onClick={(e) => e.stopPropagation()}
      >
        <NodeConfigActions
          node={node}
          variant='mobile'
          onEditClashConfig={onEditClashConfig}
          onOpenClashDialog={onOpenClashDialog}
          onCopyUri={onCopyUri}
          onShowQrCode={onShowQrCode}
        />
        <NodeDeleteDialog
          node={node}
          isDeletingNode={isDeletingNode}
          onDelete={onDelete}
          onDeleteTemp={onDeleteTemp}
          triggerVariant='outline'
          triggerClassName='text-destructive hover:text-destructive hover:bg-destructive/10 flex-1'
        />
      </div>
    </CardContent>
  )
}
