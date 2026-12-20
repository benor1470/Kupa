import { canonicalRedirect } from '@/lib/canonical-host'

const base = 'https://split.helm2yaml.com'
const runApp = 'spliit-abc-ew.a.run.app'

describe('canonicalRedirect', () => {
  it('sends pages on the run.app address to the domain', () => {
    expect(
      canonicalRedirect(
        `https://${runApp}/groups/g1/expenses?x=1`,
        runApp,
        base,
      ),
    ).toBe('https://split.helm2yaml.com/groups/g1/expenses?x=1')
    expect(canonicalRedirect(`https://${runApp}/`, runApp, base)).toBe(
      'https://split.helm2yaml.com/',
    )
  })

  it('leaves the domain itself alone', () => {
    expect(
      canonicalRedirect(
        'https://split.helm2yaml.com/',
        'split.helm2yaml.com',
        base,
      ),
    ).toBeNull()
  })

  it('leaves API calls alone, so health checks keep working', () => {
    expect(
      canonicalRedirect(`https://${runApp}/api/health/readiness`, runApp, base),
    ).toBeNull()
  })

  it('does nothing locally or without a https base address', () => {
    expect(
      canonicalRedirect('http://localhost:3000/', 'localhost:3000', base),
    ).toBeNull()
    expect(
      canonicalRedirect(`https://${runApp}/`, runApp, 'http://localhost:3000'),
    ).toBeNull()
    expect(
      canonicalRedirect(`https://${runApp}/`, runApp, undefined),
    ).toBeNull()
  })
})
