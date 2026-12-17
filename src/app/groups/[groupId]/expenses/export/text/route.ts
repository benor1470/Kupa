import { checkRequestGroupAccess } from '@/lib/access-request'
import { getGroupExport } from '@/lib/api'
import {
  FORMAT_HELP,
  formatExpenseLine,
  ImportSplitMode,
} from '@/lib/import-text'
import { create as contentDisposition } from 'content-disposition'
import { NextResponse } from 'next/server'

/**
 * The group's expenses in Kupa's text format, newest first: the same format
 * the import screen reads, so the file can be imported again as it is.
 */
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

  const { group, participants, expenses } = data
  const nameOf = (id: string) =>
    participants.find((participant) => participant.id === id)?.name ?? id
  const everyone = participants.filter((p) => p.deletedAt === null)
  const options = { groupCurrencyCode: group.currencyCode }

  const lines = [...expenses].reverse().map((expense) =>
    formatExpenseLine(
      {
        date: expense.expenseDate.toISOString().slice(0, 10),
        time: expense.expenseTime,
        title: expense.title,
        amount: expense.amount,
        originalAmount: expense.originalAmount,
        originalCurrency: expense.originalCurrency,
        conversionRate: expense.conversionRate?.toString() ?? null,
        payerName: nameOf(expense.paidById),
        splitMode: expense.splitMode as ImportSplitMode,
        paidFor: expense.paidFor.map(({ participantId, shares }) => ({
          name: nameOf(participantId),
          shares,
        })),
        forEveryone:
          expense.paidFor.length === everyone.length &&
          everyone.every((p) =>
            expense.paidFor.some((row) => row.participantId === p.id),
          ),
        categoryName: expense.categoryName,
        notes: expense.notes,
        isReimbursement: expense.isReimbursement,
        needsReview: expense.needsReview,
      },
      options,
    ),
  )

  const text = [
    `# ${group.name.replace(/\r?\n/g, ' ')} (${group.currencyCode ?? group.currency})`,
    ...FORMAT_HELP,
    '',
    ...lines,
    '',
  ].join('\n')

  const date = new Date().toISOString().split('T')[0]
  return new NextResponse(text, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': contentDisposition(`Kupa Export - ${date}.txt`),
    },
  })
}
