import {
  ActivityType,
  Expense,
  Prisma,
  RecurrenceRule,
  RecurringExpenseLink,
} from '@/generated/prisma/client'
import { AuditSnapshot, toExpenseSnapshot, toGroupSnapshot } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { nextRecurringDate, usesAnchorDay } from '@/lib/recurrence'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'

// Re-exported for backwards compatibility with existing server-side importers.
export { randomId }

// Nothing in this file deletes a row (the database refuses it, see the
// append_only_audit migration). Expenses and participants are marked as
// deleted, split rows and documents as removed, recurring links as cancelled,
// and every change is logged with a full snapshot before and after it.

type Tx = Prisma.TransactionClient

/** Split rows and documents still attached to their expense. */
const activePaidFor = { where: { removedAt: null } } as const
const activeDocuments = { where: { removedAt: null } } as const
const activeParticipants = { where: { deletedAt: null } } as const

/**
 * Groups that can be seen. A group scheduled for deletion stays visible (and
 * can be restored) until its deletion date, then is hidden, but kept.
 */
function visibleGroupWhere(now = new Date()): Prisma.GroupWhereInput {
  return { OR: [{ deleteAt: null }, { deleteAt: { gt: now } }] }
}

async function readExpenseSnapshot(tx: Tx, expenseId: string) {
  const expense = await tx.expense.findUnique({
    where: { id: expenseId },
    include: { paidFor: activePaidFor, documents: activeDocuments },
  })
  return expense ? toExpenseSnapshot(expense) : null
}

async function readGroupSnapshot(tx: Tx, groupId: string) {
  const group = await tx.group.findUnique({
    where: { id: groupId },
    include: { participants: activeParticipants },
  })
  return group ? toGroupSnapshot(group) : null
}

export async function createGroup(groupFormValues: GroupFormValues) {
  return prisma.$transaction(async (tx) => {
    const group = await tx.group.create({
      data: {
        id: randomId(),
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          createMany: {
            data: groupFormValues.participants.map(({ name }) => ({
              id: randomId(),
              name,
            })),
          },
        },
      },
      include: { participants: true },
    })
    await logActivity(
      group.id,
      ActivityType.CREATE_GROUP,
      { after: toGroupSnapshot(group) },
      tx,
    )
    return group
  })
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

  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!group.participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }

  const isCreateRecurrence =
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE
  const recurringExpenseLinkPayload = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        id: expenseId,
        groupId,
        expenseDate: expenseFormValues.expenseDate,
        categoryId: expenseFormValues.category,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        recurringExpenseLink: {
          ...(isCreateRecurrence
            ? {
                create: recurringExpenseLinkPayload,
              }
            : {}),
        },
        paidFor: {
          createMany: {
            data: expenseFormValues.paidFor.map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          },
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          createMany: {
            data: expenseFormValues.documents.map((doc) => ({
              id: randomId(),
              url: doc.url,
              width: doc.width,
              height: doc.height,
            })),
          },
        },
        notes: expenseFormValues.notes,
      },
    })
    await logActivity(
      groupId,
      ActivityType.CREATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
        after: await readExpenseSnapshot(tx, expenseId),
      },
      tx,
    )
    return expense
  })
}

/**
 * Marks an expense as deleted. It is left out of the expense list, balances
 * and stats, but kept with everything attached to it, and can be restored.
 * A recurring series stops with it.
 */
export async function deleteExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  await prisma.$transaction(async (tx) => {
    const before = await readExpenseSnapshot(tx, expenseId)
    const now = new Date()
    const { count } = await tx.expense.updateMany({
      where: { id: expenseId, groupId, deletedAt: null },
      data: { deletedAt: now, deletedById: participantId ?? null },
    })
    if (count === 0) throw new Error(`Invalid expense ID: ${expenseId}`)

    await tx.recurringExpenseLink.updateMany({
      where: {
        currentFrameExpenseId: expenseId,
        nextExpenseCreatedAt: null,
        cancelledAt: null,
      },
      data: { cancelledAt: now },
    })

    await logActivity(
      groupId,
      ActivityType.DELETE_EXPENSE,
      {
        participantId,
        expenseId,
        data: before?.title,
        before,
        after: await readExpenseSnapshot(tx, expenseId),
      },
      tx,
    )
  })
}

