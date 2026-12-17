import { rotateAccessCode } from '@/lib/access'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'
import { logAccessChange, requireAdmin } from './shared'

export const rotateAccessCodeProcedure = groupProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      /** The participant whose code changes, or none for the group's code. */
      participantId: z.string().min(1).max(64).nullable(),
    }),
  )
  .mutation(async ({ input: { groupId, participantId }, ctx: { access } }) => {
    requireAdmin(access)
    await rotateAccessCode(groupId, participantId, (tx) =>
      logAccessChange(groupId, tx, {
        rotatedCodeFor: participantId ?? 'group',
      }),
    )
  })
