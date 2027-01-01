import { BRAND_LOGO_ALT, BRAND_LOGO_SRC, BRAND_NAME } from '@/config/brand'
import { cn } from '@/lib/utils'

interface BrandLockupProps {
  variant?: 'horizontal' | 'stacked'
  size?: 'sm' | 'md' | 'lg'
  showText?: boolean
  className?: string
  textClassName?: string
}

const IMAGE_SIZE_CLASSES = {
  sm: 'h-8 w-8',
  md: 'h-8 w-8 sm:h-9 sm:w-9',
  lg: 'h-16 w-16',
} as const

export function BrandLockup({
  variant = 'horizontal',
  size = variant === 'stacked' ? 'lg' : 'md',
  showText = variant === 'horizontal',
  className,
  textClassName,
}: BrandLockupProps) {
  const isStacked = variant === 'stacked'

  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center',
        isStacked ? 'flex-col justify-center gap-2' : 'gap-1.5 sm:gap-2.5',
        className
      )}
    >
      <img
        src={BRAND_LOGO_SRC}
        alt={BRAND_LOGO_ALT}
        className={cn(
          IMAGE_SIZE_CLASSES[size],
          'shrink-0 rounded-md border-2 border-[color:rgba(241,140,110,0.4)] bg-[#F5F4EF]/95 object-contain p-0.5 shadow-[3px_3px_0_rgba(0,0,0,0.2)]'
        )}
      />
      {showText && (
        <span
          className={cn(
            'pixel-text text-primary whitespace-nowrap',
            isStacked ? 'text-sm' : 'text-base',
            textClassName
          )}
        >
          {BRAND_NAME}
        </span>
      )}
    </span>
  )
}
