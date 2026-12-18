import { getGroupExpenses } from '@/lib/api'
import { getExpenseShares, getParticipantShare, ShareInput } from '@/lib/shares'

/**
 * Filters expenses to those whose `expenseDate` falls within an inclusive
 * `[from, to]` range. Bounds are `YYYY-MM-DD` strings; either may be omitted.
 * Expense dates are stored as date-only values (UTC midnight), so the
 * comparison is done on the date portion to stay timezone-safe.
 */
export function filterExpensesByDateRange<T extends { expenseDate: Date }>(
  expenses: T[],
  from?: string,
  to?: string,
): T[] {
  if (!from && !to) return expenses
  return expenses.filter((expense) => {
    const date = expense.expenseDate.toISOString().slice(0, 10)
    if (from && date < from) return false
    if (to && date > to) return false
    return true
  })
}

export function getTotalGroupSpending(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): number {
  return expenses.reduce(
    (total, expense) =>
      expense.isReimbursement ? total : total + expense.amount,
    0,
  )
}

export function getTotalActiveUserPaidFor(
  activeUserId: string | null,
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): number {
  return expenses.reduce(
    (total, expense) =>
      expense.paidBy.id === activeUserId && !expense.isReimbursement
        ? total + expense.amount
        : total,
    0,
  )
}

type Expense = NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>[number]

type SplittableExpense = Pick<
  Expense,
  'amount' | 'paidFor' | 'splitMode' | 'isReimbursement'
> & { id?: string | null }

/**
 * Maps an expense into the shape {@link getExpenseShares} takes. The id decides
 * who is offered the leftover minor unit of an uneven split; passing it keeps
 * the stats and the expense form in step with the balances tab.
 */
function toShareInput(expense: SplittableExpense): ShareInput {
  return {
    id: expense.id,
    amount: expense.amount,
    splitMode: expense.splitMode,
    paidFor: expense.paidFor.map(({ participant, shares }) => ({
      participantId: participant.id,
      shares: Number(shares),
    })),
  }
}

/**
 * A participant's share of a single expense, in whole minor units.
 *
 * Delegates to the shared apportionment so that the number shown on the stats
 * pages, in the CSV export and next to a participant in the expense form is the
 * same one the balances tab charges them. Reimbursements count as zero here:
 * unlike balances, the spending stats deliberately ignore settling up.
 */
export function calculateShare(
  participantId: string | null,
  expense: SplittableExpense,
): number {
  if (expense.isReimbursement) return 0

  return getParticipantShare(participantId, toShareInput(expense))
}

export function getTotalActiveUserShare(
  activeUserId: string | null,
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): number {
  // Every share is a whole number of minor units, so the sum needs no rounding
  // — rounding it here is what used to make the totals disagree with balances.
  return expenses.reduce(
    (sum, expense) => sum + calculateShare(activeUserId, expense),
    0,
  )
}

export type CategorySpending = {
  categoryId: number
  grouping: string
  name: string
  total: number
}

/**
 * Aggregates total spending by category (issue #82). Reimbursements are
 * excluded, mirroring the other spending totals. Categories with a net total
 * of zero are dropped and the result is sorted from highest to lowest spend.
 */
export function getSpendingByCategory(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): CategorySpending[] {
  const byCategory = new Map<number, CategorySpending>()

  for (const expense of expenses) {
    if (expense.isReimbursement) continue

    const category = expense.category
    const categoryId = category?.id ?? 0
    const existing = byCategory.get(categoryId)
    if (existing) {
      existing.total += expense.amount
    } else {
      byCategory.set(categoryId, {
        categoryId,
        grouping: category?.grouping ?? 'Uncategorized',
        name: category?.name ?? 'General',
        total: expense.amount,
      })
    }
  }

  return [...byCategory.values()]
    .filter((category) => category.total !== 0)
    .sort((a, b) => b.total - a.total)
}

/**
 * Returns the individual expenses that make up a single category's spending,
 * so the stats page can drill down from the "by category" card into the
 * matching expenses. Uses the same category-matching (`category?.id ?? 0`) and
 * reimbursement exclusion as {@link getSpendingByCategory} so the list is
 * consistent with the aggregated total, and sorts newest first.
 */
