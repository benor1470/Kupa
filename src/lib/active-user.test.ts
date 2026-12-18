import { resolveActiveUser, resolvePendingChoice } from './active-user'

describe('resolveActiveUser', () => {
  const ids = ['ben', 'yuval']

  it('keeps a saved choice that names a participant', () => {
    expect(resolveActiveUser('yuval', ids)).toBe('yuval')
  })

  it('asks again when nothing is saved', () => {
    expect(resolveActiveUser(null, ids)).toBeNull()
    expect(resolveActiveUser('', ids)).toBeNull()
  })

  it('does not accept working as nobody', () => {
    expect(resolveActiveUser('None', ids)).toBeNull()
  })

  it('asks again when the saved participant is not in the group', () => {
    expect(resolveActiveUser('someone-else', ids)).toBeNull()
  })

  it('prefers the participant tied to the code or Google account', () => {
    expect(resolveActiveUser('yuval', ids, 'ben')).toBe('ben')
    expect(resolveActiveUser(null, ids, 'ben')).toBe('ben')
  })

  it('ignores a tied participant that is not in the group', () => {
    expect(resolveActiveUser('yuval', ids, 'gone')).toBe('yuval')
  })
})

describe('resolvePendingChoice', () => {
  const participants = [
    { id: 'p1', name: 'בן' },
    { id: 'p2', name: 'יובל' },
  ]
  it('finds the participant by the name chosen at creation', () => {
    expect(resolvePendingChoice('יובל', participants)).toBe('p2')
  })
  it('returns null for no choice or the old "nobody" choice', () => {
    expect(resolvePendingChoice(null, participants)).toBeNull()
    expect(resolvePendingChoice('None', participants)).toBeNull()
  })
})
