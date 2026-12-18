/** The five tabs of a group, in order. */
export const GROUP_TABS = [
  'overview',
  'add',
  'activity',
  'charts',
  'settings',
] as const
export type GroupTab = (typeof GROUP_TABS)[number]

/** Where each tab opens. */
export function groupTabHref(groupId: string, tab: GroupTab) {
  const path = {
    overview: 'expenses',
    add: 'expenses/create',
    activity: 'activity',
    charts: 'stats',
    settings: 'edit',
  }[tab]
  return `/groups/${groupId}/${path}`
}

/** The settings pages, each reached from the settings tab. */
export const SETTINGS_PAGES = [
  'edit',
  'access',
  'information',
  'notifications',
  'import',
] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]

export function settingsPageHref(groupId: string, page: SettingsPage) {
  return page === 'import'
    ? `/groups/${groupId}/expenses/import`
    : `/groups/${groupId}/${page}`
}

/** Which tab a page of the group belongs to. */
export function groupTabForPath(pathname: string): GroupTab {
  const parts = pathname.split('/').filter(Boolean)
  // ['groups', groupId, section, ...rest]
  const [section, sub] = [parts[2] ?? '', parts[3] ?? '']
  switch (section) {
    case 'expenses':
      if (sub === 'create') return 'add'
      if (sub === 'import') return 'settings'
      return 'overview'
    case 'activity':
      return 'activity'
    case 'stats':
      return 'charts'
    case 'edit':
    case 'access':
    case 'information':
    case 'notifications':
      return 'settings'
    default:
      return 'overview'
  }
}