export function getExpensesByCategory<
  T extends {
    category: { id: number } | null
    isReimbursement: boolean
    expenseDate: Date
  },
>(expenses: T[], categoryId: number): T[] {
  return expenses
    .filter(
      (expense) =>
        !expense.isReimbursement && (expense.category?.id ?? 0) === categoryId,
    )
    .sort((a, b) => b.expenseDate.getTime() - a.expenseDate.getTime())
}

/**
 * Returns the individual expenses that fall within a single `YYYY-MM` month, so
 * the stats page can drill down from the "over time" card into the matching
 * expenses. Uses the same month key and reimbursement exclusion as
 * {@link getSpendingOverTime} so the list is consistent with the bar's total,
 * and sorts newest first.
 */
export function getExpensesByMonth<
  T extends { isReimbursement: boolean; expenseDate: Date },
>(expenses: T[], month: string): T[] {
  return expenses
    .filter(
      (expense) =>
        !expense.isReimbursement &&
        expense.expenseDate.toISOString().slice(0, 7) === month,
    )
    .sort((a, b) => b.expenseDate.getTime() - a.expenseDate.getTime())
}

export type ParticipantSpending = {
  participantId: string
  name: string
  paid: number
  paidCount: number
  share: number
}

/**
 * Computes, for every participant, how much they paid, how many expenses they
 * paid for, and what their share of the group's expenses is (issue #496) in a
 * single pass over the expenses. Sorted by amount paid, descending.
 */
export function getSpendingByParticipant(
  participants: { id: string; name: string }[],
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): ParticipantSpending[] {
  const totals = new Map<
    string,
    { paid: number; paidCount: number; share: number }
  >()
  for (const participant of participants) {
    totals.set(participant.id, { paid: 0, paidCount: 0, share: 0 })
  }

  for (const expense of expenses) {
    if (expense.isReimbursement) continue

    const payer = totals.get(expense.paidBy.id)
    if (payer) {
      payer.paid += expense.amount
      payer.paidCount += 1
    }

    // Split the expense once and hand out the shares, rather than re-deriving
    // the whole split for every participant.
    for (const [participantId, share] of getExpenseShares(
      toShareInput(expense),
    )) {
      const entry = totals.get(participantId)
      if (entry) entry.share += share
    }
  }

  return participants
    .map((participant) => {
      const entry = totals.get(participant.id)!
      return {
        participantId: participant.id,
        name: participant.name,
        paid: entry.paid,
        paidCount: entry.paidCount,
        share: entry.share,
      }
    })
    .sort((a, b) => b.paid - a.paid)
}

export type MonthlySpending = {
  month: string
  total: number
}

/**
 * Aggregates non-reimbursement spending into monthly buckets (`YYYY-MM`),
 * filling any gaps between the first and last month so the trend reads
 * continuously. Sorted chronologically.
 */
export function getSpendingOverTime(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): MonthlySpending[] {
  const totals = new Map<string, number>()
  for (const expense of expenses) {
    if (expense.isReimbursement) continue
    const month = expense.expenseDate.toISOString().slice(0, 7)
    totals.set(month, (totals.get(month) ?? 0) + expense.amount)
  }

  if (totals.size === 0) return []

  const months = [...totals.keys()].sort()
  const [firstYear, firstMonth] = months[0].split('-').map(Number)
  const [lastYear, lastMonth] = months[months.length - 1].split('-').map(Number)

  const result: MonthlySpending[] = []
  let year = firstYear
  let month = firstMonth
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    result.push({ month: key, total: totals.get(key) ?? 0 })
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }

  return result
}

export type SpendingSummary = {
  expenseCount: number
  totalSpending: number
  averageExpense: number
  largestExpense: { title: string; amount: number } | null
  firstDate: string | null
  lastDate: string | null
}

/**
 * Computes high-level summary metrics over the non-reimbursement expenses: how
 * many there are, the average and largest expense, and the active date span.
 */
