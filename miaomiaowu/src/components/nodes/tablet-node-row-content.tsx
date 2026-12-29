import type React from 'react'
import { Activity, Check, Loader2, Pencil, Undo2, X, Zap } from 'lucide-react'
import ExchangeIcon from '@/assets/icons/exchange.svg'
import IpIcon from '@/assets/icons/ip.svg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { TableCell } from '@/components/ui/table'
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
  type IpMenuState,
  isIpAddress,
  type ParsedNode,
  type TcpingResult,
  type TempNode,
} from './types'

interface TabletNodeRowContentProps {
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
  nodeIdToName: Map<number, string>
  onUnbindRelayGroup: (nodeId: number) => void
  hiddenBadge: React.ReactNode
  onOpenExchange: (dbNode: ParsedNode) => void
  addingEmojiForNode: number | null
  onSetNodeFlag: (dbId: number, flag: string) => void
  onAddSingleNodeEmoji: (dbId: number) => void
  ipMenuState: IpMenuState | null
  onCloseIpMenu: () => void
  resolvingIpFor: string | null
  onResolveIp: (node: TempNode) => void
  onSelectIp: (node: TempNode, ip: string) => void
  onRestoreTempServer: (nodeId: string) => void
  isRestoringServer: boolean
  onRestoreSavedServer: (dbId: number | undefined) => void
  enableProbeBinding?: boolean
  onOpenProbeBinding: (dbNode: ParsedNode) => void
  tcpingResult?: TcpingResult
  isTcpingLoading: boolean
  onTcping: (node: TempNode) => void
  onOpenTagManage: (dbId: number, tag: string) => void
  onEditClashConfig: (node: ParsedNode | TempNode) => void
  onOpenClashDialog: () => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
  isDeletingNode: boolean
  onDelete: (dbId: number | undefined) => void
  onDeleteTemp: (id: string) => void
}

