import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Check, Copy, Download, Eye, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export type ClashConfigViewerHandle = {
  flushEdit: () => string
  getCurrentValue: () => string
}

type ClashConfigViewerProps = {
  value: string
  onChange: (value: string) => void
  onDirtyChange?: (dirty: boolean) => void
  className?: string
  height?: number
}

const LINE_HEIGHT = 18
/** 超过该行数默认只读虚拟列表，避免巨型 textarea 拖垮页面 */
const AUTO_VIEW_LINES = 200
/** 超过该字符数也强制默认预览模式 */
const AUTO_VIEW_CHARS = 40_000

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export const ClashConfigViewer = memo(
  forwardRef<ClashConfigViewerHandle, ClashConfigViewerProps>(
    function ClashConfigViewer(
      { value, onChange, onDirtyChange, className, height = 400 },
      ref
    ) {
      const lines = useMemo(
        () => (value.length ? value.split('\n') : ['']),
        [value]
      )
      const lineCount = lines.length
      const isLarge =
        lineCount >= AUTO_VIEW_LINES || value.length >= AUTO_VIEW_CHARS

      const [mode, setMode] = useState<'view' | 'edit'>('view')
      const [draft, setDraft] = useState(value)
      const [copied, setCopied] = useState(false)
      const scrollRef = useRef<HTMLDivElement>(null)
      const textareaRef = useRef<HTMLTextAreaElement>(null)
      // 避免外部 value 与本地编辑互相抢写
      const editingRef = useRef(false)
      const draftRef = useRef(value)
      const valueRef = useRef(value)
      valueRef.current = value

      useEffect(() => {
        if (editingRef.current) return
        draftRef.current = value
        setDraft(value)
      }, [value])

      const isDirty = mode === 'edit' && draft !== value

      useEffect(() => {
        onDirtyChange?.(isDirty)
      }, [isDirty, onDirtyChange])

      useEffect(() => {
        return () => {
          onDirtyChange?.(false)
        }
      }, [onDirtyChange])

      const virtualizer = useVirtualizer({
        count: lineCount,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => LINE_HEIGHT,
        overscan: 24,
      })

      const enterEdit = useCallback(() => {
        draftRef.current = valueRef.current
        setDraft(valueRef.current)
        editingRef.current = true
        setMode('edit')
        requestAnimationFrame(() => {
          textareaRef.current?.focus()
        })
      }, [])

      const flushEdit = useCallback(() => {
        if (!editingRef.current) {
          return valueRef.current
        }
        const latest = draftRef.current
        editingRef.current = false
        setMode('view')
        if (latest !== valueRef.current) {
          onChange(latest)
        }
        return latest
      }, [onChange])

      const getCurrentValue = useCallback(() => {
        return editingRef.current ? draftRef.current : valueRef.current
      }, [])

      useImperativeHandle(
        ref,
        () => ({
          flushEdit,
          getCurrentValue,
        }),
        [flushEdit, getCurrentValue]
      )

      const applyEdit = useCallback(() => {
        const latest = draftRef.current
        editingRef.current = false
        onChange(latest)
        setMode('view')
      }, [onChange])

      const cancelEdit = useCallback(() => {
        editingRef.current = false
        draftRef.current = valueRef.current
        setDraft(valueRef.current)
        setMode('view')
      }, [])

      const handleCopy = useCallback(async () => {
        const text = mode === 'edit' ? draftRef.current : valueRef.current
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          toast.success('配置已复制到剪贴板')
          window.setTimeout(() => setCopied(false), 1500)
        } catch {
          toast.error('复制失败，请手动选择文本')
        }
      }, [mode])

      const handleDownload = useCallback(() => {
        const text = mode === 'edit' ? draftRef.current : valueRef.current
        const blob = new Blob([text], { type: 'text/yaml;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'clash-config.yaml'
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(url)
        toast.success('已开始下载配置文件')
      }, [mode])

      return (
        <div className={cn('space-y-2', className)}>
          <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
            <span>
              {lineCount.toLocaleString()} 行 · {formatBytes(value.length)}
              {isLarge && mode === 'view' ? ' · 预览模式（虚拟滚动）' : ''}
              {mode === 'edit' ? ' · 编辑中（保存或分组时自动应用）' : ''}
            </span>
            <div className='flex flex-wrap items-center gap-1'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-8'
                onClick={handleCopy}
              >
                {copied ? (
                  <Check className='h-3.5 w-3.5' />
                ) : (
                  <Copy className='h-3.5 w-3.5' />
                )}
                <span className='ml-1'>{copied ? '已复制' : '复制'}</span>
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-8'
                onClick={handleDownload}
              >
                <Download className='h-3.5 w-3.5' />
                <span className='ml-1'>下载</span>
              </Button>
              {mode === 'view' ? (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-8'
                  onClick={enterEdit}
                >
                  <Pencil className='h-3.5 w-3.5' />
                  <span className='ml-1'>编辑</span>
                </Button>
              ) : (
                <>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8'
                    onClick={cancelEdit}
                  >
                    <Eye className='h-3.5 w-3.5' />
                    <span className='ml-1'>取消</span>
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    className='h-8'
                    onClick={applyEdit}
                  >
                    完成编辑
                  </Button>
                </>
              )}
            </div>
          </div>

          {mode === 'view' ? (
            <div
              ref={scrollRef}
              className='bg-muted/30 overflow-auto overscroll-contain rounded-lg border font-mono text-xs'
              style={{ height, maxHeight: height }}
            >
              <div
                className='relative w-full'
                style={{ height: virtualizer.getTotalSize() }}
              >
                {virtualizer.getVirtualItems().map((item) => (
                  <div
                    key={item.key}
                    className='text-foreground/90 absolute top-0 left-0 flex w-max min-w-full px-3 text-[12px] leading-[18px] whitespace-pre'
                    style={{
                      height: item.size,
                      transform: `translateY(${item.start}px)`,
                    }}
                  >
                    <span className='text-muted-foreground/70 mr-3 inline-block w-10 text-right select-none'>
                      {item.index + 1}
                    </span>
                    <span>{lines[item.index] ?? ''}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className='bg-muted/30 rounded-lg border'>
              {isLarge && (
                <div className='border-b px-3 py-2 text-xs text-amber-600 dark:text-amber-400'>
                  配置较大，编辑时请尽量少改；编辑完成前不会触发整页重渲染。
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => {
                  draftRef.current = e.target.value
                  setDraft(e.target.value)
                }}
                spellCheck={false}
                autoComplete='off'
                autoCorrect='off'
                autoCapitalize='off'
                className='[field-sizing:fixed] w-full resize-none overflow-auto border-0 bg-transparent px-3 py-2 font-mono text-xs leading-[18px] outline-none focus:ring-0'
                style={{ height, maxHeight: height }}
                placeholder='生成配置后显示在这里...'
              />
            </div>
          )}
        </div>
      )
    }
  )
)
