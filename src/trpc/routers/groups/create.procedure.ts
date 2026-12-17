import { createGroup } from '@/lib/api'
import { isSignInEnabled } from '@/lib/auth/config'
import { groupFormSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

export const createGroupProcedure = baseProcedure
  .input(
    z.object({
      groupFormValues: groupFormSchema,
    }),
  )
  .mutation(async ({ input: { groupFormValues }, ctx }) => {
    // With sign-in on, every group has an admin: whoever created it.
    if (isSignInEnabled() && !ctx.user)
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'SIGN_IN_REQUIRED' })
    const group = await createGroup(groupFormValues)
    return { groupId: group.id }
  })