/**
 * Brings a deleted expense back, as it was when it was deleted. Refused when
 * one of its participants has since been removed from the group.
 */
export async function restoreExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  await prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findFirst({
      where: { id: expenseId, groupId, deletedAt: { not: null } },
      include: { paidFor: activePaidFor },
    })
    if (!expense) throw new Error(`No deleted expense with ID: ${expenseId}`)

    const participantIds = Array.from(
      new Set([
        expense.paidById,
        ...expense.paidFor.map((p) => p.participantId),
      ]),
    )
    const activeCount = await tx.participant.count({
      where: { id: { in: participantIds }, groupId, deletedAt: null },
    })
    if (activeCount !== participantIds.length)
      throw new Error(
        'This expense involves a participant who was removed from the group',
      )

    const before = await readExpenseSnapshot(tx, expenseId)
    await tx.expense.update({
      where: { id: expenseId },
      data: { deletedAt: null, deletedById: null },
    })
    // Resume the series it was the current occurrence of, if any. Occurrences
    // that fell due while it was deleted are then created as usual.
    if (
      expense.recurrenceRule !== null &&
      expense.recurrenceRule !== RecurrenceRule.NONE
    ) {
      await tx.recurringExpenseLink.updateMany({
        where: {
          currentFrameExpenseId: expenseId,
          nextExpenseCreatedAt: null,
          cancelledAt: { not: null },
        },
        data: { cancelledAt: null },
      })
    }

    await logActivity(
      groupId,
      ActivityType.RESTORE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expense.title,
        before,
        after: await readExpenseSnapshot(tx, expenseId),
      },
      tx,
    )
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
  const scheduled = await prisma.$transaction(async (tx) => {
    const before = await readGroupSnapshot(tx, groupId)
    // A single conditional update, so that two concurrent requests cannot both
    // succeed, nor push the deletion date back.
    const { count } = await tx.group.updateMany({
      where: { id: groupId, name: groupName, deleteAt: null },
      data: {
        deleteAt: new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS),
      },
    })
    if (count === 0) return false

    await logActivity(
      groupId,
      ActivityType.SCHEDULE_GROUP_DELETION,
      { participantId, before, after: await readGroupSnapshot(tx, groupId) },
      tx,
    )
    return true
  })
  if (!scheduled) {
    const group = await getGroup(groupId)
    if (!group) throw new Error('Invalid group ID')
    if (group.deleteAt)
      throw new Error('Group is already scheduled for deletion')
    throw new Error('Group name does not match')
  }
}

export async function restoreGroup(groupId: string, participantId?: string) {
  await prisma.$transaction(async (tx) => {
    const before = await readGroupSnapshot(tx, groupId)
    // Once its deletion date has passed, the group is hidden: it can no longer
    // be restored from the app.
    const { count } = await tx.group.updateMany({
      where: { id: groupId, deleteAt: { gt: new Date() } },
      data: { deleteAt: null },
    })
    if (count === 0)
      throw new Error(
        'Group is not scheduled for deletion, or can no longer be restored',
      )

    await logActivity(
      groupId,
      ActivityType.RESTORE_GROUP,
      { participantId, before, after: await readGroupSnapshot(tx, groupId) },
      tx,
    )
  })
}

export async function getGroupExpensesParticipants(groupId: string) {
  const [payers, paidFor] = await Promise.all([
    prisma.expense.findMany({
      where: { groupId, deletedAt: null },
      distinct: ['paidById'],
      select: { paidById: true },
    }),
    prisma.expensePaidFor.findMany({
      where: { removedAt: null, expense: { groupId, deletedAt: null } },
      distinct: ['participantId'],
      select: { participantId: true },
    }),
  ])

  return Array.from(
    new Set([
      ...payers.map((expense) => expense.paidById),
      ...paidFor.map((row) => row.participantId),
    ]),
  )
}

