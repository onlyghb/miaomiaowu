import { Link } from '@tanstack/react-router'
import {
  Activity,
  Eye,
  EyeOff,
  FilePlus2,
  Gauge,
  Link2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'

interface NodeWorkbenchToolbarProps {
  totalNodes: number
  filteredNodesCount: number
  searchQuery: string
  onSearchChange: (value: string) => void
  availableProtocols: { protocol: string; count: number }[]
  selectedProtocols: Set<string>
  onToggleProtocol: (protocol: string) => void
  availableTags: { tag: string; count: number }[]
  selectedTags: Set<string>
  onToggleTag: (tag: string) => void
  hasActiveFilters: boolean
  onClearFilters: () => void
  hiddenCount: number
  showHiddenNodes: boolean
  onToggleShowHidden: () => void
  onOpenHideDialog: () => void
  onOpenSpeedTest: () => void
  onOpenNodeProbe: () => void
  onSyncExternal: () => void
  onOpenImport: () => void
  onCreateSubscriptionFromTags?: () => void
  onOpenClearAll: () => void
  canClearAll: boolean
}

export function NodeWorkbenchToolbar({
  totalNodes,
  filteredNodesCount,
  searchQuery,
  onSearchChange,
  availableProtocols,
  selectedProtocols,
  onToggleProtocol,
  availableTags,
  selectedTags,
  onToggleTag,
  hasActiveFilters,
  onClearFilters,
  hiddenCount,
  showHiddenNodes,
  onToggleShowHidden,
  onOpenHideDialog,
  onOpenSpeedTest,
  onOpenNodeProbe,
  onSyncExternal,
  onOpenImport,
  onCreateSubscriptionFromTags,
  onOpenClearAll,
  canClearAll,
}: NodeWorkbenchToolbarProps) {
  return (
    <div>
      {/* Page Header: Title + Node Count + 3 Clean Primary Actions */}
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='flex items-center gap-3'>
          <h1 className='text-3xl font-semibold tracking-tight'>节点管理</h1>
          <Badge
            variant='secondary'
            className='font-mono text-xs font-medium tabular-nums'
          >
            {hasActiveFilters
              ? `${filteredNodesCount} / ${totalNodes} 个节点`
              : `${totalNodes} 个节点`}
          </Badge>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            asChild
            className='h-9 gap-1.5'
          >
            <Link to='/subscription'>
              <Link2 className='size-4' />
              <span>订阅中心</span>
            </Link>
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={onOpenSpeedTest}
            className='h-9 gap-1.5'
          >
            <Gauge className='size-4' />
            <span>节点测速</span>
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={onSyncExternal}
            className='h-9 gap-1.5'
          >
            <RefreshCw className='size-4' />
            <span>同步外部订阅</span>
          </Button>
          <Button
            type='button'
            size='sm'
            onClick={onOpenImport}
            className='h-9 gap-1.5'
          >
            <Plus className='size-4' />
            <span>导入 sing-box</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-9 w-9'
                aria-label='更多全局操作'
                title='更多全局操作'
              >
                <MoreHorizontal className='size-4' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-48'>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={onOpenNodeProbe}
              >
                <Activity className='size-4' />
                <span>节点探测</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className='cursor-pointer gap-2'
                onClick={onOpenHideDialog}
              >
                <EyeOff className='size-4' />
                <span>
                  管理隐藏节点{hiddenCount > 0 ? ` (${hiddenCount})` : ''}
                </span>
              </DropdownMenuItem>
              {hiddenCount > 0 && (
                <DropdownMenuItem
                  className='cursor-pointer gap-2'
                  onClick={onToggleShowHidden}
                >
                  <Eye className='size-4' />
                  <span>
                    {showHiddenNodes ? '收起已隐藏节点' : '显示已隐藏节点'}
                  </span>
                </DropdownMenuItem>
              )}
              {canClearAll && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className='text-destructive focus:text-destructive cursor-pointer gap-2'
                    onClick={onOpenClearAll}
                  >
                    <Trash2 className='size-4' />
                    <span>清空所有节点</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Compact Search & Multi-Facet Filter Bar */}
      <div className='bg-card border-border mt-8 flex flex-col gap-3 rounded-xl border px-3.5 py-3 shadow-xs'>
        <div className='flex flex-wrap items-center gap-3'>
          <div className='relative min-w-[220px] flex-1 sm:max-w-sm'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
            <Input
              type='text'
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder='搜索节点名称、域名、端口或标签...'
              aria-label='搜索节点'
              className='h-9 pr-8 pl-8 text-sm'
            />
            {searchQuery && (
              <button
                type='button'
                onClick={() => onSearchChange('')}
                aria-label='清除搜索关键词'
                title='清除搜索关键词'
                className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5'
              >
                <X className='size-3.5' />
              </button>
            )}
          </div>

          {selectedTags.size > 0 && onCreateSubscriptionFromTags ? (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={onCreateSubscriptionFromTags}
              className='h-8 gap-1.5 px-2.5 text-xs'
            >
              <FilePlus2 className='size-3.5' />
              <span>创建订阅 ({selectedTags.size} 个标签)</span>
            </Button>
          ) : null}

          {hasActiveFilters && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={onClearFilters}
              className='text-muted-foreground hover:text-foreground h-8 gap-1 px-2 text-xs'
            >
              <X className='size-3.5' />
              <span>清除筛选</span>
            </Button>
          )}
        </div>

        {(availableProtocols.length > 0 || availableTags.length > 0) && (
          <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
            {availableProtocols.length > 0 && (
              <div className='flex flex-wrap items-center gap-1.5'>
                <span className='text-muted-foreground text-xs font-medium'>
                  协议:
                </span>
                {availableProtocols.map(({ protocol, count }) => {
                  const active = selectedProtocols.has(protocol)
                  return (
                    <button
                      key={protocol}
                      type='button'
                      onClick={() => onToggleProtocol(protocol)}
                      aria-pressed={active}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs transition-colors',
                        active
                          ? 'bg-primary/15 text-primary border-primary/40 font-semibold'
                          : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground border-border'
                      )}
                    >
                      <span className='uppercase'>{protocol}</span>
                      <span className='opacity-70'>{count}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {availableProtocols.length > 0 && availableTags.length > 0 && (
              <span
                aria-hidden='true'
                className='bg-border hidden h-4 w-px sm:inline-block'
              />
            )}

            {availableTags.length > 0 && (
              <div className='flex flex-wrap items-center gap-1.5'>
                <span className='text-muted-foreground text-xs font-medium'>
                  标签:
                </span>
                {availableTags.map(({ tag, count }) => {
                  const active = selectedTags.has(tag)
                  return (
                    <button
                      key={tag}
                      type='button'
                      onClick={() => onToggleTag(tag)}
                      aria-pressed={active}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors',
                        active
                          ? 'bg-primary/15 text-primary border-primary/40 font-semibold'
                          : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground border-border'
                      )}
                    >
                      <span>{tag}</span>
                      <span className='font-mono opacity-70'>{count}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
