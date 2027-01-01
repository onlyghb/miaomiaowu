import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'

interface ClearableSearchInputProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  ariaLabel: string
  clearAriaLabel?: string
  className?: string
}

export function ClearableSearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearAriaLabel = '清除搜索',
  className,
}: ClearableSearchInputProps) {
  return (
    <div className={cn('relative min-w-[240px] flex-1 sm:max-w-md', className)}>
      <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2' />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className='h-9 pr-8 pl-9 text-sm'
      />
      {value ? (
        <button
          type='button'
          aria-label={clearAriaLabel}
          onClick={() => onChange('')}
          className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded p-0.5'
        >
          <X className='size-3.5' />
        </button>
      ) : null}
    </div>
  )
}

interface FilterPillOption<T extends string> {
  value: T
  label: string
}

interface FilterPillGroupProps<T extends string> {
  ariaLabel: string
  options: ReadonlyArray<FilterPillOption<T>>
  value: T
  onChange: (value: T) => void
  counts?: Partial<Record<T, number>>
  hideCountValue?: string
  className?: string
}

export function FilterPillGroup<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
  counts,
  hideCountValue = 'all',
  className,
}: FilterPillGroupProps<T>) {
  return (
    <div
      role='group'
      aria-label={ariaLabel}
      className={cn('flex flex-wrap items-center gap-1.5', className)}
    >
      {options.map((option) => {
        const active = value === option.value
        const count = counts?.[option.value] ?? 0
        return (
          <button
            key={option.value}
            type='button'
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              active
                ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <span>{option.label}</span>
            {option.value !== hideCountValue && count > 0 ? (
              <span
                className={cn(
                  'font-mono text-[11px]',
                  active ? 'opacity-90' : 'opacity-70'
                )}
              >
                {count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
