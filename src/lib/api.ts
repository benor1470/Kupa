import { DEFAULT_ACCESS, normalizeEmail } from '@/lib/access'
import {
  AuditSnapshot,
  ExpenseSnapshot,
  GroupSnapshot,
  toExpenseSnapshot,
  toGroupSnapshot,
} from '@/lib/audit'
import { currentActor } from '@/lib/auth/actor'
import { CATEGORIES, getCategoryById } from '@/lib/categories'
import {
  activitiesCollection,
  expensesCollection,
  fromDateOnly,
  getDb,
  groupDoc,
  importsCollection,
  isValidId,
  participantsCollection,
  toDate,
  toDateOnly,
} from '@/lib/firestore'
import { randomId } from '@/lib/random'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'
import {
  Activity,
  ActivityType,
  Category,
  Decimal,
  Expense,
  ExpenseDocument,
  ExpensePaidFor,
  Group,
  Participant,
  SplitMode,
} from '@/lib/types'
import type {
  DocumentData,
  DocumentSnapshot,
  Transaction,
} from '@google-cloud/firestore'

// Re-exported for backwards compatibility with existing server-side importers.
export { randomId }

// Nothing in this file deletes a document, and in production the database
// refuses it too (the service account has no permission to delete, see
// docs/firestore.md). Expenses are marked as deleted, split rows and documents
// as removed, and every change is logged with a full snapshot before and after
// it, in an activity that is only ever created, never changed. Participants
// are never removed from a group, and expenses never repeat on their own.

// ---------------------------------------------------------------------------
// Stored documents

type StoredPaidFor = {
  participantId: string
  shares: number
  removedAt: Date | null
}

type StoredDocument = {
  id: string
  url: string
  width: number
  height: number
  removedAt: Date | null
}

/** An expense as stored: its split rows and documents, removed ones too. */
type StoredExpense = Expense & {
  paidForRows: ExpensePaidFor[]
  documentRows: ExpenseDocument[]
}

type ParticipantWithPosition = Participant & { position: number }

function readGroup(snapshot: DocumentSnapshot): Group | null {
  const data = snapshot.data()
  if (!snapshot.exists || !data) return null
  return {
    id: snapshot.id,
    name: data.name,
    information: data.information ?? null,
    currency: data.currency,
    currencyCode: data.currencyCode ?? null,
    createdAt: toDate(data.createdAt) ?? new Date(0),
    deleteAt: toDate(data.deleteAt),
  }
}

function readParticipant(
  groupId: string,
  snapshot: DocumentSnapshot,
): ParticipantWithPosition {
  const data = snapshot.data() ?? {}
  return {
    id: snapshot.id,
    groupId,
    name: data.name,
    deletedAt: toDate(data.deletedAt),
    position: typeof data.position === 'number' ? data.position : 0,
  }
}

function readExpense(snapshot: DocumentSnapshot): StoredExpense | null {
  const data = snapshot.data()
  if (!snapshot.exists || !data) return null
  const expenseId = snapshot.id
  return {
    id: expenseId,
    groupId: data.groupId,
    expenseDate: fromDateOnly(data.expenseDate),
    expenseTime: data.expenseTime ?? null,
    title: data.title,
    categoryId: data.categoryId ?? 0,
    categoryName: data.categoryName ?? null,
    amount: data.amount,
    originalAmount: data.originalAmount ?? null,
    originalCurrency: data.originalCurrency ?? null,
    conversionRate:
      data.conversionRate === null || data.conversionRate === undefined
        ? null
        : new Decimal(data.conversionRate),
    paidById: data.paidById,
    isReimbursement: data.isReimbursement ?? false,
    splitMode: data.splitMode,
    createdAt: toDate(data.createdAt) ?? new Date(0),
    notes: data.notes ?? null,
    deletedAt: toDate(data.deletedAt),
    deletedById: data.deletedById ?? null,
    needsReview: data.needsReview === true,
    paidForRows: ((data.paidFor ?? []) as DocumentData[]).map((row) => ({
      expenseId,
      participantId: row.participantId,
      shares: row.shares,
      removedAt: toDate(row.removedAt),
    })),
    documentRows: ((data.documents ?? []) as DocumentData[]).map((row) => ({
      id: row.id,
      url: row.url,
      width: row.width,
      height: row.height,
      expenseId,
      removedAt: toDate(row.removedAt),
    })),
  }
}

function toStoredPaidFor(rows: ExpensePaidFor[]): StoredPaidFor[] {
  return rows.map(({ participantId, shares, removedAt }) => ({
    participantId,
    shares,
    removedAt,
  }))
}

function toStoredDocuments(rows: ExpenseDocument[]): StoredDocument[] {
  return rows.map(({ id, url, width, height, removedAt }) => ({
    id,
    url,
    width,
    height,
    removedAt,
  }))
}

