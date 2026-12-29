import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { ChevronDown, Menu } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import {
  adminNavLinks,
  applyNavMenuConfig,
  baseNavLinks,
  navGroupLabels,
  navGroupOrder,
  navMenuQueryFn,
  type NavGroup,
  type NavLink,
} from '@/lib/nav-links'
import { profileQueryFn } from '@/lib/profile'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { NavIcon } from '@/components/layout/nav-icon'
import { ThemeSwitch } from '@/components/theme-switch'
import { UserMenu } from './user-menu'

const DESKTOP_NAV_BUTTON_CLASS =
  'pixel-button bg-background/75 text-foreground hover:bg-accent/35 hover:text-accent-foreground dark:bg-input/30 dark:hover:bg-accent/45 dark:hover:text-accent-foreground inline-flex h-9 shrink-0 items-center justify-start gap-2 border-[color:rgba(137,110,96,0.45)] px-3 py-2 text-sm font-semibold tracking-widest whitespace-nowrap uppercase transition-all dark:border-[color:rgba(255,255,255,0.18)]'

const ACTIVE_NAV_CLASS =
  'bg-primary/20 text-primary border-[color:rgba(217,119,87,0.55)] dark:bg-primary/20 dark:border-[color:rgba(217,119,87,0.55)]'

function isRouteActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function Topbar() {
  const { auth } = useAuthStore()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)

  const navSlotRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const measureRowRef = useRef<HTMLDivElement>(null)
  const moreMeasureRef = useRef<HTMLSpanElement>(null)

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const isAdmin = Boolean(profile?.is_admin)

  // 管理员配的菜单顺序/隐藏。取不到就按默认顺序全显示 —— 导航不该因为一个
  // 附属请求失败而变空。
  const { data: navMenu } = useQuery({
    queryKey: ['nav-menu'],
    queryFn: navMenuQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const allNavLinks = useMemo(
    () =>
      applyNavMenuConfig(
        isAdmin ? [...baseNavLinks, ...adminNavLinks] : baseNavLinks,
        navMenu
      ),
    [isAdmin, navMenu]
  )

  const primaryCandidates = useMemo(
    () => allNavLinks.filter((link) => link.group === 'subscription'),
    [allNavLinks]
  )
  const secondaryLinks = useMemo(
    () => allNavLinks.filter((link) => link.group !== 'subscription'),
    [allNavLinks]
  )

  const [visiblePrimaryCount, setVisiblePrimaryCount] = useState(
    primaryCandidates.length
  )

  const primarySignature = useMemo(
    () => primaryCandidates.map((link) => link.to).join('|'),
    [primaryCandidates]
  )

  const measureLayout = useCallback(() => {
    const slot = navSlotRef.current
    const measureRow = measureRowRef.current
    if (!slot || !measureRow) return

    const availableWidth = slot.clientWidth
    // 移动端(< md)桌面导航隐藏时宽度为 0,跳过测量
    if (availableWidth <= 0) return

    const itemNodes = measureRow.querySelectorAll<HTMLElement>(
      '[data-measure-item]'
    )
    const itemWidths = Array.from(itemNodes, (node) =>
      Math.ceil(node.getBoundingClientRect().width)
    )
    const count = itemWidths.length

    if (count === 0) {
      setVisiblePrimaryCount(0)
      return
    }

    const navStyle = navRef.current ? getComputedStyle(navRef.current) : null
    const parsedGap = navStyle
      ? Number.parseFloat(navStyle.columnGap || navStyle.gap || '8')
      : 8
    const gap = Number.isFinite(parsedGap) ? parsedGap : 8
    const moreWidth = moreMeasureRef.current
      ? Math.ceil(moreMeasureRef.current.getBoundingClientRect().width)
      : 0

    // 没有二级菜单时,先检查所有主菜单项能否不带「更多」全部放下
    if (secondaryLinks.length === 0) {
      const totalWidth =
        itemWidths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, count - 1)
      if (totalWidth <= availableWidth) {
        setVisiblePrimaryCount(count)
        return
      }
    }

    // 需要「更多」下拉时,为其预留真实渲染宽度与间距
    let usedWidth = 0
    let fitCount = 0
    for (let i = 0; i < count; i++) {
      const nextUsed = usedWidth + (i > 0 ? gap : 0) + itemWidths[i]
      const requiredWithMore = nextUsed + gap + moreWidth
      if (requiredWithMore <= availableWidth) {
        usedWidth = nextUsed
        fitCount = i + 1
      } else {
        break
      }
    }

    setVisiblePrimaryCount(fitCount)
  }, [secondaryLinks.length])

  useLayoutEffect(() => {
    const rafId = requestAnimationFrame(measureLayout)

    const resizeObserver = new ResizeObserver(() => {
      measureLayout()
    })

    if (navSlotRef.current) {
      resizeObserver.observe(navSlotRef.current)
    }
    if (measureRowRef.current) {
      resizeObserver.observe(measureRowRef.current)
    }

    window.addEventListener('resize', measureLayout)

    let cancelled = false
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) {
          measureLayout()
        }
      })
    }

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      window.removeEventListener('resize', measureLayout)
    }
  }, [measureLayout, primarySignature])

  const clampedVisibleCount = Math.min(
    visiblePrimaryCount,
    primaryCandidates.length
  )
  const visiblePrimaryLinks = primaryCandidates.slice(0, clampedVisibleCount)
  const overflowPrimaryLinks = primaryCandidates.slice(clampedVisibleCount)
  const overflowLinks = useMemo(
    () => [...overflowPrimaryLinks, ...secondaryLinks],
    [overflowPrimaryLinks, secondaryLinks]
  )

  const groupedOverflowLinks = useMemo(() => {
    const groups: {
      group: NavGroup
      label: string
      links: NavLink[]
    }[] = []
    for (const group of navGroupOrder) {
      const links = overflowLinks.filter((link) => link.group === group)
      if (links.length > 0) {
        groups.push({
          group,
          label: navGroupLabels[group],
          links,
        })
      }
    }
    return groups
  }, [overflowLinks])

  const hasActiveOverflow = useMemo(
    () => overflowLinks.some((link) => isRouteActive(pathname, link.to)),
    [overflowLinks, pathname]
  )

  return (
    <header className='bg-background/80 supports-[backdrop-filter]:bg-background/60 fixed top-0 right-0 left-0 z-50 border-b border-[color:rgba(241,140,110,0.22)] backdrop-blur'>
      {/* 隐藏测量行:使用与可见顶栏按钮完全一致的样式,测量真实文字与图标宽度 */}
      <div
        aria-hidden='true'
        className='pointer-events-none invisible fixed -top-[9999px] left-0 flex items-center gap-2 whitespace-nowrap'
      >
        <div ref={measureRowRef} className='flex items-center gap-2'>
          {primaryCandidates.map(({ title, to, icon: Icon }) => (
            <span
              key={to}
              data-measure-item
              className={DESKTOP_NAV_BUTTON_CLASS}
            >
              <NavIcon icon={Icon} to={to} className='size-[18px] shrink-0' />
              <span>{title}</span>
            </span>
          ))}
        </div>
        <span ref={moreMeasureRef} className={DESKTOP_NAV_BUTTON_CLASS}>
          <span>更多</span>
          <ChevronDown className='size-4 shrink-0' />
        </span>
      </div>

      <div className='flex h-16 items-center justify-between gap-3 px-4 sm:gap-4 sm:px-6'>
        <div className='flex min-w-0 flex-1 items-center gap-3 sm:gap-5'>
          {/* Mobile Unified Navigation Drawer Trigger (< md) */}
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger asChild>
              <Button
                type='button'
                variant='outline'
                size='icon'
                aria-label='打开导航菜单'
                className='pixel-button bg-background/75 hover:bg-accent/35 dark:bg-input/30 dark:hover:bg-accent/45 h-9 w-9 shrink-0 border-[color:rgba(137,110,96,0.45)] md:hidden dark:border-[color:rgba(255,255,255,0.18)]'
              >
                <Menu className='h-5 w-5' />
                <span className='sr-only'>打开菜单</span>
              </Button>
            </SheetTrigger>
            <SheetContent side='left' className='w-72 gap-0 p-0'>
              <SheetHeader className='border-b border-[color:rgba(241,140,110,0.22)] px-4 py-4 text-left'>
                <SheetTitle className='flex items-center gap-3'>
                  <img
                    src={`${import.meta.env.BASE_URL}images/logo.webp`}
                    alt='妙妙屋 Logo'
                    className='h-8 w-8 shrink-0 border-2 border-[color:rgba(241,140,110,0.4)] shadow-[3px_3px_0_rgba(0,0,0,0.2)]'
                  />
                  <span className='pixel-text text-primary text-base'>
                    妙妙屋
                  </span>
                </SheetTitle>
                <SheetDescription className='sr-only'>
                  主导航菜单
                </SheetDescription>
              </SheetHeader>
              <nav
                aria-label='移动端导航'
                className='flex flex-1 flex-col gap-1.5 overflow-y-auto p-3'
              >
                {allNavLinks.map(({ title, to, icon: Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    activeOptions={{ exact: to === '/' }}
                    onClick={() => setMobileMenuOpen(false)}
                    className='pixel-button bg-background/75 text-foreground hover:bg-accent/35 hover:text-accent-foreground dark:bg-input/30 dark:hover:bg-accent/45 dark:hover:text-accent-foreground flex h-10 w-full items-center gap-3 border-[color:rgba(137,110,96,0.45)] px-3 py-2 text-sm font-semibold tracking-wider transition-all dark:border-[color:rgba(255,255,255,0.18)]'
                    activeProps={{
                      className: ACTIVE_NAV_CLASS,
                    }}
                  >
                    <NavIcon
                      icon={Icon}
                      to={to}
                      className='size-[18px] shrink-0'
                    />
                    <span className='truncate'>{title}</span>
                  </Link>
                ))}
              </nav>
            </SheetContent>
          </Sheet>

          <Link
            to='/'
            className='hover:text-primary flex shrink-0 items-center gap-3 text-lg font-semibold tracking-tight transition outline-none focus:outline-none'
          >
            <img
              src={`${import.meta.env.BASE_URL}images/logo.webp`}
              alt='妙妙屋 Logo'
              className='h-10 w-10 shrink-0 border-2 border-[color:rgba(241,140,110,0.4)] shadow-[4px_4px_0_rgba(0,0,0,0.2)]'
            />
            <span className='pixel-text text-primary inline text-base whitespace-nowrap md:hidden lg:inline'>
              妙妙屋
            </span>
          </Link>

          {/* Desktop Navigation Slot (md+) */}
          <div ref={navSlotRef} className='hidden min-w-0 flex-1 md:flex'>
            {/* data-glass-nav:液态玻璃「流动滑块」指示器的容器锚点(见 lib/glass-indicator.ts),
                滑块对第一层子项(data-nav-item)做布局动画,选中项由 TanStack Link 自动打的
                data-status="active" 标出。非 glass 主题下这些属性完全无副作用。 */}
            <nav
              ref={navRef}
              aria-label='主导航'
              data-glass-nav
              className='flex items-center gap-2'
            >
              {visiblePrimaryLinks.map(({ title, to, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  activeOptions={{ exact: to === '/' }}
                  data-nav-item
                  aria-label={title}
                  title={title}
                  className={DESKTOP_NAV_BUTTON_CLASS}
                  activeProps={{
                    className: ACTIVE_NAV_CLASS,
                  }}
                >
                  <NavIcon
                    icon={Icon}
                    to={to}
                    className='size-[18px] shrink-0'
                  />
                  <span>{title}</span>
                </Link>
              ))}

              {overflowLinks.length > 0 && (
                <DropdownMenu
                  open={moreMenuOpen}
                  onOpenChange={setMoreMenuOpen}
                >
                  <DropdownMenuTrigger asChild>
                    <button
                      type='button'
                      data-nav-item
                      data-status={hasActiveOverflow ? 'active' : undefined}
                      aria-label='更多导航菜单'
                      className={cn(
                        DESKTOP_NAV_BUTTON_CLASS,
                        'cursor-pointer',
                        hasActiveOverflow && ACTIVE_NAV_CLASS
                      )}
                    >
                      <span>更多</span>
                      <ChevronDown
                        className={cn(
                          'size-4 shrink-0 transition-transform duration-150',
                          moreMenuOpen && 'rotate-180'
                        )}
                      />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align='start'
                    className='pixel-border w-48 py-1.5'
                  >
                    {groupedOverflowLinks.map(
                      ({ group, label, links }, groupIndex) => (
                        <Fragment key={group}>
                          {groupIndex > 0 && <DropdownMenuSeparator />}
                          <DropdownMenuGroup>
                            <DropdownMenuLabel className='text-muted-foreground px-3 py-1 text-xs font-semibold tracking-wider'>
                              {label}
                            </DropdownMenuLabel>
                            {links.map(({ title, to, icon: Icon }) => (
                              <DropdownMenuItem key={to} asChild>
                                <Link
                                  to={to}
                                  activeOptions={{ exact: to === '/' }}
                                  className='hover:bg-accent/35 focus:bg-accent/35 flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm'
                                  activeProps={{
                                    className:
                                      'bg-primary/20 text-primary font-semibold',
                                  }}
                                  onClick={() => setMoreMenuOpen(false)}
                                >
                                  <NavIcon
                                    icon={Icon}
                                    to={to}
                                    className='size-[18px] shrink-0'
                                  />
                                  <span>{title}</span>
                                </Link>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuGroup>
                        </Fragment>
                      )
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </nav>
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-2 sm:gap-3'>
          <ThemeSwitch />
          <UserMenu />
        </div>
      </div>
    </header>
  )
}