export function getSpendingSummary(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): SpendingSummary {
  const relevant = expenses.filter((expense) => !expense.isReimbursement)
  const expenseCount = relevant.length
  const totalSpending = relevant.reduce(
    (total, expense) => total + expense.amount,
    0,
  )

  let largestExpense: SpendingSummary['largestExpense'] = null
  for (const expense of relevant) {
    if (!largestExpense || expense.amount > largestExpense.amount) {
      largestExpense = { title: expense.title, amount: expense.amount }
    }
  }

  const dates = relevant
    .map((expense) => expense.expenseDate.toISOString().slice(0, 10))
    .sort()

  return {
    expenseCount,
    totalSpending,
    averageExpense: expenseCount ? Math.round(totalSpending / expenseCount) : 0,
    largestExpense,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
  }
}

export type PaidForCell = {
  payerId: string
  forId: string
  amount: number
  /** The expenses behind the cell, each with the second person's share. */
  expenses: { id: string; title: string; amount: number; expenseDate: Date }[]
}

/**
 * Who paid for whom: for every pair, how much of what the first paid was the
 * second's share. Settling-up payments are left out, as in the other stats.
 * Only pairs with an amount are listed.
 */
export function getWhoPaidForWhom(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): PaidForCell[] {
  const cells = new Map<string, PaidForCell>()
  for (const expense of expenses) {
    if (expense.isReimbursement) continue
    for (const [forId, share] of getExpenseShares(toShareInput(expense))) {
      if (!share) continue
      const key = `${expense.paidBy.id}>${forId}`
      const cell = cells.get(key) ?? {
        payerId: expense.paidBy.id,
        forId,
        amount: 0,
        expenses: [],
      }
      cell.amount += share
      cell.expenses.push({
        id: expense.id,
        title: expense.title,
        amount: share,
        expenseDate: expense.expenseDate,
      })
      cells.set(key, cell)
    }
  }
  for (const cell of cells.values())
    cell.expenses.sort(
      (a, b) => b.expenseDate.getTime() - a.expenseDate.getTime(),
    )
  return [...cells.values()]
}

export type CumulativePoint = { date: string; totals: Record<string, number> }

/**
 * How much each participant had paid so far, day by day: one point for every
 * day with an expense, each holding everyone's running total.
 */
export function getCumulativePaid(
  participants: { id: string }[],
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): CumulativePoint[] {
  const byDay = new Map<string, Map<string, number>>()
  for (const expense of expenses) {
    if (expense.isReimbursement) continue
    const day = expense.expenseDate.toISOString().slice(0, 10)
    const payers = byDay.get(day) ?? new Map<string, number>()
    payers.set(
      expense.paidBy.id,
      (payers.get(expense.paidBy.id) ?? 0) + expense.amount,
    )
    byDay.set(day, payers)
  }
  const running: Record<string, number> = Object.fromEntries(
    participants.map((p) => [p.id, 0]),
  )
  return [...byDay.keys()].sort().map((date) => {
    for (const [payerId, amount] of byDay.get(date)!)
      running[payerId] = (running[payerId] ?? 0) + amount
    return { date, totals: { ...running } }
  })
}

export type NamedCategorySpending = {
  name: string | null
  amount: number
  count: number
}

/**
 * Spending by the group's own category names. Expenses with no category are
 * gathered under null. Sorted by amount, largest first.
 */
export function getSpendingByCategoryName(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
): NamedCategorySpending[] {
  const totals = new Map<string | null, NamedCategorySpending>()
  for (const expense of expenses) {
    if (expense.isReimbursement) continue
    const name = expense.categoryName?.trim() || null
    const entry = totals.get(name) ?? { name, amount: 0, count: 0 }
    entry.amount += expense.amount
    entry.count += 1
    totals.set(name, entry)
  }
  return [...totals.values()].sort((a, b) => b.amount - a.amount)
}

export type TopExpense = {
  id: string
  title: string
  amount: number
  paidById: string
  date: string
}

/** The largest expenses, biggest first. */
export function getTopExpenses(
  expenses: NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>,
  count = 5,
): TopExpense[] {
  return expenses
    .filter((expense) => !expense.isReimbursement)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, count)
    .map((expense) => ({
      id: expense.id,
      title: expense.title,
      amount: expense.amount,
      paidById: expense.paidBy.id,
      date: expense.expenseDate.toISOString().slice(0, 10),
    }))
}