function expenseData(expense: StoredExpense) {
  return {
    id: expense.id,
    groupId: expense.groupId,
    expenseDate: toDateOnly(expense.expenseDate),
    expenseTime: expense.expenseTime,
    title: expense.title,
    categoryId: expense.categoryId,
    categoryName: expense.categoryName,
    amount: expense.amount,
    originalAmount: expense.originalAmount,
    originalCurrency: expense.originalCurrency,
    conversionRate: expense.conversionRate?.toString() ?? null,
    paidById: expense.paidById,
    isReimbursement: expense.isReimbursement,
    splitMode: expense.splitMode,
    createdAt: expense.createdAt,
    notes: expense.notes,
    deletedAt: expense.deletedAt,
    deletedById: expense.deletedById,
    needsReview: expense.needsReview,
    paidFor: toStoredPaidFor(expense.paidForRows),
    documents: toStoredDocuments(expense.documentRows),
  }
}

/** The expense alone, as the rest of the app expects it. */
function toExpense(expense: StoredExpense): Expense {
  const { paidForRows, documentRows, ...rest } = expense
  return rest
}

const activePaidFor = (expense: StoredExpense) =>
  expense.paidForRows.filter((row) => row.removedAt === null)
const activeDocuments = (expense: StoredExpense) =>
  expense.documentRows.filter((row) => row.removedAt === null)

function expenseSnapshot(expense: StoredExpense): ExpenseSnapshot {
  return toExpenseSnapshot({
    ...expense,
    paidFor: activePaidFor(expense),
    documents: activeDocuments(expense),
  })
}

function groupSnapshot(
  group: Group,
  participants: Participant[],
): GroupSnapshot {
  return toGroupSnapshot({
    ...group,
    participants: participants.filter((p) => p.deletedAt === null),
  })
}

/**
 * Whether the group can be seen. A group scheduled for deletion stays visible
 * (and can be restored) until its deletion date, then is hidden, but kept.
 */
function isVisible(group: Group, now = new Date()) {
  return group.deleteAt === null || group.deleteAt > now
}

function sortParticipants(participants: ParticipantWithPosition[]) {
  return participants
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map(({ position, ...participant }) => participant)
}

async function readParticipants(
  groupId: string,
  tx?: Transaction,
): Promise<ParticipantWithPosition[]> {
  const query = participantsCollection(groupId)
  const snapshot = tx ? await tx.get(query) : await query.get()
  return snapshot.docs.map((doc) => readParticipant(groupId, doc))
}

// ---------------------------------------------------------------------------
// Groups

export async function createGroup(groupFormValues: GroupFormValues) {
  const groupId = randomId()
  const now = new Date()
  const group: Group = {
    id: groupId,
    name: groupFormValues.name,
    information: groupFormValues.information ?? null,
    currency: groupFormValues.currency,
    currencyCode: groupFormValues.currencyCode || null,
    createdAt: now,
    deleteAt: null,
  }
  const participants: Participant[] = groupFormValues.participants.map(
    ({ name }) => ({ id: randomId(), groupId, name, deletedAt: null }),
  )

  // Whoever creates a group while signed in becomes its admin.
  const creatorEmail = currentActor()?.email ?? null
  await getDb().runTransaction(async (tx) => {
    tx.create(groupDoc(groupId), {
      ...group,
      ...(creatorEmail
        ? {
            access: {
              ...DEFAULT_ACCESS,
              admins: [normalizeEmail(creatorEmail)],
            },
          }
        : {}),
    })
    participants.forEach((participant, position) => {
      tx.create(participantsCollection(groupId).doc(participant.id), {
        ...participant,
        position,
        createdAt: now,
      })
    })
    logActivity(
      groupId,
      ActivityType.CREATE_GROUP,
      { after: groupSnapshot(group, participants) },
      tx,
    )
  })
  return { ...group, participants }
}

/** The group with its current participants, or null if it is hidden. */
export async function getGroup(
  groupId: string,
): Promise<(Group & { participants: Participant[] }) | null> {
  if (!isValidId(groupId)) return null
  const [snapshot, participants] = await Promise.all([
    groupDoc(groupId).get(),
    readParticipants(groupId),
  ])
  const group = readGroup(snapshot)
  if (!group || !isVisible(group)) return null
  return {
    ...group,
    participants: sortParticipants(
      participants.filter((p) => p.deletedAt === null),
    ),
  }
}

export async function getGroups(groupIds: string[]) {
  const ids = Array.from(new Set(groupIds.filter(isValidId)))
  if (ids.length === 0) return []
  const snapshots = await getDb().getAll(...ids.map((id) => groupDoc(id)))
  const now = new Date()
  const groups = snapshots
    .map(readGroup)
    .filter((group): group is Group => group !== null && isVisible(group, now))
  return Promise.all(
    groups.map(async (group) => {
      const count = await participantsCollection(group.id).count().get()
      return {
        ...group,
        createdAt: group.createdAt.toISOString(),
        _count: { participants: count.data().count },
      }
    }),
  )
}