export async function getGroups(groupIds: string[]) {
  return (
    await prisma.group.findMany({
      where: { id: { in: groupIds }, ...visibleGroupWhere() },
      include: { _count: { select: { participants: true } } },
    })
  ).map((group) => ({
    ...group,
    createdAt: group.createdAt.toISOString(),
  }))
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  participantId?: string,
) {
  const group = await getGroup(groupId)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)

  const existingExpense = await getExpense(groupId, expenseId)
  if (!existingExpense) throw new Error(`Invalid expense ID: ${expenseId}`)

  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!group.participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }

  const now = new Date()
  const isCancelRecurrenceExpenseLink =
    existingExpense.recurrenceRule !== RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule === RecurrenceRule.NONE &&
    // Cancel the existing RecurrenceExpenseLink only if it has not been acted upon yet
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null

  const expenseDateChanged =
    existingExpense.expenseDate.getUTCFullYear() !==
      expenseFormValues.expenseDate.getUTCFullYear() ||
    existingExpense.expenseDate.getUTCMonth() !==
      expenseFormValues.expenseDate.getUTCMonth() ||
    existingExpense.expenseDate.getUTCDate() !==
      expenseFormValues.expenseDate.getUTCDate()
  const isUpdateRecurrenceExpenseLink =
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    (existingExpense.recurrenceRule !== expenseFormValues.recurrenceRule ||
      expenseDateChanged)
  const isCreateRecurrenceExpenseLink =
    existingExpense.recurrenceRule === RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    // Create a new RecurrenceExpenseLink only if one does not already exist for the expense
    existingExpense.recurringExpenseLink === null

  const newRecurringExpenseLink = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  const updatedAnchorDay = usesAnchorDay(expenseFormValues.recurrenceRule)
    ? expenseFormValues.expenseDate.getUTCDate()
    : null
  const updatedRecurrenceExpenseLinkNextExpenseDate = nextRecurringDate(
    expenseFormValues.recurrenceRule,
    expenseFormValues.expenseDate,
    updatedAnchorDay,
  )

  const formParticipantIds = expenseFormValues.paidFor.map((p) => p.participant)
  const formDocumentIds = expenseFormValues.documents.map((doc) => doc.id)

  return prisma.$transaction(async (tx) => {
    const before = await readExpenseSnapshot(tx, expenseId)
    // Checked again inside the transaction: it may have been deleted since.
    if (before === null || before.deletedAt !== null)
      throw new Error(`Invalid expense ID: ${expenseId}`)

    const expense = await tx.expense.update({
      where: { id: expenseId },
      data: {
        expenseDate: expenseFormValues.expenseDate,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        categoryId: expenseFormValues.category,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        paidFor: {
          // A participant taken out of the split keeps its row, marked as
          // removed. One put back in gets the same row again.
          upsert: expenseFormValues.paidFor.map((paidFor) => ({
            where: {
              expenseId_participantId: {
                expenseId,
                participantId: paidFor.participant,
              },
            },
            create: {
              participantId: paidFor.participant,
              shares: paidFor.shares,
            },
            update: {
              shares: paidFor.shares,
              removedAt: null,
            },
          })),
          updateMany: {
            where: {
              participantId: { notIn: formParticipantIds },
              removedAt: null,
            },
            data: { removedAt: now },
          },
        },
        recurringExpenseLink: {
          ...(isCreateRecurrenceExpenseLink
            ? {
                create: newRecurringExpenseLink,
              }
            : {}),
          ...(isUpdateRecurrenceExpenseLink
            ? {
                update: {
                  nextExpenseDate: updatedRecurrenceExpenseLinkNextExpenseDate,
                  anchorDay: updatedAnchorDay,
                  // Turning recurrence back on resumes a cancelled series.
                  cancelledAt: null,
                },
              }
            : {}),
          ...(isCancelRecurrenceExpenseLink
            ? { update: { cancelledAt: now } }
            : {}),
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          connectOrCreate: expenseFormValues.documents.map((doc) => ({
            create: doc,
            where: { id: doc.id },
          })),
          // A document taken off the expense is kept, marked as removed.
          updateMany: [
            {
              where: { id: { notIn: formDocumentIds }, removedAt: null },
              data: { removedAt: now },
            },
            {
              where: { id: { in: formDocumentIds }, removedAt: { not: null } },
              data: { removedAt: null },
            },
          ],
        },
        notes: expenseFormValues.notes,
      },
    })

    await logActivity(
      groupId,
      ActivityType.UPDATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
        before,
        after: await readExpenseSnapshot(tx, expenseId),
      },
      tx,
    )
    return expense
  })
}

