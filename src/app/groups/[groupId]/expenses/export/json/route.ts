import { checkRequestGroupAccess } from '@/lib/access-request'
import { getGroupExport } from '@/lib/api'
import { create as contentDisposition } from 'content-disposition'
import { NextResponse } from 'next/server'

export async function GET(
  req: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const { groupId } = await params
  if (!(await checkRequestGroupAccess(groupId)).allowed)
    return NextResponse.json({ error: 'Access required' }, { status: 403 })
  const data = await getGroupExport(groupId)
  if (!data)
    return NextResponse.json({ error: 'Invalid group ID' }, { status: 404 })

  const { group, participants, expenses, deletedExpenses, activities } = data
  const exported = {
    id: group.id,
    name: group.name,
    information: group.information,
    currency: group.currency,
    currencyCode: group.currencyCode,
    expenses: expenses.map((expense) => ({
      id: expense.id,
      createdAt: expense.createdAt,
      expenseDate: expense.expenseDate,
      expenseTime: expense.expenseTime,
      title: expense.title,
      categoryName: expense.categoryName,
      needsReview: expense.needsReview,
      category: expense.category && {
        grouping: expense.category.grouping,
        name: expense.category.name,
      },
      amount: expense.amount,
      originalAmount: expense.originalAmount,
      originalCurrency: expense.originalCurrency,
      conversionRate: expense.conversionRate,
      paidById: expense.paidById,
      paidFor: expense.paidFor,
      isReimbursement: expense.isReimbursement,
      splitMode: expense.splitMode,
      notes: expense.notes,
    })),
    participants: participants.map(({ id, name, deletedAt }) => ({
      id,
      name,
      deletedAt,
    })),
    activities,
    // Kept for the audit trail: the deleted expenses, as they were when
    // deleted. Their full history is in the activities' before and after
    // snapshots.
    deletedExpenses: deletedExpenses.map((expense) => ({
      id: expense.id,
      createdAt: expense.createdAt,
      deletedAt: expense.deletedAt,
      deletedById: expense.deletedById,
      expenseDate: expense.expenseDate,
      title: expense.title,
      amount: expense.amount,
      originalAmount: expense.originalAmount,
      originalCurrency: expense.originalCurrency,
      conversionRate: expense.conversionRate,
      paidById: expense.paidById,
      paidFor: expense.paidFor,
      isReimbursement: expense.isReimbursement,
      splitMode: expense.splitMode,
      notes: expense.notes,
    })),
  }

  const date = new Date().toISOString().split('T')[0]
  const filename = `Kupa Export - ${date}`
  return NextResponse.json(exported, {
    headers: {
      'content-type': 'application/json',
      'content-disposition': contentDisposition(`${filename}.json`),
    },
  })
}