export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  participantId?: string,
) {
  const existingGroup = await getGroup(groupId)
  if (!existingGroup) throw new Error('Invalid group ID')

  return getDb().runTransaction(async (tx) => {
    const [groupDocSnapshot, storedParticipants] = await Promise.all([
      tx.get(groupDoc(groupId)),
      readParticipants(groupId, tx),
    ])
    const group = readGroup(groupDocSnapshot)
    if (!group || !isVisible(group)) throw new Error('Invalid group ID')
    const participants = storedParticipants.filter((p) => p.deletedAt === null)

    // Participants can be renamed and added, never removed.
    const removed = participants.filter(
      (p) => !groupFormValues.participants.some((p2) => p2.id === p.id),
    )
    if (removed.length > 0)
      throw new Error('Participants cannot be removed from a group')

    const now = new Date()
    const updatedGroup: Group = {
      ...group,
      name: groupFormValues.name,
      information: groupFormValues.information ?? null,
      currency: groupFormValues.currency,
      currencyCode: groupFormValues.currencyCode || null,
    }
    tx.update(groupDoc(groupId), {
      name: updatedGroup.name,
      information: updatedGroup.information,
      currency: updatedGroup.currency,
      currencyCode: updatedGroup.currencyCode,
    })

    const after: Participant[] = sortParticipants(
      participants.map((p) => ({ ...p })),
    )
    let nextPosition =
      storedParticipants.reduce((max, p) => Math.max(max, p.position), -1) + 1
    for (const formParticipant of groupFormValues.participants) {
      if (formParticipant.id !== undefined) {
        const participant = after.find((p) => p.id === formParticipant.id)
        // An unknown id is ignored, as it always was.
        if (!participant || participant.name === formParticipant.name) continue
        participant.name = formParticipant.name
        tx.update(participantsCollection(groupId).doc(participant.id), {
          name: formParticipant.name,
        })
      } else {
        const participant: Participant = {
          id: randomId(),
          groupId,
          name: formParticipant.name,
          deletedAt: null,
        }
        after.push(participant)
        tx.create(participantsCollection(groupId).doc(participant.id), {
          ...participant,
          position: nextPosition++,
          createdAt: now,
        })
      }
    }

    logActivity(
      groupId,
      ActivityType.UPDATE_GROUP,
      {
        participantId,
        before: groupSnapshot(group, participants),
        after: groupSnapshot(updatedGroup, after),
      },
      tx,
    )
    return updatedGroup
  })
}

// Instead of deleting a group and all its data right away, it is scheduled for
// deletion, and can be restored during this grace period. Once it is over, the
// group is hidden, but nothing is deleted: its data stays in the database.
const GROUP_DELETION_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

export async function scheduleGroupDeletion(
  groupId: string,
  groupName: string,
  participantId?: string,
) {
  if (!isValidId(groupId)) throw new Error('Invalid group ID')
  // Read and changed in one transaction, so that two concurrent requests
  // cannot both succeed, nor push the deletion date back.
  await getDb().runTransaction(async (tx) => {
    const [snapshot, participants] = await Promise.all([
      tx.get(groupDoc(groupId)),
      readParticipants(groupId, tx),
    ])
    const group = readGroup(snapshot)
    if (!group || !isVisible(group)) throw new Error('Invalid group ID')
    if (group.deleteAt)
      throw new Error('Group is already scheduled for deletion')
    if (group.name !== groupName) throw new Error('Group name does not match')

    const deleteAt = new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS)
    tx.update(groupDoc(groupId), { deleteAt })
    logActivity(
      groupId,
      ActivityType.SCHEDULE_GROUP_DELETION,
      {
        participantId,
        before: groupSnapshot(group, participants),
        after: groupSnapshot({ ...group, deleteAt }, participants),
      },
      tx,
    )
  })
}

export async function restoreGroup(groupId: string, participantId?: string) {
  const notRestorable = () =>
    new Error(
      'Group is not scheduled for deletion, or can no longer be restored',
    )
  if (!isValidId(groupId)) throw notRestorable()
  await getDb().runTransaction(async (tx) => {
    const [snapshot, participants] = await Promise.all([
      tx.get(groupDoc(groupId)),
      readParticipants(groupId, tx),
    ])
    const group = readGroup(snapshot)
    // Once its deletion date has passed, the group is hidden: it can no longer
    // be restored from the app.
    if (!group || group.deleteAt === null || group.deleteAt <= new Date())
      throw notRestorable()

    tx.update(groupDoc(groupId), { deleteAt: null })
    logActivity(
      groupId,
      ActivityType.RESTORE_GROUP,
      {
        participantId,
        before: groupSnapshot(group, participants),
        after: groupSnapshot({ ...group, deleteAt: null }, participants),
      },
      tx,
    )
  })
}

/**
 * Every participant the group has ever had, so that the activity log can name
 * them. (Participants are never removed, so these are its participants.)
 */
