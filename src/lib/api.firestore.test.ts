/**
 * @jest-environment node
 */
// Runs against the Firestore emulator, so it is skipped unless
// FIRESTORE_EMULATOR_HOST points at one:
//   gcloud emulators firestore start --host-port=127.0.0.1:8090
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8090 npx jest src/lib/api.firestore
import {
  createExpense,
  createGroup,
  deleteExpense,
  getActivities,
  getExpense,
  getGroup,
  getGroupExpenseCount,
  getGroupExpenses,
  getGroupExport,
  getGroups,
  restoreExpense,
  restoreGroup,
  scheduleGroupDeletion,
  updateExpense,
  updateGroup,
} from './api'
import { getBalances } from './balances'
import {
  activitiesCollection,
  DeleteForbiddenError,
  expensesCollection,
  getDb,
  groupDoc,
} from './firestore'
import { ExpenseFormValues } from './schemas'

// nanoid is ESM-only, which Jest can only load natively on Node 24.9+.
jest.mock('./random', () => ({
  randomId: () => require('node:crypto').randomUUID().replace(/-/g, ''),
}))

process.env.FIRESTORE_PROJECT_ID ||= 'demo-spliit'

const describeFirestore = process.env.FIRESTORE_EMULATOR_HOST
  ? describe
  : describe.skip

