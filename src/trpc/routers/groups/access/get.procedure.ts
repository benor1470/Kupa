import { getAccessAdminView } from '@/lib/access'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'
import { requireAdmin } from './shared'

export const getGroupAccessProcedure = groupProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .query(async ({ input: { groupId }, ctx: { access } }) => {
    requireAdmin(access)
    return getAccessAdminView(groupId)
  })
