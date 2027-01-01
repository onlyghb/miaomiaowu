import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, GitCompareArrows, Loader2 } from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { computeLineDiff } from './singbox-studio-helpers'

interface SingboxTemplateDiffDialogProps {
  open: boolean
  templates: string[]
  initialLeft: string
  initialRight: string
  onOpenChange: (open: boolean) => void
}

function SingboxTemplateDiffInner({
  templates,
  initialLeft,
  initialRight,
}: {
  templates: string[]
  initialLeft: string
  initialRight: string
}) {
  const [leftName, setLeftName] = useState(initialLeft)
  const [rightName, setRightName] = useState(initialRight)
  const [onlyChanges, setOnlyChanges] = useState(false)

  const { data: leftContent = '', isFetching: isFetchingLeft } = useQuery({
    queryKey: ['rule-template-content', leftName],
    queryFn: async () => {
      const res = await api.get<{ content?: string }>(
        `/api/admin/rule-templates/${encodeURIComponent(leftName)}`
      )
      return res.data?.content ?? ''
    },
    enabled: Boolean(leftName),
  })

  const { data: rightContent = '', isFetching: isFetchingRight } = useQuery({
    queryKey: ['rule-template-content', rightName],
    queryFn: async () => {
      const res = await api.get<{ content?: string }>(
        `/api/admin/rule-templates/${encodeURIComponent(rightName)}`
      )
      return res.data?.content ?? ''
    },
    enabled: Boolean(rightName),
  })

  const isLoading = isFetchingLeft || isFetchingRight

  const diff = useMemo(
    () => computeLineDiff(leftContent, rightContent),
    [leftContent, rightContent]
  )

  const visibleRows = useMemo(
    () =>
      onlyChanges ? diff.rows.filter((row) => row.type !== 'equal') : diff.rows,
    [diff.rows, onlyChanges]
  )

  return (
    <>
      <DialogHeader className='bg-card shrink-0 border-b px-5 py-4'>
        <div className='flex flex-wrap items-center justify-between gap-3 pr-6'>
          <div className='flex items-center gap-2.5'>
            <div className='bg-primary/15 text-primary flex size-8 items-center justify-center rounded-lg'>
              <GitCompareArrows className='size-4' />
            </div>
            <div>
              <DialogTitle className='text-base'>模板差异对比</DialogTitle>
              <DialogDescription className='text-xs'>
                并排比对两份 sing-box 1.14 模板的 JSON 配置差异
              </DialogDescription>
            </div>
          </div>
          <div className='flex items-center gap-2 pr-8'>
            {!isLoading && (
              <>
                {diff.addedCount === 0 && diff.removedCount === 0 ? (
                  <Badge variant='secondary' className='text-xs'>
                    内容完全一致
                  </Badge>
                ) : (
                  <div className='flex items-center gap-1.5 font-mono text-xs'>
                    <Badge
                      variant='secondary'
                      className='bg-teal-500/15 text-teal-700 dark:text-teal-300'
                    >
                      +{diff.addedCount}
                    </Badge>
                    <Badge
                      variant='secondary'
                      className='bg-destructive/15 text-destructive'
                    >
                      -{diff.removedCount}
                    </Badge>
                  </div>
                )}
              </>
            )}
            <label className='flex cursor-pointer items-center gap-1.5 text-xs'>
              <Switch checked={onlyChanges} onCheckedChange={setOnlyChanges} />
              <span className='text-muted-foreground'>仅看差异</span>
            </label>
          </div>
        </div>

        <div className='mt-3 flex flex-wrap items-center gap-2'>
          <div className='min-w-[180px] flex-1'>
            <Select value={leftName} onValueChange={setLeftName}>
              <SelectTrigger className='h-8 font-mono text-xs'>
                <SelectValue placeholder='选择基准模板' />
              </SelectTrigger>
              <SelectContent>
                {templates.map((name) => (
                  <SelectItem
                    key={name}
                    value={name}
                    className='font-mono text-xs'
                  >
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='size-8 shrink-0'
            title='交换左右模板'
            aria-label='交换左右模板'
            onClick={() => {
              setLeftName(rightName)
              setRightName(leftName)
            }}
          >
            <ArrowLeftRight className='size-3.5' />
          </Button>
          <div className='min-w-[180px] flex-1'>
            <Select value={rightName} onValueChange={setRightName}>
              <SelectTrigger className='h-8 font-mono text-xs'>
                <SelectValue placeholder='选择对比模板' />
              </SelectTrigger>
              <SelectContent>
                {templates.map((name) => (
                  <SelectItem
                    key={name}
                    value={name}
                    className='font-mono text-xs'
                  >
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </DialogHeader>

      <div className='min-h-0 flex-1 overflow-auto font-mono text-xs'>
        {isLoading ? (
          <div className='text-muted-foreground flex h-full items-center justify-center gap-2'>
            <Loader2 className='size-4 animate-spin' />
            正在加载模板内容...
          </div>
        ) : visibleRows.length === 0 ? (
          <div className='text-muted-foreground flex h-full items-center justify-center'>
            {onlyChanges ? '两份模板没有差异行。' : '模板内容为空。'}
          </div>
        ) : (
          <div className='min-w-[680px]'>
            <div className='bg-muted/50 text-muted-foreground sticky top-0 z-10 grid grid-cols-2 border-b text-[11px] font-medium'>
              <div className='truncate border-r px-3 py-1.5'>{leftName}</div>
              <div className='truncate px-3 py-1.5'>{rightName}</div>
            </div>
            <div className='divide-border/40 divide-y'>
              {visibleRows.map((row, idx) => (
                <div key={idx} className='grid grid-cols-2 leading-5'>
                  <div
                    className={`flex min-w-0 border-r ${
                      row.type === 'remove'
                        ? 'bg-destructive/10 text-destructive'
                        : ''
                    }`}
                  >
                    <span className='text-muted-foreground/70 w-10 shrink-0 px-2 text-right select-none'>
                      {row.leftLine ?? ''}
                    </span>
                    <span className='w-4 shrink-0 text-center select-none'>
                      {row.type === 'remove' ? '-' : ''}
                    </span>
                    <span className='min-w-0 flex-1 pr-2 whitespace-pre'>
                      {row.leftText}
                    </span>
                  </div>
                  <div
                    className={`flex min-w-0 ${
                      row.type === 'add'
                        ? 'bg-teal-500/10 text-teal-800 dark:text-teal-300'
                        : ''
                    }`}
                  >
                    <span className='text-muted-foreground/70 w-10 shrink-0 px-2 text-right select-none'>
                      {row.rightLine ?? ''}
                    </span>
                    <span className='w-4 shrink-0 text-center select-none'>
                      {row.type === 'add' ? '+' : ''}
                    </span>
                    <span className='min-w-0 flex-1 pr-2 whitespace-pre'>
                      {row.rightText}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

export function SingboxTemplateDiffDialog({
  open,
  templates,
  initialLeft,
  initialRight,
  onOpenChange,
}: SingboxTemplateDiffDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex h-[min(88vh,760px)] w-[min(96vw,1160px)] max-w-[1160px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1160px]'>
        {open ? (
          <SingboxTemplateDiffInner
            key={`${initialLeft}::${initialRight}`}
            templates={templates}
            initialLeft={initialLeft}
            initialRight={initialRight}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