export async function getAllGroupParticipants(groupId: string) {
  if (!isValidId(groupId)) return []
  const participants = sortParticipants(await readParticipants(groupId))
  return participants.map(({ id, name, deletedAt }) => ({
    id,
    name,
    deletedAt,
  }))
}

// ---------------------------------------------------------------------------
// Expenses

function checkParticipants(
  participants: Participant[],
  expenseFormValues: ExpenseFormValues,
) {
  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }
}

function conversionRateOf(expenseFormValues: ExpenseFormValues) {
  return expenseFormValues.conversionRate === undefined
    ? null
    : new Decimal(expenseFormValues.conversionRate)
}

export async function createExpense(
  expenseFormValues: ExpenseFormValues,
  groupId: string,
  participantId?: string,
  // The expense form mints the id up front so the split it previews is the
  // one the saved expense gets (the id seeds who takes the leftover minor
  // unit, see `getExpenseShares`).
  expenseId: string = randomId(),
): Promise<Expense> {
  const group = await getGroup(groupId)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)
  checkParticipants(group.participants, expenseFormValues)
  if (!isValidId(expenseId)) throw new Error(`Invalid expense ID: ${expenseId}`)

  const expense: StoredExpense = {
    id: expenseId,
    groupId,
    expenseDate: fromDateOnly(toDateOnly(expenseFormValues.expenseDate)),
    expenseTime: expenseFormValues.expenseTime ?? null,
    title: expenseFormValues.title,
    categoryId: expenseFormValues.category,
    categoryName: expenseFormValues.categoryName ?? null,
    amount: expenseFormValues.amount,
    originalAmount: expenseFormValues.originalAmount ?? null,
    originalCurrency: expenseFormValues.originalCurrency || null,
    conversionRate: conversionRateOf(expenseFormValues),
    paidById: expenseFormValues.paidBy,
    isReimbursement: expenseFormValues.isReimbursement,
    splitMode: expenseFormValues.splitMode as SplitMode,
    createdAt: new Date(),
    notes: expenseFormValues.notes ?? null,
    deletedAt: null,
    deletedById: null,
    needsReview: false,
    paidForRows: expenseFormValues.paidFor.map((paidFor) => ({
      expenseId,
      participantId: paidFor.participant,
      shares: paidFor.shares,
      removedAt: null,
    })),
    documentRows: expenseFormValues.documents.map((doc) => ({
      id: randomId(),
      url: doc.url,
      width: doc.width,
      height: doc.height,
      expenseId,
      removedAt: null,
    })),
  }

  await getDb().runTransaction(async (tx) => {
    // `create` fails if an expense with this id already exists.
    tx.create(expensesCollection(groupId).doc(expenseId), expenseData(expense))
    logActivity(
      groupId,
      ActivityType.CREATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expense.title,
        after: expenseSnapshot(expense),
      },
      tx,
    )
  })
  return toExpense(expense)
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  participantId?: string,
) {
  const group = await getGroup(groupId)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)
  if (!isValidId(expenseId)) throw new Error(`Invalid expense ID: ${expenseId}`)
  checkParticipants(group.participants, expenseFormValues)

  return getDb().runTransaction(async (tx) => {
    const ref = expensesCollection(groupId).doc(expenseId)
    const before = readExpense(await tx.get(ref))
    // Checked inside the transaction: it may have been deleted since.
    if (!before || before.deletedAt !== null)
      throw new Error(`Invalid expense ID: ${expenseId}`)

    const now = new Date()

    // A participant taken out of the split keeps its row, marked as removed.
    // One put back in gets the same row again.
    const paidForRows: ExpensePaidFor[] = before.paidForRows.map((row) => {
      const formRow = expenseFormValues.paidFor.find(
        (p) => p.participant === row.participantId,
      )
      if (formRow) return { ...row, shares: formRow.shares, removedAt: null }
      return { ...row, removedAt: row.removedAt ?? now }
    })
    for (const formRow of expenseFormValues.paidFor) {
      if (!paidForRows.some((row) => row.participantId === formRow.participant))
        paidForRows.push({
          expenseId,
          participantId: formRow.participant,
          shares: formRow.shares,
          removedAt: null,
        })
    }

    // A document taken off the expense is kept, marked as removed.
    const formDocumentIds = expenseFormValues.documents.map((doc) => doc.id)
    const documentRows: ExpenseDocument[] = before.documentRows.map((row) =>
      formDocumentIds.includes(row.id)
        ? { ...row, removedAt: null }
        : { ...row, removedAt: row.removedAt ?? now },
    )
    for (const doc of expenseFormValues.documents) {
      if (!documentRows.some((row) => row.id === doc.id))
        documentRows.push({ ...doc, expenseId, removedAt: null })
    }

    const after: StoredExpense = {
      ...before,
      expenseDate: fromDateOnly(toDateOnly(expenseFormValues.expenseDate)),
      expenseTime: expenseFormValues.expenseTime ?? null,
      categoryName: expenseFormValues.categoryName ?? null,
      amount: expenseFormValues.amount,
      originalAmount: expenseFormValues.originalAmount ?? null,
      originalCurrency: expenseFormValues.originalCurrency || null,
      conversionRate: conversionRateOf(expenseFormValues),
      title: expenseFormValues.title,
      categoryId: expenseFormValues.category,
      paidById: expenseFormValues.paidBy,
      splitMode: expenseFormValues.splitMode as SplitMode,
      isReimbursement: expenseFormValues.isReimbursement,
      notes: expenseFormValues.notes ?? null,
      // Saving the expense from its form counts as checking it.
      needsReview: false,
      paidForRows,
      documentRows,
    }
    // The id, group and creation time never change.
    const { id, groupId: _groupId, createdAt, ...changes } = expenseData(after)
    tx.update(ref, changes)

    logActivity(
      groupId,
      ActivityType.UPDATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
        before: expenseSnapshot(before),
        after: expenseSnapshot(after),
      },
      tx,
    )
    return toExpense(after)
  })
}

