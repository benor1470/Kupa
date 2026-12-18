import 'server-only'
import { createHash } from 'node:crypto'
import { effectiveBaseUrl } from '@/lib/env'
import {
  getDb,
  groupDoc,
  isValidId,
  participantsCollection,
  toDate,
} from '@/lib/firestore'
import {
  NewExpenseFacts,
  PUSH_MODES,
  PushMode,
  PushSubscriptionRecord,
  selectPushRecipients,
} from '@/lib/push-recipients'
import webpush from 'web-push'

// Web Push notifications for new expenses, sent from this server to the
// browsers' own push services. Free, and nothing to set up: the server makes
// its signing keys (VAPID) the first time they are needed and keeps them in a
// server-only document. Nothing here is ever deleted: a device that turns
// notifications off, or that its push service no longer knows, is marked so.

const vapidDoc = () => getDb().collection('config').doc('webpush')
const subscriptionsCollection = (groupId: string) =>
  groupDoc(groupId).collection('pushSubscriptions')

type VapidKeys = { publicKey: string; privateKey: string }

const globalForPush = globalThis as unknown as { vapidKeys?: VapidKeys }

async function getVapidKeys(): Promise<VapidKeys> {
  if (globalForPush.vapidKeys) return globalForPush.vapidKeys
  const keys = await getDb().runTransaction(async (tx) => {
    const snapshot = await tx.get(vapidDoc())
    const data = snapshot.data()
    if (data?.publicKey && data?.privateKey)
      return { publicKey: data.publicKey, privateKey: data.privateKey }
    const fresh = webpush.generateVAPIDKeys()
    tx.create(vapidDoc(), { ...fresh, createdAt: new Date() })
    return fresh
  })
  globalForPush.vapidKeys = keys
  return keys
}

/** The key browsers need to subscribe. Public by design. */
export async function getPushPublicKey() {
  return (await getVapidKeys()).publicKey
}

/** A subscription's document id: the hash of its endpoint. */
export function subscriptionId(endpoint: string) {
  return createHash('sha256').update(endpoint).digest('hex').slice(0, 40)
}

function readSubscription(
  id: string,
  data: FirebaseFirestore.DocumentData | undefined,
): PushSubscriptionRecord | null {
  if (!data) return null
  const mode = PUSH_MODES.includes(data.mode) ? (data.mode as PushMode) : 'off'
  return {
    id,
    participantId: String(data.participantId ?? ''),
    mode,
    endpoint: String(data.endpoint ?? ''),
    keys: {
      p256dh: String(data.keys?.p256dh ?? ''),
      auth: String(data.keys?.auth ?? ''),
    },
    disabledAt: toDate(data.disabledAt),
  }
}

export type PushSettings = { participantId: string; mode: PushMode }

/** How this device is set up for a group, or null if it never was. */
export async function getPushSettings(
  groupId: string,
  endpoint: string,
): Promise<PushSettings | null> {
  const id = subscriptionId(endpoint)
  const snapshot = await subscriptionsCollection(groupId).doc(id).get()
  const sub = readSubscription(id, snapshot.data())
  if (!sub || sub.disabledAt !== null) return null
  return { participantId: sub.participantId, mode: sub.mode }
}

/** Turns notifications on or off for one device in one group. */
export async function savePushSubscription(
  groupId: string,
  input: {
    participantId: string
    mode: PushMode
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } }
  },
) {
  if (!isValidId(input.participantId)) throw new Error('Invalid participant ID')
  const endpoint = input.subscription.endpoint
  if (!/^https:\/\//.test(endpoint)) throw new Error('Invalid push endpoint')
  const ref = subscriptionsCollection(groupId).doc(subscriptionId(endpoint))
  const now = new Date()
  await getDb().runTransaction(async (tx) => {
    const participant = await tx.get(
      participantsCollection(groupId).doc(input.participantId),
    )
    if (!participant.exists) throw new Error('Invalid participant ID')
    const existing = await tx.get(ref)
    const fields = {
      participantId: input.participantId,
      mode: input.mode,
      endpoint,
      keys: {
        p256dh: input.subscription.keys.p256dh,
        auth: input.subscription.keys.auth,
      },
      disabledAt: null,
      updatedAt: now,
    }
    if (existing.exists) tx.update(ref, fields)
    else tx.create(ref, { ...fields, createdAt: now })
  })
}

function formatAmount(amount: number, currencyCode: string, symbol: string) {
  const value = amount / 100
  if (currencyCode) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currencyCode,
      }).format(value)
    } catch {
      // Fall through to the group's own symbol.
    }
  }
  return `${symbol}${value.toFixed(2)}`
}

/**
 * Tells the devices that asked for it about a new expense. Never throws: a
 * notification that can't go out must not fail the expense.
 */
export async function notifyNewExpense(
  groupId: string,
  expense: NewExpenseFacts & {
    id: string
    title: string
    amount: number
    isReimbursement: boolean
  },
) {
  try {
    const [groupSnapshot, subsSnapshot] = await Promise.all([
      groupDoc(groupId).get(),
      subscriptionsCollection(groupId).get(),
    ])
    const subs = subsSnapshot.docs
      .map((doc) => readSubscription(doc.id, doc.data()))
      .filter((sub): sub is PushSubscriptionRecord => sub !== null)
    const recipients = selectPushRecipients(subs, expense)
    if (recipients.length === 0) return

    const group = groupSnapshot.data() ?? {}
    const participants = await participantsCollection(groupId).get()
    const names = new Map(
      participants.docs.map((doc) => [doc.id, String(doc.data().name ?? '')]),
    )
    const who = names.get(expense.actorId ?? expense.paidById) ?? ''
    const amount = formatAmount(
      expense.amount,
      String(group.currencyCode ?? ''),
      String(group.currency ?? ''),
    )
    const payload = JSON.stringify({
      title: String(group.name ?? 'Kupa'),
      body: `${who ? `${who}: ` : ''}${expense.title} · ${amount}`,
      url: `/groups/${groupId}/expenses`,
      tag: `expense-${expense.id}`,
    })

    const keys = await getVapidKeys()
    const options = {
      vapidDetails: {
        subject: effectiveBaseUrl.startsWith('https://')
          ? effectiveBaseUrl
          : 'https://split.helm2yaml.com',
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
      },
      TTL: 60 * 60 * 24,
      timeout: 5000,
    }
    await Promise.allSettled(
      recipients.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            payload,
            options,
          )
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode
          // The push service no longer knows this device: stop sending to it.
          if (status === 404 || status === 410)
            await subscriptionsCollection(groupId)
              .doc(sub.id)
              .update({ disabledAt: new Date(), updatedAt: new Date() })
          else console.warn('Push notification failed', status)
        }
      }),
    )
  } catch (error) {
    console.warn('Could not send push notifications', error)
  }
}
