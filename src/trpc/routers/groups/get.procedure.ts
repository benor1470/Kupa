import { getGroup } from '@/lib/api'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

export const getGroupProcedure = groupProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ input: { groupId }, ctx: { access } }) => {
    const group = await getGroup(groupId)
    return {
      group,
      access: {
        mode: access.mode,
        isAdmin: access.isAdmin,
        canClaim: access.canClaim,
        /** Set when this device or account acts as one participant. */
        participantId: access.participantId,
      },
    }
  })
