import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { ChevronDown, Menu, Search } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { useCommandPaletteStore } from '@/stores/command-palette-store'
import {
  adminNavLinks,
  applyNavMenuConfig,
  baseNavLinks,
  groupNavLinks,
  navMenuQueryFn,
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
  'pixel-button bg-background/75 text-foreground hover:bg-accent/35 hover:text-accent-foreground dark:bg-input/30 dark:hover:bg-accent/45 dark:hover:text-accent-foreground inline-flex h-9 shrink-0 items-center justify-start gap-2 border-[color:rgba(137,110,96,0.45)] px-3 py-2 text-sm font-semibold tracking-wide whitespace-nowrap transition-all dark:border-[color:rgba(255,255,255,0.18)]'

const ACTIVE_NAV_CLASS =
  'bg-primary/20 text-primary border-[color:rgba(217,119,87,0.55)] dark:bg-primary/20 dark:border-[color:rgba(217,119,87,0.55)]'

function isRouteActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function Topbar() {
  const { auth } = useAuthStore()
  const setPaletteOpen = useCommandPaletteStore((s) => s.setOpen)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const isAdmin = Boolean(profile?.is_admin)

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

  const primaryLinks = useMemo(
    () => allNavLinks.filter((link) => link.group === 'subscription'),
    [allNavLinks]
  )
  const secondaryLinks = useMemo(
    () => allNavLinks.filter((link) => link.group !== 'subscription'),
    [allNavLinks]
  )

  const groupedMobileLinks = useMemo(
    () => groupNavLinks(allNavLinks),
    [allNavLinks]
  )

  const groupedSecondaryLinks = useMemo(
    () => groupNavLinks(secondaryLinks),
    [secondaryLinks]
  )

  const hasActiveSecondary = useMemo(
    () => secondaryLinks.some((link) => isRouteActive(pathname, link.to)),
    [secondaryLinks, pathname]
  )

  return (
    <header className='bg-background/80 supports-[backdrop-filter]:bg-background/60 fixed top-0 right-0 left-0 z-50 border-b border-[color:rgba(241,140,110,0.22)] backdrop-blur'>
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
                title='打开导航菜单'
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
                className='flex flex-1 flex-col gap-3 overflow-y-auto p-3'
              >
                {groupedMobileLinks.map(
                  ({ group, label, links }, groupIndex) => (
                    <Fragment key={group}>
                      {groupIndex > 0 && (
                        <div
                          className='border-border/70 border-t'
                          role='separator'
                        />
                      )}
                      <div className='flex flex-col gap-1.5'>
                        <div className='text-muted-foreground px-1 text-xs font-semibold tracking-wider'>
                          {label}
                        </div>
                        {links.map(({ title, to, icon: Icon }) => (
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
                      </div>
                    </Fragment>
                  )
                )}
              </nav>
            </SheetContent>
          </Sheet>

          <Link
            to='/'
            aria-label='返回首页'
            title='妙妙屋首页'
            className='hover:text-primary flex shrink-0 items-center gap-2.5 text-lg font-semibold tracking-tight transition outline-none focus:outline-none'
          >
            <img
              src={`${import.meta.env.BASE_URL}images/logo.webp`}
              alt='妙妙屋 Logo'
              className='h-9 w-9 shrink-0 border-2 border-[color:rgba(241,140,110,0.4)] shadow-[3px_3px_0_rgba(0,0,0,0.2)]'
            />
            <span className='pixel-text text-primary inline text-base whitespace-nowrap md:hidden lg:inline'>
              妙妙屋
            </span>
          </Link>

          {/* Streamlined Desktop Navigation (md+) */}
          <nav
            aria-label='主导航'
            data-glass-nav
            className='hidden min-w-0 items-center gap-2 md:flex'
          >
            {primaryLinks.map(({ title, to, icon: Icon }) => (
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
                <NavIcon icon={Icon} to={to} className='size-[18px] shrink-0' />
                <span>{title}</span>
              </Link>
            ))}

            {secondaryLinks.length > 0 && (
              <DropdownMenu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <button
                    type='button'
                    data-nav-item
                    data-status={hasActiveSecondary ? 'active' : undefined}
                    aria-label='更多系统导航菜单'
                    title='更多系统导航菜单'
                    className={cn(
                      DESKTOP_NAV_BUTTON_CLASS,
                      'cursor-pointer',
                      hasActiveSecondary && ACTIVE_NAV_CLASS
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
                  {groupedSecondaryLinks.map(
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

        <div className='flex shrink-0 items-center gap-2 sm:gap-2.5'>
          {/* Global Cmd+K Command Palette Trigger */}
          <Button
            type='button'
            variant='outline'
            size='sm'
            aria-label='打开全局命令面板 (⌘K)'
            title='搜索页面、节点或命令 (⌘K / Ctrl+K)'
            onClick={() => setPaletteOpen(true)}
            className='text-muted-foreground hover:text-foreground h-9 gap-2 px-2.5 sm:px-3'
          >
            <Search className='size-4 shrink-0' />
            <span className='hidden text-xs sm:inline'>搜索或命令</span>
            <kbd className='bg-muted text-muted-foreground border-border hidden rounded border px-1.5 py-0.5 font-mono text-[11px] sm:inline-block'>
              ⌘K
            </kbd>
          </Button>
          <ThemeSwitch />
          <UserMenu />
        </div>
      </div>
    </header>
  )
}