export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  participantId?: string,
) {
  const existingGroup = await getGroup(groupId)
  if (!existingGroup) throw new Error('Invalid group ID')

  const removedParticipantIds = existingGroup.participants
    .filter((p) => !groupFormValues.participants.some((p2) => p2.id === p.id))
    .map((p) => p.id)
  if (removedParticipantIds.length > 0) {
    const stillInvolved = await getGroupExpensesParticipants(groupId)
    if (removedParticipantIds.some((id) => stillInvolved.includes(id)))
      throw new Error(
        'A participant with expenses cannot be removed from the group',
      )
  }

  return prisma.$transaction(async (tx) => {
    const before = await readGroupSnapshot(tx, groupId)
    const group = await tx.group.update({
      where: { id: groupId },
      data: {
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          // A participant removed from the group is kept, marked as deleted.
          updateMany: [
            ...(removedParticipantIds.length > 0
              ? [
                  {
                    where: {
                      id: { in: removedParticipantIds },
                      deletedAt: null,
                    },
                    data: { deletedAt: new Date() },
                  },
                ]
              : []),
            ...groupFormValues.participants
              .filter((participant) => participant.id !== undefined)
              .map((participant) => ({
                where: { id: participant.id, deletedAt: null },
                data: {
                  name: participant.name,
                },
              })),
          ],
          createMany: {
            data: groupFormValues.participants
              .filter((participant) => participant.id === undefined)
              .map((participant) => ({
                id: randomId(),
                name: participant.name,
              })),
          },
        },
      },
    })
    await logActivity(
      groupId,
      ActivityType.UPDATE_GROUP,
      { participantId, before, after: await readGroupSnapshot(tx, groupId) },
      tx,
    )
    return group
  })
}

/** The group with its current participants, or null if it is hidden. */
export async function getGroup(groupId: string) {
  return prisma.group.findFirst({
    where: { id: groupId, ...visibleGroupWhere() },
    include: { participants: activeParticipants },
  })
}

export async function getCategories() {
  return prisma.category.findMany()
}

export async function getGroupExpenses(
  groupId: string,
  options?: { offset?: number; length?: number; filter?: string },
) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      amount: true,
      category: true,
      createdAt: true,
      expenseDate: true,
      id: true,
      isReimbursement: true,
      originalAmount: true,
      originalCurrency: true,
      paidBy: { select: { id: true, name: true } },
      paidFor: {
        ...activePaidFor,
        select: {
          participant: { select: { id: true, name: true } },
          shares: true,
        },
      },
      splitMode: true,
      recurrenceRule: true,
      title: true,
      _count: { select: { documents: activeDocuments } },
    },
    where: {
      groupId,
      deletedAt: null,
      // Search matches the title or the notes (#601).
      OR: options?.filter
        ? [
            { title: { contains: options.filter, mode: 'insensitive' } },
            { notes: { contains: options.filter, mode: 'insensitive' } },
          ]
        : undefined,
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    skip: options && options.offset,
    take: options && options.length,
  })
}

export async function getGroupExpenseCount(groupId: string) {
  return prisma.expense.count({ where: { groupId, deletedAt: null } })
}

/**
 * Returns the currently active recurring expenses of a group: the latest frame
 * of every ongoing recurring series. Each materialized frame keeps its own
 * `recurringExpenseLink`, but only the current frame's link is still "open"
 * (`nextExpenseCreatedAt` is null) — past frames have it set once their
 * successor is created (see `createRecurringExpenses`). Filtering on the open
 * link ensures a single subscription is counted only once. Used for recurring
 * stats (#508).
 */
