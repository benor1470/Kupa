import { importExpenses } from '@/lib/api'
import { MAX_IMPORT_LINES } from '@/lib/import-text'
import { EXPENSE_NOTES_MAX } from '@/lib/schemas'
import { groupAdminProcedure } from '@/trpc/init'
import { z } from 'zod'

const amount = z
  .number()
  .int()
  .refine((value) => value !== 0)
  .refine((value) => Math.abs(value) <= 10_000_000_00)

/** Adds a pasted list of expenses at once. Only for the group's admins. */
export const importGroupExpensesProcedure = groupAdminProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      importId: z.string().regex(/^[A-Za-z0-9_-]{21}$/),
      participantId: z.string().optional(),
      items: z
        .array(
          z.object({
            title: z.string().trim().min(2).max(200),
            amount,
            payerName: z.string().trim().min(1).max(50),
            expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            expenseTime: z
              .string()
              .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
              .nullable(),
            originalAmount: amount.nullable(),
            originalCurrency: z.string().length(3).nullable(),
            conversionRate: z
              .string()
              .regex(/^\d+(\.\d+)?$/)
              .refine((value) => Number(value) > 0)
              .nullable(),
            splitMode: z.enum([
              'EVENLY',
              'BY_SHARES',
              'BY_PERCENTAGE',
              'BY_AMOUNT',
            ]),
            paidFor: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(50),
                  shares: z.number().int().positive(),
                }),
              )
              .min(1)
              .max(100)
              .nullable(),
            categoryName: z.string().trim().max(50).nullable(),
            notes: z.string().max(EXPENSE_NOTES_MAX).nullable(),
            isReimbursement: z.boolean(),
            needsReview: z.boolean(),
          }),
        )
        .min(1)
        .max(MAX_IMPORT_LINES),
    }),
  )
  .mutation(async ({ input: { groupId, participantId, ...input } }) =>
    importExpenses(groupId, input, participantId),
  )
