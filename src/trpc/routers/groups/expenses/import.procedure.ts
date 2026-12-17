import { importExpenses } from '@/lib/api'
import { MAX_IMPORT_LINES } from '@/lib/import-text'
import { groupAdminProcedure } from '@/trpc/init'
import { z } from 'zod'

/** Adds a pasted list of expenses at once. Only for the group's admins. */
export const importGroupExpensesProcedure = groupAdminProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      importId: z.string().regex(/^[A-Za-z0-9_-]{21}$/),
      expenseDate: z.coerce.date(),
      needsReview: z.boolean(),
      notes: z.string().max(500).optional(),
      participantId: z.string().optional(),
      items: z
        .array(
          z.object({
            title: z.string().trim().min(2).max(200),
            amount: z
              .number()
              .int()
              .refine((amount) => amount !== 0)
              .refine((amount) => Math.abs(amount) <= 10_000_000_00),
            payerName: z.string().trim().min(1).max(50),
          }),
        )
        .min(1)
        .max(MAX_IMPORT_LINES),
    }),
  )
  .mutation(async ({ input: { groupId, participantId, ...input } }) =>
    importExpenses(groupId, input, participantId),
  )
