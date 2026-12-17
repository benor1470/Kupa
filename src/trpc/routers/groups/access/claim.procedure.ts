import { claimGroupAdmin } from '@/lib/access'
import { isSignInEnabled } from '@/lib/auth/config'
import { groupProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { logAccessChange } from './shared'

/** Lets a signed-in user become admin of a group that has none yet. */
export const claimGroupAdminProcedure = groupProcedure
  .input(z.object({ groupId: z.string().min(1) }))
  .mutation(async ({ input: { groupId }, ctx: { access, user } }) => {
    if (!isSignInEnabled() || !user)
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'SIGN_IN_REQUIRED' })
    if (!access.canClaim)
      throw new TRPCError({ code: 'FORBIDDEN', message: 'ALREADY_HAS_ADMIN' })
    await claimGroupAdmin(groupId, user.email, (tx, change) =>
      logAccessChange(groupId, tx, change),
    )
  })
