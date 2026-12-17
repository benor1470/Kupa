import { getActivities, getAllGroupParticipants } from '@/lib/api'
import { groupProcedure } from '@/trpc/init'
import { z } from 'zod'

export const listGroupActivitiesProcedure = groupProcedure
  .input(
    z.object({
      groupId: z.string().min(1).max(64),
      cursor: z.number().int().min(0).optional().default(0),
      limit: z.number().int().min(1).max(100).optional().default(5),
    }),
  )
  .query(async ({ input: { groupId, cursor, limit } }) => {
    const [activities, participants] = await Promise.all([
      getActivities(groupId, { offset: cursor, length: limit + 1 }),
      getAllGroupParticipants(groupId),
    ])
    return {
      activities: activities.slice(0, limit),
      participants,
      hasMore: !!activities[limit],
      nextCursor: cursor + limit,
    }
  })
