import { updateExpense } from './api'
import { prisma } from './prisma'
import { ExpenseFormValues } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    activity: { create: jest.fn() },
    expense: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    group: { findFirst: jest.fn(), findUnique: jest.fn() },
  },
}))

let mockIdCount = 0
jest.mock('./random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

describe('updateExpense', () => {
  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Rent',
    expenseDate: new Date(Date.UTC(2025, 0, 15)),
    recurrenceRule: 'NONE',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
  }

  const formValues = (
    overrides: Partial<ExpenseFormValues>,
  ): ExpenseFormValues =>
    ({
      expenseDate: existingExpense.expenseDate,
      title: 'Rent',
      category: 0,
      amount: 1000,
      paidBy: 'participant-1',
      paidFor: [{ participant: 'participant-1', shares: 1 }],
      splitMode: 'EVENLY',
      isReimbursement: false,
      documents: [],
      ...overrides,
    }) as ExpenseFormValues

  const snapshotRecord = {
    ...existingExpense,
    amount: 1000,
    categoryId: 0,
    paidById: 'participant-1',
    splitMode: 'EVENLY',
    isReimbursement: false,
    deletedAt: null,
  }

  async function update(values: ExpenseFormValues) {
    jest.mocked(prisma.group.findFirst).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findFirst)
      .mockResolvedValue(existingExpense as never)
    const tx = {
      expense: {
        findUnique: jest.fn().mockResolvedValue(snapshotRecord),
        update: jest.fn(),
      },
      activity: { create: jest.fn() },
    }
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(tx)) as never)
    await updateExpense('group-1', 'expense-1', values)
    return tx
  }

  beforeEach(() => jest.clearAllMocks())

  it('never repeats the expense on its own', async () => {
    const tx = await update(formValues({ title: 'New rent' }))
    const data = tx.expense.update.mock.calls[0][0].data

    expect(data).not.toHaveProperty('recurrenceRule')
    expect(data).not.toHaveProperty('recurringExpenseLink')
  })

  it('marks split rows and documents as removed instead of deleting them', async () => {
    const tx = await update(
      formValues({
        paidFor: [{ participant: 'participant-1', shares: 2 }],
      }),
    )
    const data = tx.expense.update.mock.calls[0][0].data

    expect(JSON.stringify(data)).not.toMatch(/"delete/)
    expect(data.paidFor.updateMany).toEqual({
      where: { participantId: { notIn: ['participant-1'] }, removedAt: null },
      data: { removedAt: expect.any(Date) },
    })
    expect(data.paidFor.upsert[0].update).toEqual({
      shares: 2,
      removedAt: null,
    })
    expect(data.documents.updateMany[0]).toEqual({
      where: { id: { notIn: [] }, removedAt: null },
      data: { removedAt: expect.any(Date) },
    })
  })

  it('logs the expense before and after the change', async () => {
    const tx = await update(formValues({ title: 'New rent' }))

    const { data } = tx.activity.create.mock.calls[0][0]
    expect(data.activityType).toBe('UPDATE_EXPENSE')
    expect(data.before).toMatchObject({ kind: 'expense', title: 'Rent' })
    expect(data.after).toMatchObject({ kind: 'expense' })
  })

  it('refuses to update an expense deleted in the meantime', async () => {
    jest.mocked(prisma.group.findFirst).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findFirst)
      .mockResolvedValue(existingExpense as never)
    const tx = {
      expense: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ ...snapshotRecord, deletedAt: new Date() }),
        update: jest.fn(),
      },
      activity: { create: jest.fn() },
    }
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(tx)) as never)

    await expect(
      updateExpense('group-1', 'expense-1', formValues({})),
    ).rejects.toThrow(/Invalid expense ID/)
    expect(tx.expense.update).not.toHaveBeenCalled()
  })
})