export type ImportExpensesResult = {
  /** True when this import had already run: nothing was added again. */
  alreadyImported: boolean
  expenseIds: string[]
  addedParticipants: string[]
}

export type ImportExpenseItem = {
  title: string
  /** In the group currency's minor units. */
  amount: number
  payerName: string
  /** YYYY-MM-DD */
  expenseDate: string
  expenseTime: string | null
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: string | null
  splitMode: SplitMode
  /** Shares as stored for the split mode; null for everyone, evenly. */
  paidFor: { name: string; shares: number }[] | null
  categoryName: string | null
  notes: string | null
  isReimbursement: boolean
  needsReview: boolean
}

function checkImportSplit(item: ImportExpenseItem) {
  if (item.paidFor === null) {
    if (item.splitMode !== 'EVENLY') throw new Error('Invalid split')
    return
  }
  if (item.paidFor.length === 0) throw new Error('Invalid split')
  const sum = item.paidFor.reduce((total, p) => total + p.shares, 0)
  if (item.paidFor.some((p) => !Number.isInteger(p.shares) || p.shares <= 0))
    throw new Error('Invalid split')
  if (item.splitMode === 'BY_PERCENTAGE' && sum !== 10000)
    throw new Error('Percentages must add up to 100')
  if (item.splitMode === 'BY_AMOUNT' && sum !== Math.abs(item.amount))
    throw new Error('Amounts must add up to the total')
}

/**
 * Adds a list of expenses in one go, all or nothing, each logged like any new
 * expense. People named as payers or in a split who aren't in the group yet
 * are added to it (and logged); nobody is removed. An expense marked
 * `needsReview` gets the star until someone checks it. The `importId` makes
 * the import happen once, however many times it is sent.
 */
