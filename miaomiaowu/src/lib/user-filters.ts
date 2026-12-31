export type UserRoleFilter = 'all' | 'admin' | 'user'
export type UserStatusFilter = 'all' | 'active' | 'disabled'

type UserFilterState = {
  searchQuery: string
  roleFilter: UserRoleFilter
  statusFilter: UserStatusFilter
}

export type FilterableUser = {
  username?: string | null
  nickname?: string | null
  email?: string | null
  role?: string | null
  is_active: boolean
}

export const DEFAULT_USER_FILTERS: UserFilterState = {
  searchQuery: '',
  roleFilter: 'all',
  statusFilter: 'all',
}

export function hasActiveUserFilters(filters: UserFilterState): boolean {
  return (
    filters.searchQuery.trim().length > 0 ||
    filters.roleFilter !== 'all' ||
    filters.statusFilter !== 'all'
  )
}

export function filterUsers<T extends FilterableUser>(
  users: readonly T[],
  filters: UserFilterState
): T[] {
  const query = filters.searchQuery.trim().toLowerCase()

  return users.filter((user) => {
    if (filters.roleFilter === 'admin' && user.role !== 'admin') {
      return false
    }
    if (filters.roleFilter === 'user' && user.role === 'admin') {
      return false
    }

    if (filters.statusFilter === 'active' && !user.is_active) {
      return false
    }
    if (filters.statusFilter === 'disabled' && user.is_active) {
      return false
    }

    if (query) {
      const username = (user.username ?? '').toLowerCase()
      const nickname = (user.nickname ?? '').toLowerCase()
      const email = (user.email ?? '').toLowerCase()
      if (
        !username.includes(query) &&
        !nickname.includes(query) &&
        !email.includes(query)
      ) {
        return false
      }
    }

    return true
  })
}
