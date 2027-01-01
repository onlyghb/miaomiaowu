import { useMemo, useState } from 'react'
import { Check, ChevronsUpDown, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

interface TagComboboxProps {
  id?: string
  value: string
  options: string[]
  onChange: (value: string) => void
  placeholder?: string
  emptyText?: string
  allowClear?: boolean
  mono?: boolean
  className?: string
  ariaLabel?: string
}

export function TagCombobox({
  id,
  value,
  options,
  onChange,
  placeholder = '选择或输入标签',
  emptyText = '未找到匹配标签',
  allowClear = false,
  mono = false,
  className,
  ariaLabel,
}: TagComboboxProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const normalizedOptions = useMemo(() => {
    const seen = new Set<string>()
    const list: string[] = []
    for (const opt of options) {
      const trimmed = opt.trim()
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed)
        list.push(trimmed)
      }
    }
    return list
  }, [options])

  const trimmedSearch = search.trim()
  const hasExactMatch =
    trimmedSearch !== '' &&
    normalizedOptions.some(
      (opt) => opt.toLowerCase() === trimmedSearch.toLowerCase()
    )

  const handleSelect = (nextValue: string) => {
    onChange(nextValue)
    setSearch('')
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) {
          setSearch('')
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type='button'
          variant='outline'
          role='combobox'
          aria-expanded={open}
          aria-label={ariaLabel}
          className={cn(
            'bg-background hover:bg-muted/40 h-8 w-full justify-between px-2.5 text-xs font-normal',
            mono && 'font-mono',
            !value && 'text-muted-foreground',
            className
          )}
        >
          <span className='truncate'>{value || placeholder}</span>
          <span className='ml-1 flex shrink-0 items-center gap-0.5'>
            {allowClear && value && (
              <span
                role='button'
                tabIndex={-1}
                aria-label='清除'
                className='text-muted-foreground hover:text-foreground rounded-xs p-0.5'
                onClick={(e) => {
                  e.stopPropagation()
                  onChange('')
                }}
              >
                <X className='size-3' />
              </span>
            )}
            <ChevronsUpDown className='size-3.5 opacity-50' />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align='start'
        className='w-[var(--radix-popover-trigger-width)] min-w-[200px] p-0'
      >
        <Command shouldFilter={true}>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder='搜索或输入自定义标签...'
            className='h-8 text-xs'
            onKeyDown={(e) => {
              if (e.key === 'Enter' && trimmedSearch && !hasExactMatch) {
                e.preventDefault()
                handleSelect(trimmedSearch)
              }
            }}
          />
          <CommandList className='max-h-52'>
            <CommandEmpty className='py-2 text-center text-xs'>
              {trimmedSearch ? (
                <button
                  type='button'
                  onClick={() => handleSelect(trimmedSearch)}
                  className='text-primary hover:bg-accent inline-flex w-full items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium'
                >
                  <Plus className='size-3.5' />
                  使用自定义值「{trimmedSearch}」
                </button>
              ) : (
                <span className='text-muted-foreground'>{emptyText}</span>
              )}
            </CommandEmpty>
            {normalizedOptions.length > 0 && (
              <CommandGroup heading='当前模板标签'>
                {normalizedOptions.map((opt) => (
                  <CommandItem
                    key={opt}
                    value={opt}
                    onSelect={() => handleSelect(opt)}
                    className={cn('text-xs', mono && 'font-mono')}
                  >
                    <Check
                      className={cn(
                        'mr-1.5 size-3.5 shrink-0',
                        value === opt ? 'opacity-100' : 'opacity-0'
                      )}
                    />
                    <span className='truncate'>{opt}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {trimmedSearch &&
              !hasExactMatch &&
              normalizedOptions.length > 0 && (
                <CommandGroup heading='自定义'>
                  <CommandItem
                    value={`__custom__:${trimmedSearch}`}
                    onSelect={() => handleSelect(trimmedSearch)}
                    className='text-primary text-xs'
                  >
                    <Plus className='mr-1.5 size-3.5 shrink-0' />
                    <span className='truncate'>
                      使用自定义值「{trimmedSearch}」
                    </span>
                  </CommandItem>
                </CommandGroup>
              )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