export async function importExpenses(
  groupId: string,
  input: { importId: string; items: ImportExpenseItem[] },
  participantId?: string,
): Promise<ImportExpensesResult> {
  if (!isValidId(groupId)) throw new Error('Invalid group ID')
  if (!isValidId(input.importId)) throw new Error('Invalid import ID')
  if (input.items.length === 0) throw new Error('Nothing to import')
  if (input.items.length > 200) throw new Error('Too many expenses')
  input.items.forEach(checkImportSplit)
  const normalize = (name: string) =>
    name.trim().replace(/\s+/g, ' ').toLowerCase()

  return getDb().runTransaction(async (tx) => {
    const markerRef = importsCollection(groupId).doc(input.importId)
    const [groupDocSnapshot, storedParticipants, marker] = await Promise.all([
      tx.get(groupDoc(groupId)),
      readParticipants(groupId, tx),
      tx.get(markerRef),
    ])
    if (marker.exists)
      return {
        alreadyImported: true,
        expenseIds: (marker.data()?.expenseIds as string[]) ?? [],
        addedParticipants: [],
      }
    const group = readGroup(groupDocSnapshot)
    if (!group || !isVisible(group)) throw new Error('Invalid group ID')

    const now = new Date()
    const participants = storedParticipants.filter((p) => p.deletedAt === null)
    const after: Participant[] = sortParticipants(
      participants.map((p) => ({ ...p })),
    )
    // A plain object rather than a Map, which the no-delete check would flag.
    const idByName: Record<string, string> = Object.fromEntries(
      after.map((p) => [normalize(p.name), p.id]),
    )

    // People the group doesn't have yet join it. Nobody is ever removed.
    const addedParticipants: string[] = []
    let nextPosition =
      storedParticipants.reduce((max, p) => Math.max(max, p.position), -1) + 1
    const names = input.items.flatMap((item) => [
      item.payerName,
      ...(item.paidFor ?? []).map((p) => p.name),
    ])
    for (const rawName of names) {
      const name = rawName.trim().replace(/\s+/g, ' ')
      if (Object.hasOwn(idByName, normalize(name))) continue
      const participant: Participant = {
        id: randomId(),
        groupId,
        name,
        deletedAt: null,
      }
      after.push(participant)
      idByName[normalize(name)] = participant.id
      addedParticipants.push(name)
      tx.create(participantsCollection(groupId).doc(participant.id), {
        ...participant,
        position: nextPosition++,
        createdAt: now,
      })
    }
    if (addedParticipants.length > 0)
      logActivity(
        groupId,
        ActivityType.UPDATE_GROUP,
        {
          participantId,
          before: groupSnapshot(group, participants),
          after: groupSnapshot(group, after),
        },
        tx,
      )

    // The first line of the list shows first: newest first is the list's
    // order, so it is the last one added.
    const count = input.items.length
    const expenseIds = input.items.map((item, index) => {
      const expenseId = randomId()
      const paidFor =
        item.paidFor === null
          ? after.map((p) => ({ participantId: p.id, shares: 100 }))
          : item.paidFor.map((p) => ({
              participantId: idByName[normalize(p.name)],
              shares: p.shares,
            }))
      const expense: StoredExpense = {
        id: expenseId,
        groupId,
        expenseDate: fromDateOnly(item.expenseDate),
        expenseTime: item.expenseTime,
        title: item.title.trim(),
        categoryId: item.isReimbursement ? 1 : 0,
        categoryName: item.categoryName?.trim() || null,
        amount: item.amount,
        originalAmount: item.originalAmount,
        originalCurrency: item.originalCurrency,
        conversionRate:
          item.conversionRate === null
            ? null
            : new Decimal(item.conversionRate),
        paidById: idByName[normalize(item.payerName)],
        isReimbursement: item.isReimbursement,
        splitMode: item.splitMode,
        createdAt: new Date(now.getTime() + (count - 1 - index)),
        notes: item.notes?.trim() || null,
        deletedAt: null,
        deletedById: null,
        needsReview: item.needsReview,
        paidForRows: paidFor.map((row) => ({
          expenseId,
          ...row,
          removedAt: null,
        })),
        documentRows: [],
      }
      tx.create(
        expensesCollection(groupId).doc(expenseId),
        expenseData(expense),
      )
      logActivity(
        groupId,
        ActivityType.CREATE_EXPENSE,
        {
          participantId,
          expenseId,
          data: expense.title,
          after: expenseSnapshot(expense),
        },
        tx,
      )
      return expenseId
    })

    tx.create(markerRef, {
      id: input.importId,
      createdAt: now,
      expenseIds,
      addedParticipants,
      actorEmail: currentActor()?.email ?? null,
    })
    return { alreadyImported: false, expenseIds, addedParticipants }
  })
}

/**
 * Takes the "needs review" star off an expense: someone checked it and it is
 * right as it is. Logged like any other change.
 */
export async function markExpenseReviewed(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  if (!isValidId(groupId) || !isValidId(expenseId))
    throw new Error(`Invalid expense ID: ${expenseId}`)
  await getDb().runTransaction(async (tx) => {
    const ref = expensesCollection(groupId).doc(expenseId)
    const before = readExpense(await tx.get(ref))
    if (!before || before.deletedAt !== null)
      throw new Error(`Invalid expense ID: ${expenseId}`)
    if (!before.needsReview) return

    const after: StoredExpense = { ...before, needsReview: false }
    tx.update(ref, { needsReview: false })
    logActivity(
      groupId,
      ActivityType.UPDATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: before.title,
        before: expenseSnapshot(before),
        after: expenseSnapshot(after),
      },
      tx,
    )
  })
}

/**
 * Marks an expense as deleted. It is left out of the expense list, balances
 * and stats, but kept with everything attached to it, and can be restored.
 */
export async function deleteExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  if (!isValidId(groupId) || !isValidId(expenseId))
    throw new Error(`Invalid expense ID: ${expenseId}`)
  await getDb().runTransaction(async (tx) => {
    const ref = expensesCollection(groupId).doc(expenseId)
    const before = readExpense(await tx.get(ref))
    if (!before || before.deletedAt !== null)
      throw new Error(`Invalid expense ID: ${expenseId}`)

    const after: StoredExpense = {
      ...before,
      deletedAt: new Date(),
      deletedById: participantId ?? null,
    }
    tx.update(ref, {
      deletedAt: after.deletedAt,
      deletedById: after.deletedById,
    })
    logActivity(
      groupId,
      ActivityType.DELETE_EXPENSE,
      {
        participantId,
        expenseId,
        data: before.title,
        before: expenseSnapshot(before),
        after: expenseSnapshot(after),
      },
      tx,
    )
  })
}