export function TabletNodeRowContent({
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
  nodeIdToName,
  onUnbindRelayGroup,
  hiddenBadge,
  onOpenExchange,
  addingEmojiForNode,
  onSetNodeFlag,
  onAddSingleNodeEmoji,
  ipMenuState,
  onCloseIpMenu,
  resolvingIpFor,
  onResolveIp,
  onSelectIp,
  onRestoreTempServer,
  isRestoringServer,
  onRestoreSavedServer,
  enableProbeBinding,
  onOpenProbeBinding,
  tcpingResult,
  isTcpingLoading,
  onTcping,
  onOpenTagManage,
  onEditClashConfig,
  onOpenClashDialog,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
  isDeletingNode,
  onDelete,
  onDeleteTemp,
}: TabletNodeRowContentProps) {
  const isExpanded = mode === 'expanded'
  const isEditing = isExpanded && editingNode?.id === node.id
  const nodeKey = node.isSaved ? String(node.dbId) : node.id
  const network = getParsedStringField(node.parsed?.network)
  const parsedMode = getParsedStringField(node.parsed?.mode)
  const tags =
    node.isSaved && node.dbNode?.tags?.length
      ? node.dbNode.tags
      : [node.dbNode?.tag || node.tag || '手动输入']

  const renderIpButton = () => {
    if (!node.parsed?.server) return null
    const serverIsIp = isIpAddress(node.parsed.server)
    const hasOriginalServer = !node.isSaved && node.originalServer

    if (node.isSaved && serverIsIp) return null

    if (hasOriginalServer) {
      return (
        <Button
          variant='ghost'
          size='sm'
          className={
            isExpanded
              ? 'size-5 shrink-0 border border-orange-500/50 p-0 hover:border-orange-500'
              : 'size-5 shrink-0 border border-orange-500/50 p-0'
          }
          title={isExpanded ? '恢复原始域名' : undefined}
          onClick={() => onRestoreTempServer(node.id)}
        >
          <Undo2 className='size-3 text-orange-500' />
        </Button>
      )
    }

    if (isExpanded && ipMenuState?.nodeId === nodeKey) {
      return (
        <DropdownMenu
          open={true}
          onOpenChange={(open) => !open && onCloseIpMenu()}
        >
          <DropdownMenuTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className='border-primary/50 hover:border-primary size-5 shrink-0 border p-0'
              title='选择IP地址'
            >
              <img
                src={IpIcon}
                alt='IP'
                className='size-3 [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]'
              />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='start'>
            {ipMenuState.ips.map((ip) => (
              <DropdownMenuItem key={ip} onClick={() => onSelectIp(node, ip)}>
                <span className='font-mono'>{ip}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )
    }

    return (
      <Button
        variant='ghost'
        size='sm'
        className={
          isExpanded
            ? 'border-primary/50 hover:border-primary size-5 shrink-0 border p-0'
            : 'border-primary/50 size-5 shrink-0 border p-0'
        }
        title={isExpanded ? '解析IP地址' : undefined}
        disabled={resolvingIpFor === nodeKey}
        onClick={() => onResolveIp(node)}
      >
        <img
          src={IpIcon}
          alt='IP'
          className='size-3 [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]'
        />
      </Button>
    )
  }

  const renderTcpingButton = () => {
    if (!node.parsed) return null

    if (
      tcpingResult?.success &&
      tcpingResult.latency !== undefined &&
      !isTcpingLoading
    ) {
      if (isExpanded) {
        const latencyColor =
          tcpingResult.latency < 100
            ? 'border-green-500/50 hover:border-green-500 text-green-600'
            : tcpingResult.latency < 200
              ? 'border-orange-500/50 hover:border-orange-500 text-orange-500'
              : 'border-red-500/50 hover:border-red-500 text-red-500'
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant='ghost'
                size='sm'
                className={`h-5 shrink-0 border px-1 font-mono text-xs ${latencyColor}`}
                onClick={() => onTcping(node)}
              >
                {tcpingResult.latency < 1000
                  ? `${Math.round(tcpingResult.latency)}ms`
                  : `${(tcpingResult.latency / 1000).toFixed(1)}s`}
              </Button>
            </TooltipTrigger>
            <TooltipContent>点击重新测试</TooltipContent>
          </Tooltip>
        )
      }

      const latencyColor =
        tcpingResult.latency < 100
          ? 'text-green-600'
          : tcpingResult.latency < 200
            ? 'text-yellow-500'
            : 'text-red-500'
      return (
        <Button
          variant='ghost'
          size='sm'
          className={`h-5 shrink-0 border px-1 font-mono text-xs ${latencyColor}`}
          onClick={() => onTcping(node)}
        >
          {Math.round(tcpingResult.latency)}ms
        </Button>
      )
    }

    if (tcpingResult && !tcpingResult.success && !isTcpingLoading) {
      if (isExpanded) {
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant='ghost'
                size='sm'
                className='h-5 shrink-0 border border-red-500/50 px-1 font-mono text-xs text-red-500 hover:border-red-500'
                onClick={() => onTcping(node)}
              >
                超时
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {tcpingResult.error || '连接失败，点击重试'}
            </TooltipContent>
          </Tooltip>
        )
      }

      return (
        <Button
          variant='ghost'
          size='sm'
          className='h-5 shrink-0 border border-red-500/50 px-1 text-xs text-red-500'
          onClick={() => onTcping(node)}
        >
          超时
        </Button>
      )
    }

    if (isExpanded) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className='border-primary/50 hover:border-primary size-5 shrink-0 border p-0'
              disabled={isTcpingLoading}
              onClick={() => onTcping(node)}
            >
              {isTcpingLoading ? (
                <Loader2 className='text-primary size-3 animate-spin' />
              ) : (
                <Zap className='size-3 text-[#d97757]' />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {isTcpingLoading ? '测试中...' : 'TCPing 测试'}
          </TooltipContent>
        </Tooltip>
      )
    }

    return (
      <Button
        variant='ghost'
        size='sm'
        className='border-primary/50 size-5 shrink-0 border p-0'
        disabled={isTcpingLoading}
        onClick={() => onTcping(node)}
      >
        {isTcpingLoading ? (
          <Loader2 className='size-3 animate-spin' />
        ) : (
          <Zap className='size-3 text-[#d97757]' />
        )}
      </Button>
    )
  }

  const nameActionButtons = (
    <>
      <Button
        variant='ghost'
        size='icon'
        className={
          isExpanded
            ? 'size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
            : 'size-7 shrink-0 text-[#d97757]'
        }
        onClick={() => onNameEditStart(node)}
        disabled={
          isExpanded ? (node.isSaved ? isUpdatingNodeName : false) : undefined
        }
      >
        <Pencil className='size-4' />
      </Button>
      {node.isSaved && node.dbNode && !node.dbNode.protocol.includes('⇋') && (
        <Button
          variant='ghost'
          size='icon'
          className={
            isExpanded
              ? 'size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
              : 'size-7 shrink-0 text-[#d97757]'
          }
          onClick={() => onOpenExchange(node.dbNode!)}
        >
          <img
            src={ExchangeIcon}
            alt='交换'
            className='size-4 [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]'
          />
        </Button>
      )}
      {node.isSaved && node.dbNode && (
        <FlagEmojiPicker
          onSelect={(flag) => onSetNodeFlag(node.dbNode!.id, flag)}
          onAutoDetect={() => onAddSingleNodeEmoji(node.dbNode!.id)}
          disabled={addingEmojiForNode === node.dbNode.id}
          loading={addingEmojiForNode === node.dbNode.id}
          className={
            isExpanded
              ? 'size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
              : 'size-7 shrink-0 text-[#d97757]'
          }
        />
      )}
    </>
  )

  const serverRowContent = node.parsed && (
    <div
      className={
        isExpanded
          ? 'text-muted-foreground mt-0.5 flex items-center gap-1 text-xs'
          : 'mt-0.5 flex items-center gap-1'
      }
    >
      <span
        className={
          isExpanded
            ? 'truncate font-mono'
            : 'text-muted-foreground truncate font-mono text-xs'
        }
      >
        {node.parsed.server}:{node.parsed.port}
      </span>
      {isExpanded && network && network !== 'tcp' && (
        <Badge variant='outline' className='shrink-0 text-xs'>
          {network}
        </Badge>
      )}
      {isExpanded && network === 'xhttp' && parsedMode && (
        <Badge variant='outline' className='shrink-0 text-xs'>
          {parsedMode}
        </Badge>
      )}
      {renderIpButton()}
      {isExpanded && node.isSaved && node.dbNode?.original_server && (
        <Button
          variant='ghost'
          size='sm'
          className='border-primary/50 hover:border-primary size-5 shrink-0 border p-0'
          title='恢复原始域名'
          disabled={isRestoringServer}
          onClick={() => onRestoreSavedServer(node.dbId)}
        >
          <Undo2 className='size-3' />
        </Button>
      )}
      {enableProbeBinding && node.isSaved && node.dbNode && (
        <Button
          variant='ghost'
          size='sm'
          className={
            isExpanded
              ? 'border-primary/50 hover:border-primary size-5 shrink-0 border p-0'
              : 'border-primary/50 size-5 shrink-0 border p-0'
          }
          title={
            isExpanded
              ? node.dbNode.probe_server
                ? `当前绑定: ${node.dbNode.probe_server}`
                : '绑定探针服务器'
              : undefined
          }
          onClick={() => onOpenProbeBinding(node.dbNode!)}
        >
          <Activity
            className={`size-3 ${node.dbNode.probe_server ? 'text-green-600' : 'text-[#d97757]'}`}
          />
        </Button>
      )}
      {renderTcpingButton()}
    </div>
  )

  const tagBadges = tags.map((t) => (
    <Badge
      key={t}
      variant='secondary'
      className={
        isExpanded
          ? 'hover:bg-primary/20 max-w-[90px] cursor-pointer truncate text-xs transition-colors'
          : 'hover:bg-primary/20 max-w-full cursor-pointer truncate text-xs transition-colors'
      }
      onClick={(e) => {
        e.stopPropagation()
        if (node.isSaved && node.dbNode) {
          onOpenTagManage(node.dbNode.id, t)
        }
      }}
    >
      {t}
    </Badge>
  ))

  if (isExpanded) {
    return (
      <>
        <TableCell className='w-9 px-2'>{dragHandle}</TableCell>
        <TableCell>
          <NodeProtocolBadge node={node} />
        </TableCell>
        <TableCell className='max-w-[300px] min-w-[200px] font-medium'>
          {isEditing ? (
            <div className='min-w-0'>
              <div className='flex items-center gap-1'>
                <Input
                  value={editingNode.value}
                  onChange={(e) => onNameEditChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      onNameEditSubmit(node)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      onNameEditCancel()
                    }
                  }}
                  className='h-7 min-w-0 flex-1'
                  autoFocus
                  onClick={(e) => e.stopPropagation()}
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
              {node.parsed && (
                <div className='text-muted-foreground mt-0.5 flex items-center gap-1 text-xs'>
                  <span className='truncate font-mono'>
                    {node.parsed.server}:{node.parsed.port}
                  </span>
                  {network && network !== 'tcp' && (
                    <Badge variant='outline' className='shrink-0 text-xs'>
                      {network}
                    </Badge>
                  )}
                  {network === 'xhttp' && parsedMode && (
                    <Badge variant='outline' className='shrink-0 text-xs'>
                      {parsedMode}
                    </Badge>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className='flex min-w-0 items-center gap-2'>
              <div className='min-w-0 flex-1'>
                <NodeRelayIndicator
                  dbNode={node.dbNode}
                  nodeIdToName={nodeIdToName}
                  onUnbindRelayGroup={onUnbindRelayGroup}
                />
                <div className='flex items-center gap-1'>
                  <span className='truncate'>
                    <Twemoji>{node.name || '未知'}</Twemoji>
                  </span>
                  {node.isSaved && (
                    <Check className='size-4 shrink-0 text-green-600' />
                  )}
                  {hiddenBadge}
                </div>
                {serverRowContent}
              </div>
              {nameActionButtons}
            </div>
          )}
        </TableCell>
        <TableCell>
          <div className='flex flex-wrap gap-1'>
            {tagBadges}
            {node.isSaved && node.dbNode?.probe_server && (
              <Badge
                variant='secondary'
                className='flex items-center gap-1 text-xs'
              >
                <Activity className='size-3' />
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell className='text-center'>
          <NodeConfigActions
            node={node}
            variant='icon'
            buttonClassName='h-7 w-7'
            iconClassName='h-4 w-4'
            openClashDialogOnEdit={false}
            showEmptyPlaceholder={true}
            showTempSubButton={false}
            copyButtonTitle='复制 URI'
            onEditClashConfig={onEditClashConfig}
            onCopyUri={onCopyUri}
            onShowQrCode={onShowQrCode}
          />
        </TableCell>
        <TableCell className='text-center'>
          <NodeDeleteDialog
            node={node}
            isDeletingNode={isDeletingNode}
            onDelete={onDelete}
            onDeleteTemp={onDeleteTemp}
            triggerVariant='ghost'
            triggerClassName='h-7 text-xs'
          />
        </TableCell>
      </>
    )
  }

  return (
    <>
      <div style={{ width: '36px' }} className='shrink-0'>
        {node.isSaved && node.dbId && (
          <Checkbox
            checked={isSelected}
            onCheckedChange={(checked) =>
              onToggleSelect(node.dbId!, Boolean(checked))
            }
            onClick={(e) => e.stopPropagation()}
          />
        )}
      </div>
      <div style={{ width: '60px' }} className='shrink-0'>
        <NodeProtocolBadge node={node} />
      </div>
      <div className='min-w-0 flex-1 px-2' onClick={(e) => e.stopPropagation()}>
        <NodeRelayIndicator
          dbNode={node.dbNode}
          nodeIdToName={nodeIdToName}
          onUnbindRelayGroup={onUnbindRelayGroup}
        />
        <div className='flex min-w-0 items-center gap-2'>
          <span
            className='min-w-0 flex-1 truncate text-sm font-medium'
            title={node.name || '未知'}
          >
            <Twemoji>{node.name || '未知'}</Twemoji>
          </span>
          {node.isSaved && <Check className='size-4 shrink-0 text-green-600' />}
          {hiddenBadge}
          {nameActionButtons}
        </div>
        {serverRowContent}
      </div>
      <div
        style={{ width: '100px' }}
        className='flex shrink-0 flex-wrap gap-0.5 px-2'
      >
        {tagBadges}
      </div>
      <div
        style={{ width: '132px' }}
        className='shrink-0 text-center'
        onClick={(e) => e.stopPropagation()}
      >
        <NodeConfigActions
          node={node}
          variant='icon'
          buttonClassName='h-7 w-7'
          iconClassName='h-3.5 w-3.5'
          openClashDialogOnEdit={true}
          showEmptyPlaceholder={false}
          showTempSubButton={true}
          onEditClashConfig={onEditClashConfig}
          onOpenClashDialog={onOpenClashDialog}
          onCopyUri={onCopyUri}
          onShowQrCode={onShowQrCode}
          onOpenTempSub={onOpenTempSub}
        />
      </div>
      <div
        style={{ width: '70px' }}
        className='shrink-0 text-center'
        onClick={(e) => e.stopPropagation()}
      >
        <NodeDeleteDialog
          node={node}
          isDeletingNode={isDeletingNode}
          onDelete={onDelete}
          onDeleteTemp={onDeleteTemp}
          triggerVariant='ghost'
          triggerClassName='h-7 text-xs'
        />
      </div>
    </>
  )
}
