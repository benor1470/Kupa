import {
  diffSnapshots,
  ExpenseSnapshot,
  toExpenseSnapshot,
  toGroupSnapshot,
} from './audit'

const expenseRecord = {
  id: 'expense-1',
  title: 'Dinner',
  expenseDate: new Date(Date.UTC(2026, 11, 18)),
  categoryId: 3,
  amount: 12000,
  originalAmount: 3000,
  originalCurrency: 'EUR',
  conversionRate: { toString: () => '4.0' },
  paidById: 'p-2',
  paidFor: [
    { participantId: 'p-2', shares: 1 },
    { participantId: 'p-1', shares: 2 },
  ],
  splitMode: 'BY_SHARES',
  isReimbursement: false,
  recurrenceRule: 'NONE',
  notes: null,
  documents: [],
  deletedAt: null,
}

describe('toExpenseSnapshot', () => {
  it('keeps every field that makes up the expense, split and currency included', () => {
    expect(toExpenseSnapshot(expenseRecord)).toEqual({
      kind: 'expense',
      id: 'expense-1',
      title: 'Dinner',
      expenseDate: '2026-12-18',
      categoryId: 3,
      amount: 12000,
      originalAmount: 3000,
      originalCurrency: 'EUR',
      conversionRate: '4.0',
      paidById: 'p-2',
      paidFor: [
        { participantId: 'p-1', shares: 2 },
        { participantId: 'p-2', shares: 1 },
      ],
      splitMode: 'BY_SHARES',
      isReimbursement: false,
      recurrenceRule: 'NONE',
      notes: null,
      documents: [],
      deletedAt: null,
    })
  })

  it('records when the expense was deleted', () => {
    const deletedAt = new Date('2026-12-19T10:00:00Z')
    expect(toExpenseSnapshot({ ...expenseRecord, deletedAt }).deletedAt).toBe(
      '2026-12-19T10:00:00.000Z',
    )
  })
})

describe('diffSnapshots', () => {
  const before = toExpenseSnapshot(expenseRecord)

  it('lists only the fields that changed, with both values', () => {
    const after: ExpenseSnapshot = { ...before, amount: 8000, title: 'Lunch' }
    expect(diffSnapshots(before, after)).toEqual([
      { field: 'title', before: 'Dinner', after: 'Lunch' },
      { field: 'amount', before: 12000, after: 8000 },
    ])
  })

  it('sees a change in the split', () => {
    const after: ExpenseSnapshot = {
      ...before,
      paidFor: [{ participantId: 'p-1', shares: 1 }],
    }
    expect(diffSnapshots(before, after)).toEqual([
      {
        field: 'paidFor',
        before: before.paidFor,
        after: [{ participantId: 'p-1', shares: 1 }],
      },
    ])
  })

  it('is empty when nothing changed', () => {
    expect(diffSnapshots(before, { ...before })).toEqual([])
  })

  it('lists the values an expense was created with', () => {
    const changes = diffSnapshots(null, before)
    expect(changes.map((change) => change.field)).toContain('amount')
    expect(changes.map((change) => change.field)).not.toContain('kind')
    expect(changes.map((change) => change.field)).not.toContain('id')
    expect(changes.every((change) => change.before === null)).toBe(true)
  })

  it('compares groups, participants included', () => {
    const group = toGroupSnapshot({
      name: 'Palermo',
      information: null,
      currency: '€',
      currencyCode: 'EUR',
      participants: [{ id: 'p-1', name: 'Ben' }],
      deleteAt: null,
    })
    const renamed = {
      ...group,
      participants: [
        { id: 'p-1', name: 'Ben' },
        { id: 'p-2', name: 'Yuval' },
      ],
    }
    expect(diffSnapshots(group, renamed).map((c) => c.field)).toEqual([
      'participants',
    ])
  })
})
