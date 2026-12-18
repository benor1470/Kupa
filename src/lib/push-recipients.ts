/**
 * Who hears about a new expense. Each device that turned notifications on
 * for a group picks one of three modes for itself.
 */
export const PUSH_MODES = ['mine', 'all', 'off'] as const
export type PushMode = (typeof PUSH_MODES)[number]

export type PushSubscriptionRecord = {
  id: string
  participantId: string
  mode: PushMode
  endpoint: string
  keys: { p256dh: string; auth: string }
  disabledAt: Date | null
}

export type NewExpenseFacts = {
  paidById: string
  paidForIds: string[]
  /** Who added it, when known. They don't need to hear about their own. */
  actorId: string | null
}

/** Whether an expense concerns a participant: they paid, or share in it. */
export function concernsParticipant(
  expense: Pick<NewExpenseFacts, 'paidById' | 'paidForIds'>,
  participantId: string,
) {
  return (
    expense.paidById === participantId ||
    expense.paidForIds.includes(participantId)
  )
}

/** The subscriptions to notify about a new expense. */
export function selectPushRecipients(
  subscriptions: PushSubscriptionRecord[],
  expense: NewExpenseFacts,
): PushSubscriptionRecord[] {
  return subscriptions.filter((sub) => {
    if (sub.disabledAt !== null || sub.mode === 'off') return false
    if (expense.actorId !== null && sub.participantId === expense.actorId)
      return false
    if (sub.mode === 'all') return true
    return concernsParticipant(expense, sub.participantId)
  })
}
