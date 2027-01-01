import { useMemo, useRef } from 'react'
import { tokenizeJson, type JsonTokenType } from '@/lib/json-highlight'
import { cn } from '@/lib/utils'

interface JsonCodeEditorProps {
  id?: string
  value: string
  onChange: (value: string) => void
  hasError?: boolean
  ariaLabel?: string
  minHeightClassName?: string
}

function getTokenColorClass(type: JsonTokenType): string {
  switch (type) {
    case 'key':
      return 'text-sky-600 dark:text-sky-400'
    case 'string':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'number':
      return 'text-amber-600 dark:text-amber-400'
    case 'boolean':
      return 'text-purple-600 dark:text-purple-400'
    case 'null':
      return 'text-rose-500 dark:text-rose-400'
    default:
      return 'text-muted-foreground'
  }
}

/**
 * Single editable, line-numbered, syntax-highlighted JSON code editor.
 * Renders a synchronized-scroll line-number gutter alongside an overlaid
 * transparent-text textarea above a syntax-highlighted <pre> layer.
 */
export function JsonCodeEditor({
  id = 'sb-raw-json',
  value,
  onChange,
  hasError = false,
  ariaLabel = 'sing-box JSON 配置编辑器',
  minHeightClassName = 'min-h-[420px]',
}: JsonCodeEditorProps) {
  const preRef = useRef<HTMLPreElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)

  const highlightedTokens = useMemo(() => tokenizeJson(value), [value])
  const lineCount = useMemo(
    () => Math.max(1, value.split('\n').length),
    [value]
  )

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget
    if (preRef.current) {
      preRef.current.scrollTop = target.scrollTop
      preRef.current.scrollLeft = target.scrollLeft
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = target.scrollTop
    }
  }

  return (
    <div
      className={cn(
        'bg-muted/25 border-border relative flex flex-1 overflow-hidden rounded-lg border font-mono text-xs leading-6 focus-within:ring-2',
        minHeightClassName,
        hasError
          ? 'border-destructive focus-within:ring-destructive/40'
          : 'focus-within:ring-ring/40'
      )}
    >
      {/* Line number gutter */}
      <div
        ref={gutterRef}
        aria-hidden='true'
        className='bg-muted/50 border-border text-muted-foreground/70 w-11 shrink-0 overflow-hidden border-r py-3 pr-2.5 text-right tabular-nums select-none'
      >
        {Array.from({ length: lineCount }, (_, idx) => (
          <div key={idx} className='leading-6'>
            {idx + 1}
          </div>
        ))}
      </div>

      {/* Editor surface: highlighted <pre> + transparent <textarea> */}
      <div className='relative min-w-0 flex-1 overflow-hidden'>
        <pre
          ref={preRef}
          aria-hidden='true'
          className='pointer-events-none absolute inset-0 m-0 overflow-hidden p-3 font-mono text-xs leading-6 whitespace-pre'
        >
          <code>
            {highlightedTokens.map((tok, index) => (
              <span key={index} className={getTokenColorClass(tok.type)}>
                {tok.value}
              </span>
            ))}
            {value.endsWith('\n') ? ' ' : ''}
          </code>
        </pre>

        <textarea
          id={id}
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          spellCheck={false}
          autoCapitalize='off'
          autoCorrect='off'
          wrap='off'
          className='caret-foreground selection:bg-primary/25 relative z-10 h-full w-full resize-none overflow-auto bg-transparent p-3 font-mono text-xs leading-6 whitespace-pre text-transparent focus:outline-none'
        />
      </div>
    </div>
  )
}
