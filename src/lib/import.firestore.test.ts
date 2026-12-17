/**
 * @jest-environment node
 */
// Runs against the Firestore emulator (see api.firestore.test.ts).
import {
  createGroup,
  getActivities,
  getExpense,
  getGroup,
  getGroupExpenses,
  importExpenses,
  markExpenseReviewed,
  updateExpense,
} from './api'
import { getBalances } from './balances'
import { getDb } from './firestore'
import { ExpenseFormValues } from './schemas'

jest.mock('./random', () => ({
  randomId: () => require('node:crypto').randomUUID().replace(/-/g, ''),
}))

process.env.FIRESTORE_PROJECT_ID ||= 'demo-spliit'

const describeFirestore = process.env.FIRESTORE_EMULATOR_HOST
  ? describe
  : describe.skip

const importId = () =>
  require('node:crypto').randomUUID().replace(/-/g, '').slice(0, 21)

describeFirestore('Importing expenses (emulator)', () => {
  afterAll(() => getDb().terminate())

  async function setUp() {
    return createGroup({
      name: 'Palermo',
      information: '',
      currency: '€',
      currencyCode: 'EUR',
      participants: [{ name: 'Ben' }, { name: 'Yuval' }],
    })
  }

  it('adds every line, split evenly, starred, in the list order, once', async () => {
    const group = await setUp()
    const id = importId()
    const input = {
      importId: id,
      expenseDate: new Date(Date.UTC(2026, 11, 17)),
      needsReview: true,
      notes: 'Imported',
      items: [
        { title: 'Pizza', amount: 2300, payerName: 'ben' },
        { title: 'Keys', amount: 1700, payerName: ' Asaf ' },
        { title: 'Flight', amount: 34700, payerName: 'Yuval' },
      ],
    }
    const result = await importExpenses(group.id, input)
    expect(result.alreadyImported).toBe(false)
    expect(result.expenseIds).toHaveLength(3)
    expect(result.addedParticipants).toEqual(['Asaf'])

    // Asaf joined the group; nobody left it.
    const after = (await getGroup(group.id))!
    expect(after.participants.map((p) => p.name)).toEqual([
      'Ben',
      'Yuval',
      'Asaf',
    ])

    // The list shows them in the pasted order, each starred.
    const listed = await getGroupExpenses(group.id)
    expect(listed.map((e) => e.title)).toEqual(['Pizza', 'Keys', 'Flight'])
    expect(listed.every((e) => e.needsReview)).toBe(true)
    expect(listed.every((e) => e.paidFor.length === 3)).toBe(true)

    const balances = getBalances(listed)
    const total = Object.values(balances).reduce((s, b) => s + b.total, 0)
    expect(Math.abs(total)).toBeLessThan(1e-9)

    // Sent again, it adds nothing.
    const again = await importExpenses(group.id, input)
    expect(again.alreadyImported).toBe(true)
    expect(await getGroupExpenses(group.id)).toHaveLength(3)

    // Each new expense and the new participant are in the log.
    const activities = await getActivities(group.id)
    expect(
      activities.filter((a) => a.activityType === 'CREATE_EXPENSE'),
    ).toHaveLength(3)
    expect(
      activities.filter((a) => a.activityType === 'UPDATE_GROUP'),
    ).toHaveLength(1)
  })

  it('takes the star off when checked, or when the expense is saved, and logs it', async () => {
    const group = await setUp()
    const [ben, yuval] = group.participants.map((p) => p.id)
    const { expenseIds } = await importExpenses(group.id, {
      importId: importId(),
      expenseDate: new Date(Date.UTC(2026, 11, 17)),
      needsReview: true,
      items: [
        { title: 'Pizza', amount: 2300, payerName: 'Ben' },
        { title: 'Keys', amount: 1700, payerName: 'Yuval' },
      ],
    })
    const [pizza, keys] = expenseIds

    await markExpenseReviewed(group.id, pizza, ben)
    expect((await getExpense(group.id, pizza))!.needsReview).toBe(false)
    const log = await getActivities(group.id)
    const reviewed = log.find(
      (a) => a.activityType === 'UPDATE_EXPENSE' && a.expenseId === pizza,
    )!
    expect((reviewed.before as { needsReview?: boolean }).needsReview).toBe(
      true,
    )
    expect(
      (reviewed.after as { needsReview?: boolean }).needsReview,
    ).toBeUndefined()

    // Marking it again changes and logs nothing.
    await markExpenseReviewed(group.id, pizza, ben)
    expect(
      (await getActivities(group.id)).filter(
        (a) => a.activityType === 'UPDATE_EXPENSE',
      ),
    ).toHaveLength(1)

    const values: ExpenseFormValues = {
      expenseDate: new Date(Date.UTC(2026, 11, 17)),
      title: 'Keys copy',
      category: 0,
      amount: 1700,
      paidBy: yuval,
      paidFor: [
        { participant: ben, shares: 100 },
        { participant: yuval, shares: 100 },
      ],
      splitMode: 'EVENLY',
      saveDefaultSplittingOptions: false,
      isReimbursement: false,
      documents: [],
    } as unknown as ExpenseFormValues
    await updateExpense(group.id, keys, values, yuval)
    expect((await getExpense(group.id, keys))!.needsReview).toBe(false)
  })

  it('leaves the star off when not asked for', async () => {
    const group = await setUp()
    const { expenseIds } = await importExpenses(group.id, {
      importId: importId(),
      expenseDate: new Date(Date.UTC(2026, 11, 17)),
      needsReview: false,
      items: [{ title: 'Pizza', amount: 2300, payerName: 'Ben' }],
    })
    expect((await getExpense(group.id, expenseIds[0]))!.needsReview).toBe(false)
  })
})
