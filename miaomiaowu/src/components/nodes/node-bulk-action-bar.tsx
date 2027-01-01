import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  FilePlus2,
  Flag,
  Link2,
  Loader2,
  MoreHorizontal,
  Pencil,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface NodeBulkActionBarProps {
  selectedCount: number
  realityCandidateCount: number
  batchTcpingLoading: boolean
  addingRegionEmoji: boolean
  disablingSkipCert: boolean
  onClearSelection: () => void
  onBatchTcping: () => void
  onOpenBatchTags: () => void
  onAddRegionEmoji: () => void
  onOpenBatchRename: () => void
  onOpenBatchTempSub: () => void
  onCreateSubscription?: () => void
  onBatchDisableSkipCert: () => void
  onOpenRealityOptions: () => void
  onMoveSelected: (direction: 'top' | 'up' | 'down' | 'bottom') => void
  onBatchDelete: () => void
}

export function NodeBulkActionBar({
  selectedCount,
  realityCandidateCount,
  batchTcpingLoading,
  addingRegionEmoji,
  disablingSkipCert,
  onClearSelection,
  onBatchTcping,
  onOpenBatchTags,
  onAddRegionEmoji,
  onOpenBatchRename,
  onOpenBatchTempSub,
  onCreateSubscription,
  onBatchDisableSkipCert,
  onOpenRealityOptions,
  onMoveSelected,
  onBatchDelete,
}: NodeBulkActionBarProps) {
  if (selectedCount === 0) return null

  return (
    <div
      role='region'
      aria-label='批量节点操作栏'
      className='fixed bottom-5 left-1/2 z-40 w-[calc(100%-2rem)] max-w-fit -translate-x-1/2'
    >
      <div className='bg-foreground text-background dark:bg-card dark:text-foreground dark:border-primary/40 flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-white/15 px-3 py-2 shadow-xl backdrop-blur-md sm:flex-nowrap sm:gap-2 sm:px-4'>
        <div className='flex shrink-0 items-center gap-1.5 pr-1'>
          <span className='text-xs font-semibold whitespace-nowrap tabular-nums sm:text-sm'>
            已选 {selectedCount} 个节点
          </span>
          <button
            type='button'
            onClick={onClearSelection}
            aria-label='取消选择'
            title='取消选择'
            className='hover:bg-background/15 dark:hover:bg-muted rounded p-1 transition-colors'
          >
            <X className='size-3.5' />
          </button>
        </div>

        <span
          aria-hidden='true'
          className='bg-background/25 dark:bg-border h-4 w-px'
        />

        <div className='flex flex-wrap items-center gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            disabled={batchTcpingLoading}
            onClick={onBatchTcping}
            className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted h-8 gap-1.5 px-2.5 text-xs'
          >
            {batchTcpingLoading ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Zap className='size-3.5' />
            )}
            <span>TCPing</span>
          </Button>

          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={onOpenBatchTags}
            className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted h-8 gap-1.5 px-2.5 text-xs'
          >
            <Tag className='size-3.5' />
            <span>管理标签</span>
          </Button>

          <Button
            type='button'
            variant='ghost'
            size='sm'
            disabled={addingRegionEmoji}
            onClick={onAddRegionEmoji}
            className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted h-8 gap-1.5 px-2.5 text-xs'
          >
            {addingRegionEmoji ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Flag className='size-3.5' />
            )}
            <span>地区旗帜</span>
          </Button>

          {onCreateSubscription ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={onCreateSubscription}
              className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted h-8 gap-1.5 px-2.5 text-xs'
            >
              <FilePlus2 className='size-3.5' />
              <span>创建订阅</span>
            </Button>
          ) : null}

          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={onOpenBatchRename}
            className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted hidden h-8 gap-1.5 px-2.5 text-xs sm:inline-flex'
          >
            <Pencil className='size-3.5' />
            <span>批量改名</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                aria-label='更多批量操作'
                title='更多批量操作'
                className='text-background hover:bg-background/15 hover:text-background dark:text-foreground dark:hover:bg-muted h-8 w-8'
              >
                <MoreHorizontal className='size-4' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' side='top' className='w-48'>
              <DropdownMenuItem
                className='cursor-pointer gap-2 sm:hidden'
                onClick={onOpenBatchRename}
              >
                <Pencil className='size-4' />
                <span>批量修改名称</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={onOpenBatchTempSub}
              >
                <Link2 className='size-4' />
                <span>生成临时订阅</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                disabled={disablingSkipCert}
                onClick={onBatchDisableSkipCert}
              >
                <ShieldCheck className='size-4' />
                <span>关闭证书跳过</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={onOpenRealityOptions}
              >
                <Sparkles className='size-4' />
                <span>REALITY 参数 ({realityCandidateCount})</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => onMoveSelected('top')}
              >
                <ArrowUpToLine className='size-4' />
                <span>移到最前</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => onMoveSelected('up')}
              >
                <ArrowUp className='size-4' />
                <span>上移一位</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => onMoveSelected('down')}
              >
                <ArrowDown className='size-4' />
                <span>下移一位</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={() => onMoveSelected('bottom')}
              >
                <ArrowDownToLine className='size-4' />
                <span>移到最后</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-8 gap-1.5 px-2.5 text-xs text-red-300 hover:bg-red-500/20 hover:text-red-200 dark:text-red-400'
              >
                <Trash2 className='size-3.5' />
                <span>删除</span>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>确认批量删除节点</AlertDialogTitle>
                <AlertDialogDescription>
                  确定要删除选中的 {selectedCount} 个节点吗？此操作不可撤销。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction onClick={onBatchDelete}>
                  确认删除
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </div>
  )
}
