// 菜单排序与显示/隐藏 —— 管理员统一设定,对所有人生效。
//
// 隐藏只影响导航,路由本身还在 —— 知道地址的人照样进得去,所以它是整理界面用的,
// 不是权限手段。卡片文案里说明了。
//
// 菜单清单见 lib/nav-links.ts。
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Loader2,
  Menu,
  RotateCcw,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  allNavLinksForConfig,
  buildGroupedNavOrder,
  flattenGroupedNavOrder,
  navGroupLabels,
  navGroupOrder,
  navMenuQueryFn,
  normalizeNavMenuConfig,
  type NavGroup,
  type NavLink,
  type NavMenuConfig,
} from '@/lib/nav-links'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { QueryCardState } from '@/components/query-card-state'

const navGroupPlacementLabels: Record<NavGroup, string> = {
  subscription: '顶栏主入口',
  system: '「更多」下拉菜单',
}

interface NavMenuDraft {
  groupedOrder: Record<NavGroup, string[]>
  hidden: string[]
}

/** 把 list[index] 与相邻项交换(dir=-1 上移,1 下移),越界返回原数组。 */
function moveItem<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir
  if (index < 0 || to < 0 || to >= list.length) return list
  const next = list.slice()
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

function SortableRow({
  link,
  hidden,
  onToggle,
  onMove,
  isFirst,
  isLast,
}: {
  link: NavLink
  hidden: boolean
  onToggle: (to: string, visible: boolean) => void
  onMove: (dir: -1 | 1) => void
  isFirst: boolean
  isLast: boolean
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: link.to })
  const Icon = link.icon
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
      }}
      className='bg-card flex items-center gap-3 border px-3 py-2'
    >
      <button
        type='button'
        // 手机上把手柄的点按区域放大(图标不变)
        className='text-muted-foreground cursor-grab touch-none active:cursor-grabbing max-md:-m-2 max-md:p-2'
        aria-label={`拖动排序 ${link.title}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className='size-4' />
      </button>
      <Icon className='text-muted-foreground size-4 shrink-0' />
      <span className='min-w-0 flex-1 truncate text-sm'>{link.title}</span>
      <code className='text-muted-foreground hidden font-mono text-xs sm:block'>
        {link.to}
      </code>
      <Switch
        checked={!hidden}
        onCheckedChange={(v) => onToggle(link.to, v)}
        aria-label={`显示 ${link.title}`}
      />
      {/* 触屏与桌面键盘用户均可使用上移/下移按钮排序 */}
      <div className='-mr-1 flex shrink-0 items-center'>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-8'
          disabled={isFirst}
          aria-label={`上移 ${link.title}`}
          onClick={() => onMove(-1)}
        >
          <ChevronUp className='size-4' />
        </Button>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-8'
          disabled={isLast}
          aria-label={`下移 ${link.title}`}
          onClick={() => onMove(1)}
        >
          <ChevronDown className='size-4' />
        </Button>
      </div>
    </div>
  )
}

export function NavMenuCard() {
  const queryClient = useQueryClient()
  const allLinks = useMemo(() => allNavLinksForConfig(), [])
  const knownPaths = useMemo(() => allLinks.map((l) => l.to), [allLinks])
  const byTo = useMemo(
    () => new Map(allLinks.map((l) => [l.to, l])),
    [allLinks]
  )
  const [draft, setDraft] = useState<NavMenuDraft | null>(null)

  const query = useQuery({
    queryKey: ['nav-menu'],
    queryFn: navMenuQueryFn,
    staleTime: 5 * 60 * 1000,
  })
  const data = query.data

  const serverGroupedOrder = useMemo(
    () => buildGroupedNavOrder(allLinks, data),
    [allLinks, data]
  )
  const serverHidden = useMemo(
    () => normalizeNavMenuConfig(data, knownPaths).hidden,
    [data, knownPaths]
  )

  const groupedOrder = draft?.groupedOrder ?? serverGroupedOrder
  const hidden = draft?.hidden ?? serverHidden
  const dirty = draft !== null

  const sensors = useSensors(
    // 拖动 8px 才算开始:否则点开关和抓手柄会互相抢事件。
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  )

  const updateGroupOrder = (group: NavGroup, nextGroupOrder: string[]) => {
    setDraft((prev) => {
      const baseGroupedOrder = prev?.groupedOrder ?? serverGroupedOrder
      const baseHidden = prev?.hidden ?? serverHidden
      return {
        groupedOrder: {
          ...baseGroupedOrder,
          [group]: nextGroupOrder,
        },
        hidden: baseHidden,
      }
    })
  }

  const onGroupDragEnd = (group: NavGroup, e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const currentOrder = groupedOrder[group] ?? []
    const from = currentOrder.indexOf(String(active.id))
    const to = currentOrder.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    updateGroupOrder(group, arrayMove(currentOrder, from, to))
  }

  const saveMutation = useMutation({
    mutationFn: async (payload: NavMenuConfig) =>
      (await api.put('/api/admin/system-settings/nav-menu', payload)).data,
    onSuccess: (_res, payload) => {
      queryClient.setQueryData(['nav-menu'], payload)
      setDraft(null)
      queryClient.invalidateQueries({ queryKey: ['nav-menu'] })
      toast.success('菜单设置已保存')
    },
    onError: handleServerError,
  })

  return (
    <Card>
      <CardHeader className='pb-4'>
        <CardTitle className='flex items-center gap-2'>
          <Menu className='size-5' /> 菜单排序
        </CardTitle>
        <CardDescription>
          按分组拖动排序、开关显隐，对所有用户生效。隐藏仅收起顶栏与移动端导航入口，不作为权限控制（直接访问路径或使用
          ⌘K 命令面板仍可进入）。
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        <QueryCardState
          isLoading={query.isLoading}
          isError={query.isError}
          isFetching={query.isFetching}
          hasData={query.data !== undefined}
          errorTitle='加载菜单排序设置失败'
          onRetry={() => void query.refetch()}
        >
          {navGroupOrder.map((group, groupIndex) => {
            const groupOrder = groupedOrder[group] ?? []
            const rows = groupOrder
              .map((to) => byTo.get(to))
              .filter(Boolean) as NavLink[]
            return (
              <div
                key={group}
                className={
                  groupIndex > 0
                    ? 'border-border/70 space-y-2 border-t pt-4'
                    : 'space-y-2'
                }
              >
                <div className='flex items-center justify-between gap-2'>
                  <h3 className='text-sm font-medium'>
                    {navGroupLabels[group]}
                  </h3>
                  <Badge
                    variant='secondary'
                    className='text-muted-foreground font-normal'
                  >
                    {navGroupPlacementLabels[group]}
                  </Badge>
                </div>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={(e) => onGroupDragEnd(group, e)}
                >
                  <SortableContext
                    items={groupOrder}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className='space-y-2'>
                      {rows.map((link, i) => (
                        <SortableRow
                          key={link.to}
                          link={link}
                          hidden={hidden.includes(link.to)}
                          isFirst={i === 0}
                          isLast={i === rows.length - 1}
                          onMove={(dir) => {
                            const idx = groupOrder.indexOf(link.to)
                            const next = moveItem(groupOrder, idx, dir)
                            if (next !== groupOrder) {
                              updateGroupOrder(group, next)
                            }
                          }}
                          onToggle={(to, visible) => {
                            setDraft((prev) => {
                              const baseGroupedOrder =
                                prev?.groupedOrder ?? serverGroupedOrder
                              const baseHidden = prev?.hidden ?? serverHidden
                              const nextHidden = visible
                                ? baseHidden.filter((x) => x !== to)
                                : baseHidden.includes(to)
                                  ? baseHidden
                                  : [...baseHidden, to]
                              return {
                                groupedOrder: baseGroupedOrder,
                                hidden: nextHidden,
                              }
                            })
                          }}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              </div>
            )
          })}

          <div className='flex gap-2 pt-1'>
            <Button
              disabled={!dirty || saveMutation.isPending}
              onClick={() =>
                saveMutation.mutate({
                  order: flattenGroupedNavOrder(groupedOrder),
                  hidden,
                })
              }
            >
              {saveMutation.isPending && (
                <Loader2 className='mr-2 size-4 animate-spin' />
              )}
              保存
            </Button>
            <Button
              variant='outline'
              disabled={saveMutation.isPending}
              onClick={() => {
                setDraft({
                  groupedOrder: buildGroupedNavOrder(allLinks, null),
                  hidden: [],
                })
              }}
            >
              <RotateCcw className='mr-2 size-4' /> 恢复默认
            </Button>
          </div>
        </QueryCardState>
      </CardContent>
    </Card>
  )
}
