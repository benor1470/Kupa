import {
  getPushPublicKey,
  getPushSettings,
  savePushSubscription,
} from '@/lib/push'
import { PUSH_MODES } from '@/lib/push-recipients'
import { createTRPCRouter, groupProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

const endpointSchema = z.string().url().startsWith('https://').max(2000)

export const groupPushRouter = createTRPCRouter({
  publicKey: groupProcedure
    .input(z.object({ groupId: z.string().min(1) }))
    .query(async () => ({ publicKey: await getPushPublicKey() })),

  get: groupProcedure
    .input(z.object({ groupId: z.string().min(1), endpoint: endpointSchema }))
    .query(async ({ input: { groupId, endpoint } }) => ({
      settings: await getPushSettings(groupId, endpoint),
    })),

  save: groupProcedure
    .input(
      z.object({
        groupId: z.string().min(1),
        participantId: z.string().min(1),
        mode: z.enum(PUSH_MODES),
        subscription: z.object({
          endpoint: endpointSchema,
          keys: z.object({
            p256dh: z.string().min(1).max(200),
            auth: z.string().min(1).max(100),
          }),
        }),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Someone signed in as a participant gets that participant's news only.
      const linked = ctx.access.participantId
      if (linked && linked !== input.participantId)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'WRONG_PARTICIPANT' })
      await savePushSubscription(input.groupId, input)
      return { ok: true }
    }),
})
