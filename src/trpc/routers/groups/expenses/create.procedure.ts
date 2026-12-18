import { createExpense } from '@/lib/api'
import { notifyNewExpense } from '@/lib/push'
import { expenseFormSchema } from '@/lib/schemas'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

export const createGroupExpenseProcedure = groupProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      expenseFormValues: expenseFormSchema,
      participantId: z.string().optional(),
      // Minted by the form with `randomId()` (a 21-character nanoid) so the
      // split it previews is the one the saved expense gets. Optional so
      // other callers keep getting a server-minted id.
      expenseId: z
        .string()
        .regex(/^[A-Za-z0-9_-]{21}$/)
        .optional(),
    }),
  )
  .mutation(
    async ({
      ctx,
      input: { groupId, expenseFormValues, participantId, expenseId },
    }) => {
      const expense = await createExpense(
        expenseFormValues,
        groupId,
        participantId,
        expenseId,
      )
      await notifyNewExpense(groupId, {
        id: expense.id,
        title: expenseFormValues.title,
        amount: expenseFormValues.amount,
        isReimbursement: expenseFormValues.isReimbursement,
        paidById: expenseFormValues.paidBy,
        paidForIds: expenseFormValues.paidFor.map((p) => p.participant),
        actorId: ctx.access.participantId ?? participantId ?? null,
      })
      return { expenseId: expense.id }
    },
  )
