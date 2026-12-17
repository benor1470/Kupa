import { prisma } from '@/lib/prisma'
import { create as contentDisposition } from 'content-disposition'
import { NextResponse } from 'next/server'

export async function GET(
  req: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const { groupId } = await params
  const group = await prisma.group.findFirst({
    where: {
      id: groupId,
      OR: [{ deleteAt: null }, { deleteAt: { gt: new Date() } }],
    },
    select: {
      id: true,
      name: true,
      information: true,
      currency: true,
      currencyCode: true,
      expenses: {
        where: { deletedAt: null },
        select: {
          id: true,
          createdAt: true,
          expenseDate: true,
          title: true,
          category: { select: { grouping: true, name: true } },
          amount: true,
          originalAmount: true,
          originalCurrency: true,
          conversionRate: true,
          paidById: true,
          paidFor: {
            where: { removedAt: null },
            select: { participantId: true, shares: true },
          },
          isReimbursement: true,
          splitMode: true,
          recurrenceRule: true,
          notes: true,
        },
        orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }],
      },
      participants: { select: { id: true, name: true, deletedAt: true } },
      activities: {
        select: {
          id: true,
          time: true,
          activityType: true,
          participantId: true,
          expenseId: true,
          data: true,
          before: true,
          after: true,
        },
        orderBy: { time: 'asc' },
      },
    },
  })
  if (!group)
    return NextResponse.json({ error: 'Invalid group ID' }, { status: 404 })

  // Kept for the audit trail: the deleted expenses, as they were when deleted.
  // Their full history is in the activities' before and after snapshots.
  const deletedExpenses = await prisma.expense.findMany({
    where: { groupId, deletedAt: { not: null } },
    select: {
      id: true,
      createdAt: true,
      deletedAt: true,
      deletedById: true,
      expenseDate: true,
      title: true,
      amount: true,
      originalAmount: true,
      originalCurrency: true,
      conversionRate: true,
      paidById: true,
      paidFor: {
        where: { removedAt: null },
        select: { participantId: true, shares: true },
      },
      isReimbursement: true,
      splitMode: true,
      notes: true,
    },
    orderBy: { deletedAt: 'asc' },
  })

  const date = new Date().toISOString().split('T')[0]
  const filename = `Spliit Export - ${date}`
  return NextResponse.json(
    { ...group, deletedExpenses },
    {
      headers: {
        'content-type': 'application/json',
        'content-disposition': contentDisposition(`${filename}.json`),
      },
    },
  )
}
