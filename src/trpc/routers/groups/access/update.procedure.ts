import { ACCESS_MODES, updateAccessSettings } from '@/lib/access'
import { groupProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { logAccessChange, requireAdmin } from './shared'

const email = z.string().trim().toLowerCase().email().max(254)

export const updateGroupAccessProcedure = groupProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      mode: z.enum(ACCESS_MODES as [string, ...string[]]),
      admins: z.array(email).min(1).max(20),
      participantEmails: z.record(
        z.string().min(1).max(64),
        email.or(z.literal('')),
      ),
    }),
  )
  .mutation(async ({ input, ctx: { access, user } }) => {
    requireAdmin(access)
    // An admin can't take away their own access by mistake.
    if (user && !input.admins.includes(user.email.toLowerCase()))
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'CANNOT_REMOVE_SELF',
      })
    await updateAccessSettings(
      input.groupId,
      {
        mode: input.mode as (typeof ACCESS_MODES)[number],
        admins: input.admins,
        participantEmails: Object.fromEntries(
          Object.entries(input.participantEmails).filter(([, e]) => e),
        ),
      },
      (tx, change) => logAccessChange(input.groupId, tx, change),
    )
  })
