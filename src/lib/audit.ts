// Snapshots kept in the activity log, so that every change to an expense or a
// group can be seen in full: the record as it was before the change, and as it
// was after it. Nothing is ever deleted (see src/lib/firestore.ts), and
// these snapshots are what lets anyone see exactly what changed, and when.

export type ExpenseSnapshot = {
  kind: 'expense'
  id: string
  title: string
  expenseDate: string // YYYY-MM-DD
  /** Present only when a time of day was given. */
  expenseTime?: string
  categoryId: number
  /** Present only when the group's own category was given. */
  categoryName?: string
  amount: number // minor units, in the group currency
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: string | null
  paidById: string
  paidFor: { participantId: string; shares: number }[]
  splitMode: string
  isReimbursement: boolean
  notes: string | null
  documents: { id: string; url: string }[]
  deletedAt: string | null
  /** Present only while the expense waits for someone to check it. */
  needsReview?: true
}

export type GroupSnapshot = {
  kind: 'group'
  name: string
  information: string | null
  currency: string
  currencyCode: string | null
  participants: { id: string; name: string }[]
  deleteAt: string | null
}

export type AuditSnapshot = ExpenseSnapshot | GroupSnapshot

type ExpenseRecord = {
  id: string
  title: string
  expenseDate: Date
  expenseTime?: string | null
  categoryId: number
  categoryName?: string | null
  amount: number
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: { toString(): string } | null
  paidById: string
  paidFor: { participantId: string; shares: number }[]
  splitMode: string
  isReimbursement: boolean
  notes: string | null
  documents: { id: string; url: string }[]
  deletedAt: Date | null
  needsReview?: boolean
}

type GroupRecord = {
  name: string
  information: string | null
  currency: string
  currencyCode: string | null
  participants: { id: string; name: string }[]
  deleteAt: Date | null
}

export function toExpenseSnapshot(expense: ExpenseRecord): ExpenseSnapshot {
  return {
    kind: 'expense',
    id: expense.id,
    title: expense.title,
    expenseDate: expense.expenseDate.toISOString().slice(0, 10),
    ...(expense.expenseTime ? { expenseTime: expense.expenseTime } : {}),
    categoryId: expense.categoryId,
    ...(expense.categoryName ? { categoryName: expense.categoryName } : {}),
    amount: expense.amount,
    originalAmount: expense.originalAmount,
    originalCurrency: expense.originalCurrency,
    conversionRate: expense.conversionRate?.toString() ?? null,
    paidById: expense.paidById,
    paidFor: expense.paidFor
      .map(({ participantId, shares }) => ({ participantId, shares }))
      .sort((a, b) => a.participantId.localeCompare(b.participantId)),
    splitMode: expense.splitMode,
    isReimbursement: expense.isReimbursement,
    notes: expense.notes,
    documents: expense.documents
      .map(({ id, url }) => ({ id, url }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    deletedAt: expense.deletedAt?.toISOString() ?? null,
    // Left out when false, so snapshots from before the flag existed compare
    // equal to new ones.
    ...(expense.needsReview ? { needsReview: true as const } : {}),
  }
}

export function toGroupSnapshot(group: GroupRecord): GroupSnapshot {
  return {
    kind: 'group',
    name: group.name,
    information: group.information,
    currency: group.currency,
    currencyCode: group.currencyCode,
    participants: group.participants
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    deleteAt: group.deleteAt?.toISOString() ?? null,
  }
}

export type AuditChange = {
  field: string
  before: unknown
  after: unknown
}

/**
 * Lists the fields that differ between two snapshots of the same record, in a
 * stable order. A field missing on one side (e.g. the "before" of a creation)
 * counts as null. The kind and id are not compared.
 */
export function diffSnapshots(
  before: AuditSnapshot | null | undefined,
  after: AuditSnapshot | null | undefined,
): AuditChange[] {
  const b = (before ?? {}) as Record<string, unknown>
  const a = (after ?? {}) as Record<string, unknown>
  const fields = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]))
  return fields
    .filter((field) => field !== 'kind' && field !== 'id')
    .filter(
      (field) =>
        JSON.stringify(b[field] ?? null) !== JSON.stringify(a[field] ?? null),
    )
    .map((field) => ({
      field,
      before: b[field] ?? null,
      after: a[field] ?? null,
    }))
}

export function isExpenseSnapshot(value: unknown): value is ExpenseSnapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'expense'
  )
}

export function isGroupSnapshot(value: unknown): value is GroupSnapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'group'
  )
}
