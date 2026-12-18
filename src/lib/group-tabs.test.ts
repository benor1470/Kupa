import { groupTabForPath, groupTabHref, settingsPageHref } from './group-tabs'

describe('group tabs', () => {
  it('maps every page to its tab', () => {
    const cases: [string, string][] = [
      ['/groups/g1', 'overview'],
      ['/groups/g1/expenses', 'overview'],
      ['/groups/g1/expenses/abc/edit', 'overview'],
      ['/groups/g1/balances', 'overview'],
      ['/groups/g1/expenses/create', 'add'],
      ['/groups/g1/activity', 'activity'],
      ['/groups/g1/stats', 'charts'],
      ['/groups/g1/edit', 'settings'],
      ['/groups/g1/access', 'settings'],
      ['/groups/g1/information', 'settings'],
      ['/groups/g1/notifications', 'settings'],
      ['/groups/g1/expenses/import', 'settings'],
    ]
    for (const [path, tab] of cases) expect(groupTabForPath(path)).toBe(tab)
  })

  it('opens each tab on its page', () => {
    expect(groupTabHref('g1', 'overview')).toBe('/groups/g1/expenses')
    expect(groupTabHref('g1', 'add')).toBe('/groups/g1/expenses/create')
    expect(groupTabHref('g1', 'activity')).toBe('/groups/g1/activity')
    expect(groupTabHref('g1', 'charts')).toBe('/groups/g1/stats')
    expect(groupTabHref('g1', 'settings')).toBe('/groups/g1/edit')
    expect(settingsPageHref('g1', 'import')).toBe('/groups/g1/expenses/import')
    expect(settingsPageHref('g1', 'access')).toBe('/groups/g1/access')
  })
})
