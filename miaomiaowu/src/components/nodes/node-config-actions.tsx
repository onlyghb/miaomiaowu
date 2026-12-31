import type React from 'react'
import { Copy, Eye, Link2, QrCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type ParsedNode, type TempNode } from './types'

interface NodeConfigActionsProps {
  node: TempNode
  variant: 'mobile' | 'icon'
  buttonClassName?: string
  iconClassName?: string
  openSingboxDialogOnEdit?: boolean
  showEmptyPlaceholder?: boolean
  showTempSubButton?: boolean
  requireSavedForCopyAndTempSub?: boolean
  copyButtonTitle?: string
  renderEditButton?: (button: React.ReactNode) => React.ReactNode
  onEditSingboxConfig: (node: ParsedNode | TempNode) => void
  onOpenSingboxDialog?: () => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub?: (dbId: number) => void
}

export function NodeConfigActions({
  node,
  variant,
  buttonClassName = 'h-7 w-7',
  iconClassName = 'h-4 w-4',
  openSingboxDialogOnEdit = true,
  showEmptyPlaceholder = false,
  showTempSubButton = false,
  requireSavedForCopyAndTempSub = true,
  copyButtonTitle,
  renderEditButton,
  onEditSingboxConfig,
  onOpenSingboxDialog,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
}: NodeConfigActionsProps) {
  const handleEditClick = (e: React.MouseEvent) => {
    if (variant === 'mobile') {
      e.stopPropagation()
    }
    if (node.isSaved && node.dbNode) {
      onEditSingboxConfig(node.dbNode)
    } else if (!node.isSaved) {
      onEditSingboxConfig(node)
    }
    if (openSingboxDialogOnEdit && onOpenSingboxDialog) {
      onOpenSingboxDialog()
    }
  }

  if (variant === 'mobile') {
    if (!node.singbox) return null

    return (
      <>
        <Button
          variant='outline'
          size='sm'
          className='flex-1'
          onClick={handleEditClick}
        >
          <Eye className='mr-1 size-4' />
          配置
        </Button>
        {node.isSaved && (
          <>
            <Button
              variant='outline'
              size='sm'
              className='flex-1'
              onClick={() =>
                node.isSaved && node.dbNode && onCopyUri(node.dbNode)
              }
            >
              <Copy className='mr-1 size-4' />
              复制
            </Button>
            <Button
              variant='outline'
              size='sm'
              className='flex-1'
              title='显示节点二维码'
              aria-label='显示节点二维码'
              onClick={() => node.dbNode && onShowQrCode(node.dbNode)}
            >
              <QrCode className='mr-1 size-4' />
              二维码
            </Button>
          </>
        )}
      </>
    )
  }

  if (!node.singbox) {
    return showEmptyPlaceholder ? (
      <span className='text-muted-foreground text-xs'>-</span>
    ) : null
  }

  const editButton = (
    <Button
      variant='ghost'
      size='icon'
      className={buttonClassName}
      title='查看或编辑 sing-box 配置'
      aria-label='查看或编辑 sing-box 配置'
      onClick={handleEditClick}
    >
      <Eye className={iconClassName} />
    </Button>
  )

  const showCopyButton = !requireSavedForCopyAndTempSub || Boolean(node.isSaved)
  const showLinkButton =
    showTempSubButton &&
    (!requireSavedForCopyAndTempSub || Boolean(node.isSaved))

  return (
    <div className='flex justify-center gap-1'>
      {renderEditButton ? renderEditButton(editButton) : editButton}
      {showCopyButton && (
        <Button
          variant='ghost'
          size='icon'
          className={buttonClassName}
          title={copyButtonTitle || '复制节点 URI'}
          aria-label={copyButtonTitle || '复制节点 URI'}
          onClick={() => node.isSaved && node.dbNode && onCopyUri(node.dbNode)}
        >
          <Copy className={iconClassName} />
        </Button>
      )}
      {node.isSaved && (
        <Button
          variant='ghost'
          size='icon'
          className={buttonClassName}
          title='显示节点二维码'
          aria-label='显示节点二维码'
          onClick={() => node.dbNode && onShowQrCode(node.dbNode)}
        >
          <QrCode className={iconClassName} />
        </Button>
      )}
      {showLinkButton && (
        <Button
          variant='ghost'
          size='icon'
          className={buttonClassName}
          title='生成临时订阅'
          aria-label='生成临时订阅'
          onClick={() => {
            if (node.isSaved && node.dbId && onOpenTempSub) {
              onOpenTempSub(node.dbId)
            }
          }}
        >
          <Link2 className={iconClassName} />
        </Button>
      )}
    </div>
  )
}