export async function getActiveRecurringExpenses(groupId: string) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      id: true,
      title: true,
      amount: true,
      category: true,
      recurrenceRule: true,
      isReimbursement: true,
    },
    where: {
      groupId,
      deletedAt: null,
      isReimbursement: false,
      recurrenceRule: { not: RecurrenceRule.NONE },
      recurringExpenseLink: {
        is: { nextExpenseCreatedAt: null, cancelledAt: null },
      },
    },
    orderBy: { amount: 'desc' },
  })
}

/** An expense of the group that has not been deleted, or null. */
export async function getExpense(groupId: string, expenseId: string) {
  return prisma.expense.findFirst({
    where: { id: expenseId, groupId, deletedAt: null },
    include: {
      paidBy: true,
      paidFor: activePaidFor,
      category: true,
      documents: activeDocuments,
      recurringExpenseLink: true,
    },
  })
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  const activities = await prisma.activity.findMany({
    where: { groupId },
    orderBy: [{ time: 'desc' }],
    skip: options?.offset,
    take: options?.length,
  })

  const expenseIds = activities
    .map((activity) => activity.expenseId)
    .filter((id) => id !== null)
  // Deleted expenses included: their activities can still show them, and
  // offer to restore them.
  const expenses = await prisma.expense.findMany({
    where: {
      groupId,
      id: { in: expenseIds },
    },
    select: { id: true, title: true, deletedAt: true },
  })

  return activities.map((activity) => ({
    ...activity,
    before: activity.before as AuditSnapshot | null,
    after: activity.after as AuditSnapshot | null,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

/**
 * Every participant the group has ever had, including removed ones, so that
 * the activity log can name them.
 */
export async function getAllGroupParticipants(groupId: string) {
  return prisma.participant.findMany({
    where: { groupId },
    select: { id: true, name: true, deletedAt: true },
  })
}

export async function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra?: {
    participantId?: string | null
    expenseId?: string
    data?: string
    before?: AuditSnapshot | null
    after?: AuditSnapshot | null
  },
  tx: Tx = prisma,
) {
  const { before, after, ...rest } = extra ?? {}
  return tx.activity.create({
    data: {
      id: randomId(),
      groupId,
      activityType,
      ...rest,
      before: before ?? undefined,
      after: after ?? undefined,
    },
  })
}

async function createRecurringExpenses() {
  const localDate = new Date() // Current local date
  const utcDateFromLocal = new Date(
    Date.UTC(
      localDate.getUTCFullYear(),
      localDate.getUTCMonth(),
      localDate.getUTCDate(),
      // More precision beyond date is required to ensure that recurring Expenses are created within <most precises unit> of when expected
      localDate.getUTCHours(),
      localDate.getUTCMinutes(),
    ),
  )

  const recurringExpenseLinksWithExpensesToCreate =
    await prisma.recurringExpenseLink.findMany({
      where: {
        nextExpenseCreatedAt: null,
        cancelledAt: null,
        nextExpenseDate: {
          lte: utcDateFromLocal,
        },
        currentFrameExpense: { deletedAt: null },
      },
      include: {
        currentFrameExpense: {
          include: {
            paidBy: true,
            paidFor: activePaidFor,
            category: true,
            documents: activeDocuments,
          },
        },
      },
    })

  for (const recurringExpenseLink of recurringExpenseLinksWithExpensesToCreate) {
    let newExpenseDate = recurringExpenseLink.nextExpenseDate

    let currentExpenseRecord = recurringExpenseLink.currentFrameExpense
    let currentReccuringExpenseLinkId = recurringExpenseLink.id
    const anchorDay =
      recurringExpenseLink.anchorDay ??
      (usesAnchorDay(currentExpenseRecord.recurrenceRule)
        ? currentExpenseRecord.expenseDate.getUTCDate()
        : null)

    while (newExpenseDate < utcDateFromLocal) {
      const recurrenceRule = currentExpenseRecord.recurrenceRule

      if (recurrenceRule === null || recurrenceRule === RecurrenceRule.NONE)
        break

      const newExpenseId = randomId()
      const newRecurringExpenseLinkId = randomId()

      const newRecurringExpenseNextExpenseDate = nextRecurringDate(
        recurrenceRule,
        newExpenseDate,
        anchorDay,
      )

      const {
        category,
        paidBy,
        paidFor,
        documents,
        deletedAt,
        deletedById,
        ...destructeredCurrentExpenseRecord
      } = currentExpenseRecord

      // Use a transacton to ensure that the only one expense is created for the RecurringExpenseLink
      // just in case two clients are processing the same RecurringExpenseLink at the same time
      const newExpense = await prisma
        .$transaction(async (transaction) => {
          const newExpense = await transaction.expense.create({
            data: {
              ...destructeredCurrentExpenseRecord,
              categoryId: currentExpenseRecord.categoryId,
              paidById: currentExpenseRecord.paidById,
              paidFor: {
                createMany: {
                  data: currentExpenseRecord.paidFor.map((paidFor) => ({
                    participantId: paidFor.participantId,
                    shares: paidFor.shares,
                  })),
                },
              },
              documents: {
                createMany: {
                  data: currentExpenseRecord.documents.map(
                    (documentRecord) => ({
                      id: randomId(),
                      url: documentRecord.url,
                      width: documentRecord.width,
                      height: documentRecord.height,
                    }),
                  ),
                },
              },
              id: newExpenseId,
              expenseDate: newExpenseDate,
              recurringExpenseLink: {
                create: {
                  groupId: currentExpenseRecord.groupId,
                  id: newRecurringExpenseLinkId,
                  nextExpenseDate: newRecurringExpenseNextExpenseDate,
                  anchorDay,
                },
              },
            },
            // Ensure that the same information is available on the returned record that was created
            include: {
              paidFor: true,
              documents: true,
              category: true,
              paidBy: true,
            },
          })

          // Mark the RecurringExpenseLink as being "completed" since the new Expense was created
          // if an expense hasn't been created for this RecurringExpenseLink yet
          await transaction.recurringExpenseLink.update({
            where: {
              id: currentReccuringExpenseLinkId,
              nextExpenseCreatedAt: null,
              cancelledAt: null,
            },
            data: {
              nextExpenseCreatedAt: newExpense.createdAt,
              anchorDay,
            },
          })

          // Created by the app rather than a participant, hence no author.
          await logActivity(
            newExpense.groupId,
            ActivityType.CREATE_EXPENSE,
            {
              expenseId: newExpense.id,
              data: newExpense.title,
              after: toExpenseSnapshot(newExpense),
            },
            transaction,
          )

          return newExpense
        })
        .catch(() => {
          console.error(
            'Failed to created recurringExpense for expenseId: %s',
            currentExpenseRecord.id,
          )
          return null
        })

      // If the new expense failed to be created, break out of the while-loop
      if (newExpense === null) break

      // Set the values for the next iteration of the for-loop in case multiple recurring Expenses need to be created
      currentExpenseRecord = newExpense
      currentReccuringExpenseLinkId = newRecurringExpenseLinkId
      newExpenseDate = newRecurringExpenseNextExpenseDate
    }
  }
}

function createPayloadForNewRecurringExpenseLink(
  recurrenceRule: RecurrenceRule,
  priorDateToNextRecurrence: Date,
  groupId: String,
): RecurringExpenseLink {
  const anchorDay = usesAnchorDay(recurrenceRule)
    ? priorDateToNextRecurrence.getUTCDate()
    : null
  const nextExpenseDate = nextRecurringDate(
    recurrenceRule,
    priorDateToNextRecurrence,
    anchorDay,
  )

  const recurringExpenseLinkId = randomId()
  const recurringExpenseLinkPayload = {
    id: recurringExpenseLinkId,
    groupId: groupId,
    nextExpenseDate: nextExpenseDate,
    anchorDay,
  }

  return recurringExpenseLinkPayload as RecurringExpenseLink
}