/** Brings a deleted expense back, as it was when it was deleted. */
export async function restoreExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  if (!isValidId(groupId) || !isValidId(expenseId))
    throw new Error(`No deleted expense with ID: ${expenseId}`)
  await getDb().runTransaction(async (tx) => {
    const ref = expensesCollection(groupId).doc(expenseId)
    const before = readExpense(await tx.get(ref))
    if (!before || before.deletedAt === null)
      throw new Error(`No deleted expense with ID: ${expenseId}`)

    const after: StoredExpense = {
      ...before,
      deletedAt: null,
      deletedById: null,
    }
    tx.update(ref, { deletedAt: null, deletedById: null })
    logActivity(
      groupId,
      ActivityType.RESTORE_EXPENSE,
      {
        participantId,
        expenseId,
        data: before.title,
        before: expenseSnapshot(before),
        after: expenseSnapshot(after),
      },
      tx,
    )
  })
}

/** The group's expenses that have not been deleted, as stored. */
async function readActiveExpenses(groupId: string): Promise<StoredExpense[]> {
  if (!isValidId(groupId)) return []
  const snapshot = await expensesCollection(groupId)
    .where('deletedAt', '==', null)
    .get()
  return snapshot.docs
    .map(readExpense)
    .filter((expense): expense is StoredExpense => expense !== null)
}

export async function getGroupExpensesParticipants(groupId: string) {
  const expenses = await readActiveExpenses(groupId)
  return Array.from(
    new Set([
      ...expenses.map((expense) => expense.paidById),
      ...expenses.flatMap((expense) =>
        activePaidFor(expense).map((row) => row.participantId),
      ),
    ]),
  )
}

export async function getCategories(): Promise<Category[]> {
  return CATEGORIES.map((category) => ({ ...category }))
}

/**
 * Newest first: by date, then by time of day (an expense with a time before
 * one without), then by when it was added.
 */
function byDateThenCreation(a: StoredExpense, b: StoredExpense) {
  return (
    b.expenseDate.getTime() - a.expenseDate.getTime() ||
    (b.expenseTime ?? '').localeCompare(a.expenseTime ?? '') ||
    b.createdAt.getTime() - a.createdAt.getTime()
  )
}

/**
 * The group's own categories, the most used first. The list starts empty and
 * grows as expenses name new ones.
 */
export async function getGroupCategoryNames(groupId: string) {
  if (!isValidId(groupId)) return []
  const expenses = await readActiveExpenses(groupId)
  const counts: Record<string, number> = {}
  for (const { categoryName } of expenses) {
    if (!categoryName) continue
    counts[categoryName] =
      (Object.hasOwn(counts, categoryName) ? counts[categoryName] : 0) + 1
  }
  return Object.keys(counts).sort(
    (a, b) => counts[b] - counts[a] || a.localeCompare(b),
  )
}

export async function getGroupExpenses(
  groupId: string,
  options?: { offset?: number; length?: number; filter?: string },
) {
  if (!isValidId(groupId)) return []
  // A group's expenses are read whole, then sorted, searched and paged here:
  // groups are small, and this needs no composite index.
  const [expenses, participants] = await Promise.all([
    readActiveExpenses(groupId),
    readParticipants(groupId),
  ])
  const participantById = new Map(
    participants.map((p) => [p.id, { id: p.id, name: p.name }]),
  )
  const participantOf = (id: string) =>
    participantById.get(id) ?? { id, name: '' }

  // Search matches the title or the notes (#601).
  const filter = options?.filter?.toLowerCase()
  const matching = filter
    ? expenses.filter(
        (expense) =>
          expense.title.toLowerCase().includes(filter) ||
          (expense.notes ?? '').toLowerCase().includes(filter),
      )
    : expenses

  const offset = options?.offset ?? 0
  const page = matching
    .sort(byDateThenCreation)
    .slice(
      offset,
      options?.length === undefined ? undefined : offset + options.length,
    )

  return page.map((expense) => ({
    amount: expense.amount,
    category: getCategoryById(expense.categoryId),
    categoryName: expense.categoryName,
    createdAt: expense.createdAt,
    expenseDate: expense.expenseDate,
    expenseTime: expense.expenseTime,
    id: expense.id,
    isReimbursement: expense.isReimbursement,
    originalAmount: expense.originalAmount,
    originalCurrency: expense.originalCurrency,
    paidBy: participantOf(expense.paidById),
    paidFor: activePaidFor(expense).map((row) => ({
      participant: participantOf(row.participantId),
      shares: row.shares,
    })),
    splitMode: expense.splitMode,
    title: expense.title,
    needsReview: expense.needsReview,
    _count: { documents: activeDocuments(expense).length },
  }))
}

export async function getGroupExpenseCount(groupId: string) {
  if (!isValidId(groupId)) return 0
  const snapshot = await expensesCollection(groupId)
    .where('deletedAt', '==', null)
    .count()
    .get()
  return snapshot.data().count
}

