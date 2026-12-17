import { markExpenseReviewed } from '@/lib/api'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

export const markReviewedGroupExpenseProcedure = groupProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      participantId: z.string().optional(),
    }),
  )
  .mutation(async ({ input: { expenseId, groupId, participantId } }) => {
    await markExpenseReviewed(groupId, expenseId, participantId)
    return {}
  })
