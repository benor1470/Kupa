import {
  PushSubscriptionRecord,
  selectPushRecipients,
} from '@/lib/push-recipients'

const sub = (
  id: string,
  participantId: string,
  mode: PushSubscriptionRecord['mode'],
  disabledAt: Date | null = null,
): PushSubscriptionRecord => ({
  id,
  participantId,
  mode,
  endpoint: `https://push.example/${id}`,
  keys: { p256dh: 'k', auth: 'a' },
  disabledAt,
})

const ids = (subs: PushSubscriptionRecord[]) => subs.map((s) => s.id)

describe('selectPushRecipients', () => {
  const expense = {
    paidById: 'dekel',
    paidForIds: ['dekel', 'ben'],
    actorId: 'dekel',
  }

  it('tells "mine" devices only about expenses they pay or share in', () => {
    expect(
      ids(
        selectPushRecipients(
          [sub('1', 'ben', 'mine'), sub('2', 'yuval', 'mine')],
          expense,
        ),
      ),
    ).toEqual(['1'])
  })

  it('tells "all" devices about every expense', () => {
    expect(
      ids(selectPushRecipients([sub('1', 'yuval', 'all')], expense)),
    ).toEqual(['1'])
  })

  it('skips devices that are off or no longer reachable', () => {
    expect(
      selectPushRecipients(
        [sub('1', 'ben', 'off'), sub('2', 'ben', 'all', new Date())],
        expense,
      ),
    ).toEqual([])
  })

  it('does not tell whoever added the expense', () => {
    expect(
      ids(
        selectPushRecipients(
          [sub('1', 'dekel', 'all'), sub('2', 'ben', 'all')],
          expense,
        ),
      ),
    ).toEqual(['2'])
  })

  it('counts the payer as concerned even when not sharing', () => {
    expect(
      ids(
        selectPushRecipients([sub('1', 'tzach', 'mine')], {
          paidById: 'tzach',
          paidForIds: ['ben'],
          actorId: 'ben',
        }),
      ),
    ).toEqual(['1'])
  })

  it('tells everyone concerned when the actor is unknown', () => {
    expect(
      ids(
        selectPushRecipients([sub('1', 'dekel', 'mine')], {
          ...expense,
          actorId: null,
        }),
      ),
    ).toEqual(['1'])
  })
})
