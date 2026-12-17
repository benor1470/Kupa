import { getGroupCategoryNames } from '@/lib/api'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

/** The categories the group made up itself, the most used first. */
export const groupCategoryNamesProcedure = groupProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ input: { groupId } }) => ({
    categoryNames: await getGroupCategoryNames(groupId),
  }))
