/**
 * @jest-environment node
 */
// Runs against the Firestore emulator (see api.firestore.test.ts).
import { createGroup } from './api'
import { getDb, groupDoc } from './firestore'
import {
  getPushPublicKey,
  getPushSettings,
  notifyNewExpense,
  savePushSubscription,
  subscriptionId,
} from './push'

jest.mock('server-only', () => ({}))
jest.mock('./random', () => ({
  randomId: () => require('node:crypto').randomUUID().replace(/-/g, ''),
}))

const sendNotification = jest.fn()
jest.mock('web-push', () => ({
  __esModule: true,
  default: {
    generateVAPIDKeys: () => ({
      publicKey: 'public-key',
      privateKey: 'private',
    }),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}))

process.env.FIRESTORE_PROJECT_ID ||= 'demo-spliit'

const describeFirestore = process.env.FIRESTORE_EMULATOR_HOST
  ? describe
  : describe.skip

const subscription = (n: number) => ({
  endpoint: `https://push.example/${n}-${Math.random()}`,
  keys: { p256dh: 'p256dh', auth: 'auth' },
})

describeFirestore('Push notifications (emulator)', () => {
  afterAll(() => getDb().terminate())
  beforeEach(() => sendNotification.mockReset())

  async function setUp() {
    const group = await createGroup({
      name: 'Palermo',
      information: '',
      currency: '€',
      currencyCode: 'EUR',
      participants: [{ name: 'Ben' }, { name: 'Dekel' }, { name: 'Yuval' }],
    })
    const id = (name: string) =>
      group.participants.find((p) => p.name === name)!.id
    return { group, ben: id('Ben'), dekel: id('Dekel'), yuval: id('Yuval') }
  }

  it('keeps one public key', async () => {
    const first = await getPushPublicKey()
    expect(first).toBeTruthy()
    expect(await getPushPublicKey()).toBe(first)
  })

  it('saves and changes a device, marking it off rather than removing it', async () => {
    const { group, ben } = await setUp()
    const sub = subscription(1)
    await savePushSubscription(group.id, {
      participantId: ben,
      mode: 'mine',
      subscription: sub,
    })
    expect(await getPushSettings(group.id, sub.endpoint)).toEqual({
      participantId: ben,
      mode: 'mine',
    })
    await savePushSubscription(group.id, {
      participantId: ben,
      mode: 'off',
      subscription: sub,
    })
    expect(await getPushSettings(group.id, sub.endpoint)).toEqual({
      participantId: ben,
      mode: 'off',
    })
    const doc = await groupDoc(group.id)
      .collection('pushSubscriptions')
      .doc(subscriptionId(sub.endpoint))
      .get()
    expect(doc.exists).toBe(true)
  })

  it('refuses a participant who is not in the group', async () => {
    const { group } = await setUp()
    await expect(
      savePushSubscription(group.id, {
        participantId: 'nobody',
        mode: 'all',
        subscription: subscription(2),
      }),
    ).rejects.toThrow()
  })

  it('notifies the right devices and stops sending to gone ones', async () => {
    const { group, ben, dekel, yuval } = await setUp()
    const benSub = subscription(3)
    const yuvalSub = subscription(4)
    const dekelSub = subscription(5)
    await savePushSubscription(group.id, {
      participantId: ben,
      mode: 'mine',
      subscription: benSub,
    })
    await savePushSubscription(group.id, {
      participantId: yuval,
      mode: 'mine',
      subscription: yuvalSub,
    })
    await savePushSubscription(group.id, {
      participantId: dekel,
      mode: 'all',
      subscription: dekelSub,
    })

    sendNotification.mockImplementation(
      async (target: { endpoint: string }) => {
        if (target.endpoint === benSub.endpoint)
          throw Object.assign(new Error('gone'), { statusCode: 410 })
      },
    )

    await notifyNewExpense(group.id, {
      id: 'e1',
      title: 'Pizza',
      amount: 2300,
      isReimbursement: false,
      paidById: dekel,
      paidForIds: [dekel, ben],
      actorId: dekel,
    })

    // Ben shares in it; Yuval doesn't; Dekel added it.
    expect(sendNotification).toHaveBeenCalledTimes(1)
    const [target, payload] = sendNotification.mock.calls[0]
    expect(target.endpoint).toBe(benSub.endpoint)
    expect(JSON.parse(payload)).toMatchObject({
      title: 'Palermo',
      body: 'Dekel: Pizza · €23.00',
      url: `/groups/${group.id}/expenses`,
    })
    // Ben's push service said the device is gone: it is marked, not removed.
    expect(await getPushSettings(group.id, benSub.endpoint)).toBeNull()
  })

  it('never fails the expense when sending breaks', async () => {
    const { group, ben, dekel } = await setUp()
    await savePushSubscription(group.id, {
      participantId: ben,
      mode: 'all',
      subscription: subscription(6),
    })
    sendNotification.mockRejectedValue(new Error('network'))
    await expect(
      notifyNewExpense(group.id, {
        id: 'e2',
        title: 'Keys',
        amount: 1700,
        isReimbursement: false,
        paidById: dekel,
        paidForIds: [dekel],
        actorId: dekel,
      }),
    ).resolves.toBeUndefined()
  })
})