/** An expense of the group that has not been deleted, or null. */
export async function getExpense(groupId: string, expenseId: string) {
  if (!isValidId(groupId) || !isValidId(expenseId)) return null
  const expense = readExpense(
    await expensesCollection(groupId).doc(expenseId).get(),
  )
  if (!expense || expense.deletedAt !== null || expense.groupId !== groupId)
    return null
  const paidBySnapshot = await participantsCollection(groupId)
    .doc(expense.paidById)
    .get()
  const { position, ...paidBy } = readParticipant(groupId, paidBySnapshot)
  return {
    ...toExpense(expense),
    paidBy,
    paidFor: activePaidFor(expense),
    category: getCategoryById(expense.categoryId),
    documents: activeDocuments(expense),
  }
}

// ---------------------------------------------------------------------------
// Activities: the audit log. Only ever created, never changed or deleted.

type ActivityWithSnapshots = Activity & {
  before: AuditSnapshot | null
  after: AuditSnapshot | null
}

function readActivity(snapshot: DocumentSnapshot): ActivityWithSnapshots {
  const data = snapshot.data() ?? {}
  return {
    id: snapshot.id,
    groupId: data.groupId,
    time: toDate(data.time) ?? new Date(0),
    activityType: data.activityType,
    participantId: data.participantId ?? null,
    expenseId: data.expenseId ?? null,
    data: data.data ?? null,
    actorEmail: data.actorEmail ?? null,
    before: (data.before as AuditSnapshot | undefined) ?? null,
    after: (data.after as AuditSnapshot | undefined) ?? null,
  }
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  if (!isValidId(groupId)) return []
  let query = activitiesCollection(groupId).orderBy('time', 'desc')
  if (options?.offset) query = query.offset(options.offset)
  if (options?.length !== undefined) query = query.limit(options.length)
  const activities = (await query.get()).docs.map(readActivity)

  const expenseIds = Array.from(
    new Set(
      activities
        .map((activity) => activity.expenseId)
        .filter((id): id is string => id !== null && isValidId(id)),
    ),
  )
  // Deleted expenses included: their activities can still show them, and
  // offer to restore them.
  const expenses =
    expenseIds.length === 0
      ? []
      : (
          await getDb().getAll(
            ...expenseIds.map((id) => expensesCollection(groupId).doc(id)),
          )
        )
          .map(readExpense)
          .filter((expense): expense is StoredExpense => expense !== null)
          .map(({ id, title, deletedAt }) => ({ id, title, deletedAt }))

  return activities.map((activity) => ({
    ...activity,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

/**
 * Adds an entry to the group's audit log, written with the rest of the
 * transaction, or not at all. It is created once and never changed.
 */
export function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra: {
    participantId?: string | null
    expenseId?: string
    data?: string
    before?: AuditSnapshot | null
    after?: AuditSnapshot | null
  },
  tx: Transaction,
): ActivityWithSnapshots {
  // When access ties the request to a participant (their own code, or their
  // own Google account), the log names that participant, whatever the
  // browser said.
  const actor = currentActor()
  const activity: ActivityWithSnapshots = {
    id: randomId(),
    groupId,
    time: new Date(),
    activityType,
    participantId: actor?.participantId ?? extra.participantId ?? null,
    actorEmail: actor?.email ?? null,
    expenseId: extra.expenseId ?? null,
    data: extra.data ?? null,
    before: extra.before ?? null,
    after: extra.after ?? null,
  }
  tx.create(activitiesCollection(groupId).doc(activity.id), { ...activity })
  return activity
}

// ---------------------------------------------------------------------------
// Export

/**
 * Everything the group holds, for the CSV and JSON exports: the group, its
 * participants, its expenses, the deleted ones apart, and its full audit log.
 */
export async function getGroupExport(groupId: string) {
  if (!isValidId(groupId)) return null
  const [groupDocSnapshot, participants, expenseSnapshots, activitySnapshots] =
    await Promise.all([
      groupDoc(groupId).get(),
      readParticipants(groupId),
      expensesCollection(groupId).get(),
      activitiesCollection(groupId).orderBy('time', 'asc').get(),
    ])
  const group = readGroup(groupDocSnapshot)
  if (!group || !isVisible(group)) return null

  const expenses = expenseSnapshots.docs
    .map(readExpense)
    .filter((expense): expense is StoredExpense => expense !== null)
  const splitOf = (expense: StoredExpense) =>
    activePaidFor(expense).map(({ participantId, shares }) => ({
      participantId,
      shares,
    }))

  return {
    group,
    participants: sortParticipants(participants),
    expenses: expenses
      .filter((expense) => expense.deletedAt === null)
      .sort((a, b) => byDateThenCreation(b, a))
      .map((expense) => ({
        ...toExpense(expense),
        category: getCategoryById(expense.categoryId),
        paidFor: splitOf(expense),
      })),
    deletedExpenses: expenses
      .filter((expense) => expense.deletedAt !== null)
      .sort(
        (a, b) => (a.deletedAt?.getTime() ?? 0) - (b.deletedAt?.getTime() ?? 0),
      )
      .map((expense) => ({ ...toExpense(expense), paidFor: splitOf(expense) })),
    activities: activitySnapshots.docs.map(readActivity),
  }
}