describeFirestore('Firestore data layer (emulator)', () => {
  afterAll(() => getDb().terminate())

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

  /** The audit log, oldest first. */
  const log = async (groupId: string) =>
    (await getActivities(groupId)).reverse()

  it('creates a group with its participants in order, and logs it', async () => {
    const { group } = await setUp()
    const stored = await getGroup(group.id)
    expect(stored).toMatchObject({ name: 'Palermo', currencyCode: 'EUR' })
    expect(stored?.participants.map((p) => p.name)).toEqual([
      'Ben',
      'Yuval',
      'Asaf',
    ])

    const [created] = await log(group.id)
    expect(created.activityType).toBe('CREATE_GROUP')
    expect(created.before).toBeNull()
    expect(created.after).toMatchObject({ kind: 'group', name: 'Palermo' })

    const [listed] = await getGroups([group.id, 'unknown', 'not/an/id'])
    expect(listed).toMatchObject({ id: group.id, _count: { participants: 3 } })
    expect(typeof listed.createdAt).toBe('string')
  })

  it('keeps every split row and logs each change with its before and after', async () => {
    const { group, ben, yuval, asaf, values } = await setUp()
    const expense = await createExpense(
      values({ conversionRate: 1.5, originalAmount: 6000, notes: 'Pizza' }),
      group.id,
      ben,
    )

    const created = await getExpense(group.id, expense.id)
    expect(created?.expenseDate.toISOString()).toBe('2026-12-18T00:00:00.000Z')
    expect(created?.conversionRate?.toString()).toBe('1.5')
    expect(created?.paidBy.name).toBe('Ben')
    expect(created?.category?.name).toBe('General')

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
    const stored = (
      await expensesCollection(group.id).doc(expense.id).get()
    ).data()!
    expect(stored.paidFor).toHaveLength(3)
    expect(
      stored.paidFor.find(
        (r: { participantId: string }) => r.participantId === asaf,
      ).removedAt,
    ).not.toBeNull()
    const balances = getBalances(await getGroupExpenses(group.id))
    expect(balances[asaf]).toBeUndefined()
    expect(balances[yuval].total).toBe(-3000)

    const update = (await log(group.id)).find(
      (a) => a.activityType === 'UPDATE_EXPENSE',
    )!
    expect(update.participantId).toBe(yuval)
    expect(update.before).toMatchObject({ amount: 9000 })
    expect(update.after).toMatchObject({ amount: 6000 })
    expect((update.before as { paidFor: unknown[] }).paidFor).toHaveLength(3)
    expect((update.after as { paidFor: unknown[] }).paidFor).toHaveLength(2)

    // Putting Asaf back gets the same row again.
    await updateExpense(group.id, expense.id, values({ amount: 6000 }))
    const again = (
      await expensesCollection(group.id).doc(expense.id).get()
    ).data()!
    expect(again.paidFor).toHaveLength(3)
    expect(
      again.paidFor.every((r: { removedAt: unknown }) => r.removedAt === null),
    ).toBe(true)

    // Deleting only marks the expense: it leaves the lists and balances.
    await deleteExpense(group.id, expense.id, yuval)
    expect(await getGroupExpenses(group.id)).toHaveLength(0)
    expect(await getGroupExpenseCount(group.id)).toBe(0)
    expect(await getExpense(group.id, expense.id)).toBeNull()
    const deleted = (
      await expensesCollection(group.id).doc(expense.id).get()
    ).data()!
    expect(deleted.deletedAt).not.toBeNull()
    expect(deleted.deletedById).toBe(yuval)
    await expect(deleteExpense(group.id, expense.id)).rejects.toThrow(
      /Invalid expense ID/,
    )
    await expect(updateExpense(group.id, expense.id, values())).rejects.toThrow(
      /Invalid expense ID/,
    )

    // The activity log still shows it, and it comes back as it was.
    const activities = await getActivities(group.id)
    expect(activities[0].expense?.deletedAt).not.toBeNull()
    await restoreExpense(group.id, expense.id, ben)
    const restored = await getGroupExpenses(group.id)
    expect(restored).toHaveLength(1)
    expect(restored[0].amount).toBe(6000)

    expect((await log(group.id)).map((a) => a.activityType)).toEqual([
      'CREATE_GROUP',
      'CREATE_EXPENSE',
      'UPDATE_EXPENSE',
      'UPDATE_EXPENSE',
      'DELETE_EXPENSE',
      'RESTORE_EXPENSE',
    ])
  })

  it('lists, searches and pages expenses, newest first', async () => {
    const { group, ben, values } = await setUp()
    await createExpense(
      values({ title: 'Museum', expenseDate: new Date('2026-12-16') }),
      group.id,
      ben,
    )
    await createExpense(
      values({ title: 'Taxi', expenseDate: new Date('2026-12-18') }),
      group.id,
      ben,
    )
    await createExpense(
      values({
        title: 'Lunch',
        notes: 'Arancini at the market',
        expenseDate: new Date('2026-12-17'),
      }),
      group.id,
      ben,
    )

    const titles = async (options?: Parameters<typeof getGroupExpenses>[1]) =>
      (await getGroupExpenses(group.id, options)).map((e) => e.title)
    expect(await titles()).toEqual(['Taxi', 'Lunch', 'Museum'])
    expect(await titles({ offset: 1, length: 1 })).toEqual(['Lunch'])
    expect(await titles({ filter: 'ARANCINI' })).toEqual(['Lunch'])
    expect(await titles({ filter: 'tax' })).toEqual(['Taxi'])
    expect(await getGroupExpenseCount(group.id)).toBe(3)

    const [first] = await getGroupExpenses(group.id)
    expect(first.paidBy).toEqual({ id: ben, name: 'Ben' })
    expect(first.paidFor).toHaveLength(3)
    expect(first._count.documents).toBe(0)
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
      ben,
    )
    const participants = (await getGroup(group.id))?.participants ?? []
    expect(participants.map((p) => p.name)).toEqual([
      'Ben',
      'Yuval',
      'Asaf L.',
      'Noa',
    ])

    const update = (await log(group.id)).at(-1)!
    expect(update.activityType).toBe('UPDATE_GROUP')
    expect(update.before).toMatchObject({
      participants: expect.arrayContaining([{ id: asaf, name: 'Asaf' }]),
    })
    expect(update.after).toMatchObject({
      participants: expect.arrayContaining([{ id: asaf, name: 'Asaf L.' }]),
    })
  })

  it('schedules a group for deletion and restores it, deleting nothing', async () => {
    const { group, ben } = await setUp()
    await expect(scheduleGroupDeletion(group.id, 'Wrong name')).rejects.toThrow(
      /does not match/,
    )
    await scheduleGroupDeletion(group.id, 'Palermo', ben)
    await expect(scheduleGroupDeletion(group.id, 'Palermo')).rejects.toThrow(
      /already scheduled/,
    )
    expect((await getGroup(group.id))?.deleteAt).not.toBeNull()

    await restoreGroup(group.id, ben)
    expect((await getGroup(group.id))?.deleteAt).toBeNull()
    await expect(restoreGroup(group.id)).rejects.toThrow(/not scheduled/)

    expect((await log(group.id)).map((a) => a.activityType)).toEqual([
      'CREATE_GROUP',
      'SCHEDULE_GROUP_DELETION',
      'RESTORE_GROUP',
    ])
  })

  it('hides a group whose deletion date has passed, but keeps it', async () => {
    const { group } = await setUp()
    // Only a test can move the date back: the app always sets it 30 days on.
    await groupDoc(group.id).update({ deleteAt: new Date(Date.now() - 1000) })
    expect(await getGroup(group.id)).toBeNull()
    expect(await getGroups([group.id])).toEqual([])
    expect(await getGroupExport(group.id)).toBeNull()
    expect((await groupDoc(group.id).get()).exists).toBe(true)
  })

  it('exports the group, deleted expenses and the whole log', async () => {
    const { group, ben, values } = await setUp()
    const kept = await createExpense(values({ title: 'Kept' }), group.id, ben)
    const gone = await createExpense(values({ title: 'Gone' }), group.id, ben)
    await deleteExpense(group.id, gone.id, ben)

    const data = await getGroupExport(group.id)
    expect(data?.expenses.map((e) => e.id)).toEqual([kept.id])
    expect(data?.deletedExpenses.map((e) => e.id)).toEqual([gone.id])
    expect(data?.activities.map((a) => a.activityType)).toEqual([
      'CREATE_GROUP',
      'CREATE_EXPENSE',
      'CREATE_EXPENSE',
      'DELETE_EXPENSE',
    ])
  })

  it('refuses ids that would reach another document', async () => {
    const { group, ben, values } = await setUp()
    const expense = await createExpense(values(), group.id, ben)
    const path = `${group.id}/expenses/${expense.id}`
    expect(await getGroup(path)).toBeNull()
    expect(await getGroupExpenses(path)).toEqual([])
    expect(await getExpense(group.id, `../${expense.id}`)).toBeNull()
    await expect(deleteExpense(path, expense.id)).rejects.toThrow()
  })

  it('has the client refuse every delete', async () => {
    const { group, ben, values } = await setUp()
    const expense = await createExpense(values(), group.id, ben)
    const ref = expensesCollection(group.id).doc(expense.id)

    expect(() => ref.delete()).toThrow(DeleteForbiddenError)
    expect(() => getDb().batch().delete(ref)).toThrow(DeleteForbiddenError)
    expect(() => getDb().recursiveDelete(groupDoc(group.id))).toThrow(
      DeleteForbiddenError,
    )
    await expect(
      getDb().runTransaction(async (tx) => {
        tx.delete(ref)
      }),
    ).rejects.toThrow(DeleteForbiddenError)
    const { FieldValue } = require('@google-cloud/firestore')
    expect(() => FieldValue.delete()).toThrow(DeleteForbiddenError)

    expect((await ref.get()).exists).toBe(true)
    expect(
      (await activitiesCollection(group.id).count().get()).data().count,
    ).toBe(2)
  })
})
