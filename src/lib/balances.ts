import { getGroupExpenses } from '@/lib/api'
import { getExpenseShares } from '@/lib/shares'
import { Participant } from '@/lib/types'

export type Balances = Record<
  Participant['id'],
  { paid: number; paidFor: number; total: number }
>

export type Reimbursement = {
  from: Participant['id']
  to: Participant['id']
  amount: number
}

export function getBalances(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): Balances {
  const balances: Balances = {}

  for (const expense of expenses) {
    const paidBy = expense.paidBy.id

    if (!balances[paidBy]) balances[paidBy] = { paid: 0, paidFor: 0, total: 0 }
    balances[paidBy].paid += expense.amount

    const dividedAmounts = getExpenseShares({
      id: expense.id,
      amount: expense.amount,
      splitMode: expense.splitMode,
      paidFor: expense.paidFor.map(({ participant, shares }) => ({
        participantId: participant.id,
        shares,
      })),
    })

    dividedAmounts.forEach((dividedAmount, participantId) => {
      if (!balances[participantId])
        balances[participantId] = { paid: 0, paidFor: 0, total: 0 }

      balances[participantId].paidFor += dividedAmount
    })
  }

  // Every share is apportioned as a whole minor unit, so the rounding below is
  // a no-op and only kept as a guard. It is what used to break the books: the
  // accumulated float totals were rounded per participant, which does not
  // preserve a sum, and the residue ended up in the group's total balance.
  for (const participantId in balances) {
    // add +0 to avoid negative zeros
    balances[participantId].paidFor =
      Math.round(balances[participantId].paidFor) + 0
    balances[participantId].paid = Math.round(balances[participantId].paid) + 0

    balances[participantId].total =
      balances[participantId].paid - balances[participantId].paidFor
  }
  return balances
}

export function getPublicBalances(reimbursements: Reimbursement[]): Balances {
  const balances: Balances = {}
  reimbursements.forEach((reimbursement) => {
    if (!balances[reimbursement.from])
      balances[reimbursement.from] = { paid: 0, paidFor: 0, total: 0 }

    if (!balances[reimbursement.to])
      balances[reimbursement.to] = { paid: 0, paidFor: 0, total: 0 }

    balances[reimbursement.from].paidFor += reimbursement.amount
    balances[reimbursement.from].total -= reimbursement.amount

    balances[reimbursement.to].paid += reimbursement.amount
    balances[reimbursement.to].total += reimbursement.amount
  })
  return balances
}

/**
 * A comparator that is stable across reimbursements.
 * This ensures that a participant executing a suggested reimbursement
 * does not result in completely new repayment suggestions.
 */
function compareBalancesForReimbursements(b1: any, b2: any): number {
  // positive balances come before negative balances
  if (b1.total > 0 && 0 > b2.total) {
    return -1
  } else if (b2.total > 0 && 0 > b1.total) {
    return 1
  }
  // if signs match, sort based on userid
  return b1.participantId < b2.participantId ? -1 : 1
}

/** Groups larger than this fall back to the plain greedy pairing. */
const MAX_PARTICIPANTS_FOR_EXACT_SEARCH = 16

/**
 * Splits the non-zero balances into as many groups as possible whose totals
 * are each exactly zero. A group of k people settles in k - 1 transfers, so
 * more groups means fewer transfers overall: n people in g groups need
 * n - g transfers, which is the fewest possible.
 *
 * Balances are whole minor units, so "zero" is exact. The search is a
 * dynamic program over subsets and is only run for small groups.
 */
function splitIntoZeroSumGroups(
  balancesArray: { participantId: string; total: number }[],
): { participantId: string; total: number }[][] {
  const n = balancesArray.length
  if (n === 0) return []
  if (n > MAX_PARTICIPANTS_FOR_EXACT_SEARCH) return [balancesArray]

  const size = 1 << n
  const sums = new Array<number>(size).fill(0)
  const best = new Array<number>(size).fill(0)
  for (let mask = 1; mask < size; mask++) {
    const lowest = mask & -mask
    const index = 31 - Math.clz32(lowest)
    sums[mask] = sums[mask ^ lowest] + balancesArray[index].total
    let max = 0
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) max = Math.max(max, best[mask ^ (1 << i)])
    }
    best[mask] = max + (sums[mask] === 0 ? 1 : 0)
  }

  // Walk back from the full set. Whenever the remaining set sums to zero and
  // removing one person costs a group, that set closes a group.
  const order: number[] = []
  let mask = size - 1
  while (mask) {
    const closesGroup = sums[mask] === 0 ? 1 : 0
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue
      if (best[mask ^ (1 << i)] === best[mask] - closesGroup) {
        order.push(i)
        mask ^= 1 << i
        break
      }
    }
  }
  order.reverse()

  const groups: { participantId: string; total: number }[][] = []
  let current: { participantId: string; total: number }[] = []
  let running = 0
  for (const index of order) {
    current.push({ ...balancesArray[index] })
    running += balancesArray[index].total
    if (running === 0) {
      groups.push(current)
      current = []
    }
  }
  if (current.length) groups.push(current)
  return groups
}

/** Settles one group in at most (group size - 1) transfers. */
function settleGroup(
  group: { participantId: string; total: number }[],
): Reimbursement[] {
  const balancesArray = group.map((b) => ({ ...b }))
  balancesArray.sort(compareBalancesForReimbursements)
  const reimbursements: Reimbursement[] = []
  while (balancesArray.length > 1) {
    const first = balancesArray[0]
    const last = balancesArray[balancesArray.length - 1]
    const amount = first.total + last.total
    if (first.total > -last.total) {
      reimbursements.push({
        from: last.participantId,
        to: first.participantId,
        amount: -last.total,
      })
      first.total = amount
      balancesArray.pop()
    } else {
      reimbursements.push({
        from: last.participantId,
        to: first.participantId,
        amount: first.total,
      })
      last.total = amount
      balancesArray.shift()
    }
  }
  return reimbursements
}

/**
 * Suggests who should pay whom so that everyone ends at zero, using the
 * fewest transfers possible (for groups of up to 16 people with a non-zero
 * balance; larger groups still get at most one transfer fewer than people).
 */
export function getSuggestedReimbursements(
  balances: Balances,
): Reimbursement[] {
  const balancesArray = Object.entries(balances)
    .map(([participantId, { total }]) => ({ participantId, total }))
    .filter((b) => b.total !== 0)
    .sort((a, b) => (a.participantId < b.participantId ? -1 : 1))

  const reimbursements =
    splitIntoZeroSumGroups(balancesArray).flatMap(settleGroup)
  return reimbursements.filter(({ amount }) => Math.round(amount) + 0 !== 0)
}
