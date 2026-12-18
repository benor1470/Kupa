import {
  getCumulativePaid,
  getSpendingByCategoryName,
  getTopExpenses,
  getTotalGroupSpending,
  getWhoPaidForWhom,
} from './totals'

type Expense = Parameters<typeof getTotalGroupSpending>[0][number]

function expense(
  id: string,
  amount: number,
  payer: string,
  forIds: string[],
  extra: Partial<Expense> = {},
): Expense {
  return {
    id,
    title: id,
    amount,
    category: null,
    categoryName: null,
    isReimbursement: false,
    splitMode: 'EVENLY',
    expenseDate: new Date('2026-12-10T00:00:00Z'),
    paidBy: { id: payer, name: payer },
    paidFor: forIds.map((participantId) => ({
      participant: { id: participantId, name: participantId },
      shares: 100,
    })),
    ...extra,
  } as unknown as Expense
}

describe('charts data', () => {
  const expenses = [
    expense('pizza', 3000, 'ben', ['ben', 'yuval', 'dekel']),
    expense('taxi', 1000, 'yuval', ['ben', 'yuval'], {
      expenseDate: new Date('2026-12-12T00:00:00Z'),
      categoryName: 'נסיעות',
    }),
    expense('flight', 20000, 'ben', ['ben', 'yuval'], {
      expenseDate: new Date('2026-12-08T00:00:00Z'),
      categoryName: 'נסיעות',
    }),
    expense('settle', 5000, 'yuval', ['ben'], { isReimbursement: true }),
  ]

  it('splits what each paid by whom it was for, without settling up', () => {
    const cells = getWhoPaidForWhom(expenses)
    const amount = (payer: string, forId: string) =>
      cells.find((c) => c.payerId === payer && c.forId === forId)?.amount ?? 0
    expect(amount('ben', 'yuval')).toBe(1000 + 10000)
    expect(amount('ben', 'ben')).toBe(1000 + 10000)
    expect(amount('ben', 'dekel')).toBe(1000)
    expect(amount('yuval', 'ben')).toBe(500)
    // Each cell lists its expenses, newest first, with that person's share.
    const benForYuval = cells.find(
      (c) => c.payerId === 'ben' && c.forId === 'yuval',
    )!
    expect(benForYuval.expenses.map((e) => [e.id, e.amount])).toEqual([
      ['pizza', 1000],
      ['flight', 10000],
    ])
    // The settling-up payment is not spending.
    expect(cells.reduce((sum, c) => sum + c.amount, 0)).toBe(24000)
  })

  it('keeps everyone’s running total, day by day', () => {
    const points = getCumulativePaid(
      [{ id: 'ben' }, { id: 'yuval' }, { id: 'dekel' }],
      expenses,
    )
    expect(points.map((p) => p.date)).toEqual([
      '2026-12-08',
      '2026-12-10',
      '2026-12-12',
    ])
    expect(points[0].totals).toEqual({ ben: 20000, yuval: 0, dekel: 0 })
    expect(points[2].totals).toEqual({ ben: 23000, yuval: 1000, dekel: 0 })
  })

  it('totals the group’s own categories, with no category under null', () => {
    expect(getSpendingByCategoryName(expenses)).toEqual([
      { name: 'נסיעות', amount: 21000, count: 2 },
      { name: null, amount: 3000, count: 1 },
    ])
  })

  it('lists the largest expenses first', () => {
    expect(getTopExpenses(expenses, 2).map((e) => e.id)).toEqual([
      'flight',
      'pizza',
    ])
  })
})
