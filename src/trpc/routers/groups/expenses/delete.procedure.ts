import { deleteExpense } from '@/lib/api'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

export const deleteGroupExpenseProcedure = groupProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      participantId: z.string().optional(),
    }),
  )
  .mutation(async ({ input: { expenseId, groupId, participantId } }) => {
    await deleteExpense(groupId, expenseId, participantId)
    return {}
  })
