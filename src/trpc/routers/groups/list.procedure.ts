import { checkGroupAccess } from '@/lib/access'
import { getGroups } from '@/lib/api'
import { MAX_GROUPS_PER_QUERY } from '@/lib/group-query-limits'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const listGroupsProcedure = baseProcedure
  .input(
    z.object({
      groupIds: z.array(z.string().min(1).max(64)).max(MAX_GROUPS_PER_QUERY),
    }),
  )
  .query(async ({ input: { groupIds }, ctx }) => {
    const found = await getGroups(groupIds)
    const access = await Promise.all(
      found.map((group) =>
        checkGroupAccess(group.id, ctx.user, ctx.grantToken(group.id)),
      ),
    )
    // A group this device can't open yet is still there: it is listed apart,
    // without its details, so the device keeps it in its list.
    return {
      groups: found.filter((_, index) => access[index].allowed),
      lockedGroupIds: found
        .filter((_, index) => !access[index].allowed)
        .map((group) => group.id),
    }
  })
