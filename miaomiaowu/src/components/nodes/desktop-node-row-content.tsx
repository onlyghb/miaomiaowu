import type React from 'react'
import { Activity, Check, Loader2, Pencil, Undo2, X, Zap } from 'lucide-react'
import ExchangeIcon from '@/assets/icons/exchange.svg'
import IpIcon from '@/assets/icons/ip.svg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { TableCell } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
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
  type EditingClashConfigState,
  type EditingNodeState,
  getParsedStringField,
  type IpMenuState,
  isIpAddress,
  type ParsedNode,
  type TcpingResult,
  type TempNode,
} from './types'

interface DesktopNodeRowContentProps {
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
  clashDialogOpen?: boolean
  editingClashConfig?: EditingClashConfigState | null
  configFormat?: 'json' | 'yaml'
  jsonErrorLines?: number[]
  clashConfigError?: string
  isSavingClashConfig?: boolean
  onClashDialogOpenChange?: (open: boolean) => void
  onConfigFormatChange?: (format: 'json' | 'yaml') => void
  onClashConfigChange?: (value: string) => void
  onSaveClashConfig?: () => void
  onCloseClashDialog?: () => void
}

export function DesktopNodeRowContent({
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
  clashDialogOpen = false,
  editingClashConfig = null,
  configFormat = 'json',
  jsonErrorLines = [],
  clashConfigError = '',
  isSavingClashConfig = false,
  onClashDialogOpenChange,
  onConfigFormatChange,
  onClashConfigChange,
  onSaveClashConfig,
  onCloseClashDialog,
}: DesktopNodeRowContentProps) {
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

    const iconSizeClass = isExpanded ? 'size-4' : 'size-3'

    if (hasOriginalServer) {
      return (
        <Button
          variant='ghost'
          size='sm'
          className='size-6 shrink-0 border border-orange-500/50 p-0 hover:border-orange-500'
          title='恢复原始域名'
          onClick={() => onRestoreTempServer(node.id)}
        >
          <Undo2 className={`${iconSizeClass} text-orange-500`} />
        </Button>
      )
    }

    if (ipMenuState?.nodeId === nodeKey) {
      return (
        <DropdownMenu
          open={true}
          onOpenChange={(open) => !open && onCloseIpMenu()}
        >
          <DropdownMenuTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className='border-primary/50 hover:border-primary size-6 shrink-0 border p-0'
              title='选择IP地址'
            >
              <img
                src={IpIcon}
                alt='IP'
                className={`${iconSizeClass} [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]`}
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
        className='border-primary/50 hover:border-primary size-6 shrink-0 border p-0'
        title='解析IP地址'
        disabled={resolvingIpFor === nodeKey}
        onClick={() => onResolveIp(node)}
      >
        <img
          src={IpIcon}
          alt='IP'
          className={`${iconSizeClass} [filter:invert(63%)_sepia(45%)_saturate(1068%)_hue-rotate(327deg)_brightness(95%)_contrast(88%)]`}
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
      const latencyColor = isExpanded
        ? tcpingResult.latency < 100
          ? 'border-green-500/50 hover:border-green-500 text-green-600'
          : tcpingResult.latency < 200
            ? 'border-orange-500/50 hover:border-orange-500 text-orange-500'
            : 'border-red-500/50 hover:border-red-500 text-red-500'
        : tcpingResult.latency < 100
          ? 'border-green-500/50 text-green-600'
          : tcpingResult.latency < 200
            ? 'border-yellow-500/50 text-yellow-500'
            : 'border-red-500/50 text-red-500'

      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className={
                isExpanded
                  ? `ml-1 h-6 shrink-0 border px-1.5 font-mono text-xs ${latencyColor}`
                  : `h-5 shrink-0 border px-1 font-mono text-xs ${latencyColor}`
              }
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

    if (tcpingResult && !tcpingResult.success && !isTcpingLoading) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className={
                isExpanded
                  ? 'ml-1 h-6 shrink-0 border border-red-500/50 px-1.5 font-mono text-xs text-red-500 hover:border-red-500'
                  : 'h-5 shrink-0 border border-red-500/50 px-1 font-mono text-xs text-red-500'
              }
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
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant='ghost'
            size='sm'
            className={
              isExpanded
                ? 'border-primary/50 hover:border-primary ml-1 size-6 shrink-0 border p-0'
                : 'border-primary/50 hover:border-primary size-6 shrink-0 border p-0'
            }
            disabled={isTcpingLoading}
            onClick={() => onTcping(node)}
          >
            {isTcpingLoading ? (
              <Loader2
                className={
                  isExpanded
                    ? 'text-primary size-3.5 animate-spin'
                    : 'text-primary size-3 animate-spin'
                }
              />
            ) : (
              <Zap
                className={
                  isExpanded
                    ? 'size-3.5 text-[#d97757]'
                    : 'size-3 text-[#d97757]'
                }
              />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {isTcpingLoading ? '测试中...' : 'TCPing 测试'}
        </TooltipContent>
      </Tooltip>
    )
  }

  const nameRow = (
    <div className='flex min-w-0 items-center gap-2'>
      <span
        className={
          isExpanded
            ? 'min-w-0 flex-1 truncate'
            : 'min-w-0 flex-1 truncate text-sm font-medium'
        }
        title={node.name || '未知'}
      >
        <Twemoji>{node.name || '未知'}</Twemoji>
      </span>
      {node.isSaved && <Check className='size-4 shrink-0 text-green-600' />}
      {hiddenBadge}
      <Button
        variant='ghost'
        size='icon'
        className='size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
        onClick={(e) => {
          if (!isExpanded) e.stopPropagation()
          onNameEditStart(node)
        }}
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
              ? 'text-muted-foreground hover:text-foreground size-7 shrink-0'
              : 'size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
          }
          onClick={(e) => {
            if (!isExpanded) e.stopPropagation()
            onOpenExchange(node.dbNode!)
          }}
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
          className='size-7 shrink-0 text-[#d97757] hover:text-[#c66647]'
          stopPropagation={!isExpanded}
        />
      )}
    </div>
  )

  const tagBadges = tags.map((t) => (
    <Badge
      key={t}
      variant='secondary'
      className={
        isExpanded
          ? 'hover:bg-primary/20 max-w-[120px] cursor-pointer truncate text-xs transition-colors'
          : 'hover:bg-primary/20 max-w-full cursor-pointer truncate text-xs transition-colors'
      }
      title={isExpanded ? t : undefined}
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

  const serverActions = (
    <>
      {renderIpButton()}
      {node.isSaved && node.dbNode?.original_server && (
        <Button
          variant='ghost'
          size='sm'
          className={
            isExpanded
              ? 'border-primary/50 hover:border-primary ml-1 size-6 shrink-0 border p-0'
              : 'border-primary/50 hover:border-primary size-6 shrink-0 border p-0'
          }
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
              ? 'border-primary/50 hover:border-primary ml-1 size-6 shrink-0 border p-0'
              : 'border-primary/50 hover:border-primary size-6 shrink-0 border p-0'
          }
          title={
            node.dbNode.probe_server
              ? `当前绑定: ${node.dbNode.probe_server}`
              : '绑定探针服务器'
          }
          onClick={() => onOpenProbeBinding(node.dbNode!)}
        >
          <Activity
            className={`${isExpanded ? 'size-4' : 'size-3'} ${node.dbNode.probe_server ? 'text-green-600' : 'text-[#d97757]'}`}
          />
        </Button>
      )}
      {renderTcpingButton()}
    </>
  )

  if (isExpanded) {
    return (
      <>
        <TableCell className='w-9 px-2'>{dragHandle}</TableCell>
        <TableCell>
          <NodeProtocolBadge node={node} />
        </TableCell>
        <TableCell className='max-w-[300px] min-w-[200px] font-medium'>
          {isEditing ? (
            <div className='flex items-center gap-1'>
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
            <div className='min-w-0'>
              <NodeRelayIndicator
                dbNode={node.dbNode}
                nodeIdToName={nodeIdToName}
                onUnbindRelayGroup={onUnbindRelayGroup}
              />
              {nameRow}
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
                {node.dbNode.probe_server}
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell style={{ maxWidth: '280px' }}>
          <div className='text-muted-foreground text-sm'>
            {node.parsed ? (
              <div className='flex min-w-0 items-center gap-2'>
                <div className='min-w-0 flex-1'>
                  <div
                    className='truncate font-mono'
                    title={`${node.parsed.server}:${node.parsed.port}`}
                  >
                    {node.parsed.server}:{node.parsed.port}
                  </div>
                  {network && network !== 'tcp' && (
                    <div className='mt-1 flex items-center gap-1 text-xs'>
                      <Badge variant='outline' className='text-xs'>
                        {network}
                      </Badge>
                      {network === 'xhttp' && parsedMode && (
                        <Badge variant='outline' className='text-xs'>
                          {parsedMode}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
                {serverActions}
              </div>
            ) : (
              '-'
            )}
          </div>
        </TableCell>
        <TableCell className='text-center'>
          <NodeConfigActions
            node={node}
            variant='icon'
            buttonClassName='h-8 w-8'
            iconClassName='h-4 w-4'
            openClashDialogOnEdit={false}
            showEmptyPlaceholder={true}
            showTempSubButton={true}
            requireSavedForCopyAndTempSub={false}
            copyButtonTitle='复制 URI'
            onEditClashConfig={onEditClashConfig}
            onCopyUri={onCopyUri}
            onShowQrCode={onShowQrCode}
            onOpenTempSub={onOpenTempSub}
            renderEditButton={(editButton) => (
              <Dialog
                open={
                  clashDialogOpen &&
                  ((Boolean(node.isSaved) &&
                    editingClashConfig?.nodeId === node.dbNode?.id) ||
                    (!node.isSaved && editingClashConfig?.nodeId === -1))
                }
                onOpenChange={onClashDialogOpenChange}
              >
                <DialogTrigger asChild>{editButton}</DialogTrigger>
                <DialogContent className='flex max-h-[80vh] max-w-4xl flex-col sm:max-w-4xl'>
                  <DialogHeader>
                    <DialogTitle>
                      Clash 配置详情
                      {editingClashConfig?.nodeId === -1 ? '（仅查看）' : ''}
                    </DialogTitle>
                    <DialogDescription>
                      <Twemoji>{node.name || '未知'}</Twemoji>
                      {editingClashConfig?.nodeId === -1 &&
                        ' - 保存节点后可编辑配置'}
                    </DialogDescription>
                  </DialogHeader>
                  <div className='mt-4 flex min-h-0 flex-1 flex-col gap-3'>
                    <div className='flex gap-1'>
                      <Button
                        variant={
                          configFormat === 'json' ? 'default' : 'outline'
                        }
                        size='sm'
                        className='h-7 px-3 text-xs'
                        onClick={() => onConfigFormatChange?.('json')}
                      >
                        JSON
                      </Button>
                      <Button
                        variant={
                          configFormat === 'yaml' ? 'default' : 'outline'
                        }
                        size='sm'
                        className='h-7 px-3 text-xs'
                        onClick={() => onConfigFormatChange?.('yaml')}
                      >
                        YAML
                      </Button>
                    </div>
                    <div className='bg-muted flex flex-1 overflow-auto rounded border'>
                      <div className='bg-muted-foreground/10 text-muted-foreground flex flex-col px-2 py-3 text-right font-mono text-xs select-none'>
                        {editingClashConfig?.config.split('\n').map((_, i) => {
                          const lineNum = i + 1
                          const isErrorLine = jsonErrorLines.includes(lineNum)
                          return (
                            <div
                              key={i}
                              className={`h-5 leading-5 ${isErrorLine ? 'bg-destructive/20 text-destructive font-bold' : ''}`}
                            >
                              {lineNum}
                            </div>
                          )
                        })}
                      </div>
                      <Textarea
                        value={editingClashConfig?.config || ''}
                        onChange={(e) => onClashConfigChange?.(e.target.value)}
                        className='min-h-[400px] flex-1 resize-none rounded-none border-0 font-mono text-xs leading-5 focus-visible:ring-0'
                        placeholder={
                          configFormat === 'yaml'
                            ? '输入 YAML 配置...'
                            : '输入 JSON 配置...'
                        }
                        readOnly={editingClashConfig?.nodeId === -1}
                      />
                    </div>
                    {clashConfigError && (
                      <div className='text-destructive bg-destructive/10 rounded p-2 text-xs'>
                        {clashConfigError}
                      </div>
                    )}
                    <div className='flex justify-end gap-2'>
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={onCloseClashDialog}
                      >
                        {editingClashConfig?.nodeId === -1 ? '关闭' : '取消'}
                      </Button>
                      {editingClashConfig?.nodeId !== -1 && (
                        <Button
                          size='sm'
                          onClick={onSaveClashConfig}
                          disabled={!!clashConfigError || isSavingClashConfig}
                        >
                          {isSavingClashConfig ? '保存中...' : '保存'}
                        </Button>
                      )}
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            )}
          />
        </TableCell>
        <TableCell className='text-center'>
          <NodeDeleteDialog
            node={node}
            isDeletingNode={isDeletingNode}
            onDelete={onDelete}
            onDeleteTemp={onDeleteTemp}
            triggerVariant='ghost'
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
      <div style={{ width: '90px' }} className='shrink-0'>
        <NodeProtocolBadge node={node} />
      </div>
      <div className='min-w-0 flex-1 px-2'>
        <NodeRelayIndicator
          dbNode={node.dbNode}
          nodeIdToName={nodeIdToName}
          onUnbindRelayGroup={onUnbindRelayGroup}
        />
        {nameRow}
      </div>
      <div
        style={{ width: '120px' }}
        className='flex shrink-0 flex-wrap gap-0.5 px-2'
      >
        {tagBadges}
      </div>
      <div
        style={{ width: '280px', maxWidth: '280px' }}
        className='shrink-0 px-2'
        onClick={(e) => e.stopPropagation()}
      >
        {node.parsed ? (
          <div className='flex items-center gap-1'>
            <span className='min-w-0 flex-1 truncate font-mono text-xs'>
              {node.parsed.server}:{node.parsed.port}
            </span>
            {serverActions}
          </div>
        ) : (
          '-'
        )}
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
        style={{ width: '80px' }}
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
