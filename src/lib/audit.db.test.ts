/**
 * @jest-environment node
 */
// Runs against a real, migrated PostgreSQL database, so it is skipped unless
// DB_TESTS=1 is set (with POSTGRES_PRISMA_URL pointing at that database). The
// Prisma client loads its query compiler with a dynamic import, hence:
//   DB_TESTS=1 NODE_OPTIONS=--experimental-vm-modules npx jest src/lib/audit.db
import {
  createExpense,
  createGroup,
  deleteExpense,
  getGroup,
  getGroupExpenses,
  restoreExpense,
  updateExpense,
  updateGroup,
} from './api'
import { getBalances } from './balances'
import { prisma } from './prisma'
import { ExpenseFormValues } from './schemas'

// nanoid is ESM-only, which Jest can only load natively on Node 24.9+.
jest.mock('./random', () => ({
  randomId: () => require('node:crypto').randomUUID(),
}))

const describeDb = process.env.DB_TESTS === '1' ? describe : describe.skip

describeDb('append-only audit (database)', () => {
  afterAll(() => prisma.$disconnect())

  async function setUp() {
    const group = await createGroup({
      name: 'Palermo',
      information: '',
      currency: '€',
      currencyCode: 'EUR',
      participants: [{ name: 'Ben' }, { name: 'Yuval' }, { name: 'Asaf' }],
    })
    const [ben, yuval, asaf] = ['Ben', 'Yuval', 'Asaf'].map(
      (name) => group.participants.find((p) => p.name === name)!.id,
    )
    const values = (
      overrides: Partial<ExpenseFormValues> = {},
    ): ExpenseFormValues =>
      ({
        expenseDate: new Date(Date.UTC(2026, 11, 18)),
        title: 'Dinner',
        category: 0,
        amount: 9000,
        originalAmount: undefined,
        originalCurrency: undefined,
        conversionRate: undefined,
        paidBy: ben,
        paidFor: [
          { participant: ben, shares: 1 },
          { participant: yuval, shares: 1 },
          { participant: asaf, shares: 1 },
        ],
        splitMode: 'EVENLY',
        saveDefaultSplittingOptions: false,
        isReimbursement: false,
        documents: [],
        notes: undefined,
        ...overrides,
      }) as ExpenseFormValues
    return { group, ben, yuval, asaf, values }
  }

  const activities = (groupId: string) =>
    prisma.activity.findMany({ where: { groupId }, orderBy: { time: 'asc' } })

  it('keeps every row and logs each change with its before and after', async () => {
    const { group, ben, yuval, asaf, values } = await setUp()
    const expense = await createExpense(values(), group.id, ben)

    await updateExpense(
      group.id,
      expense.id,
      values({
        amount: 6000,
        paidFor: [
          { participant: ben, shares: 1 },
          { participant: yuval, shares: 1 },
        ],
      }),
      yuval,
    )

    // Asaf's split row is kept, marked as removed, and balances ignore it.
    const rows = await prisma.expensePaidFor.findMany({
      where: { expenseId: expense.id },
    })
    expect(rows).toHaveLength(3)
    expect(rows.find((r) => r.participantId === asaf)?.removedAt).not.toBeNull()
    expect(getBalances(await getGroupExpenses(group.id))[asaf]).toBeUndefined()
    expect(getBalances(await getGroupExpenses(group.id))[yuval].total).toBe(
      -3000,
    )

    const update = (await activities(group.id)).find(
      (a) => a.activityType === 'UPDATE_EXPENSE',
    )
    expect(update?.before).toMatchObject({ amount: 9000 })
    expect(update?.after).toMatchObject({ amount: 6000 })
    expect((update?.before as { paidFor: unknown[] }).paidFor).toHaveLength(3)
    expect((update?.after as { paidFor: unknown[] }).paidFor).toHaveLength(2)

    // Deleting only marks the expense: it leaves the lists and balances.
    await deleteExpense(group.id, expense.id, yuval)
    expect(await getGroupExpenses(group.id)).toHaveLength(0)
    const deleted = await prisma.expense.findUnique({
      where: { id: expense.id },
    })
    expect(deleted?.deletedAt).not.toBeNull()
    expect(deleted?.deletedById).toBe(yuval)

    // And it comes back as it was.
    await restoreExpense(group.id, expense.id, ben)
    const restored = await getGroupExpenses(group.id)
    expect(restored).toHaveLength(1)
    expect(restored[0].amount).toBe(6000)

    expect((await activities(group.id)).map((a) => a.activityType)).toEqual([
      'CREATE_GROUP',
      'CREATE_EXPENSE',
      'UPDATE_EXPENSE',
      'DELETE_EXPENSE',
      'RESTORE_EXPENSE',
    ])
  })

  it('never removes a participant, but renames and adds them', async () => {
    const { group, ben, yuval, asaf } = await setUp()
    const form = (participants: { id?: string; name: string }[]) => ({
      name: 'Palermo',
      information: '',
      currency: '€',
      currencyCode: 'EUR',
      participants,
    })

    // Asaf has no expenses, and still cannot be removed.
    await expect(
      updateGroup(
        group.id,
        form([
          { id: ben, name: 'Ben' },
          { id: yuval, name: 'Yuval' },
        ]),
      ),
    ).rejects.toThrow(/cannot be removed/)

    await updateGroup(
      group.id,
      form([
        { id: ben, name: 'Ben' },
        { id: yuval, name: 'Yuval' },
        { id: asaf, name: 'Asaf L.' },
        { name: 'Noa' },
      ]),
    )
    const participants = (await getGroup(group.id))?.participants ?? []
    expect(participants.map((p) => p.name).sort()).toEqual([
      'Asaf L.',
      'Ben',
      'Noa',
      'Yuval',
    ])
    expect(participants.every((p) => p.deletedAt === null)).toBe(true)
  })

  it('has the database refuse deletes, and changes to the log', async () => {
    const { group, ben, values } = await setUp()
    const expense = await createExpense(values(), group.id, ben)

    await expect(
      prisma.expense.delete({ where: { id: expense.id } }),
    ).rejects.toThrow(/append-only/)
    await expect(
      prisma.group.delete({ where: { id: group.id } }),
    ).rejects.toThrow(/append-only/)
    await expect(
      prisma.activity.updateMany({
        where: { groupId: group.id },
        data: { data: 'changed' },
      }),
    ).rejects.toThrow(/append-only/)
    await expect(
      prisma.activity.deleteMany({ where: { groupId: group.id } }),
    ).rejects.toThrow(/append-only/)
    for (const table of ['Expense', 'Activity', 'Participant']) {
      await expect(
        prisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE`),
      ).rejects.toThrow(/append-only/)
    }
    expect(await prisma.expense.count({ where: { id: expense.id } })).toBe(1)
  })
})
