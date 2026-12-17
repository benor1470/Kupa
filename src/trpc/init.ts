import { checkGroupAccess, grantCookieName, GroupAccess } from '@/lib/access'
import { runAsActor } from '@/lib/auth/actor'
import { SignedInUser } from '@/lib/auth/id-token'
import { getSessionUser, SESSION_COOKIE } from '@/lib/auth/session'
import { initTRPC, TRPCError } from '@trpc/server'
import Decimal from 'decimal.js'
import { cookies } from 'next/headers'
import { cache } from 'react'
import superjson from 'superjson'

superjson.registerCustom<Decimal, string>(
  {
    isApplicable: (v): v is Decimal => Decimal.isDecimal(v),
    serialize: (v) => v.toJSON(),
    deserialize: (v) => new Decimal(v),
  },
  'decimal.js',
)

/** Who is asking: the signed-in user, if any, and the device's cookies. */
export const createTRPCContext = cache(async () => {
  const cookieStore = await cookies()
  const user: SignedInUser | null = await getSessionUser(
    cookieStore.get(SESSION_COOKIE)?.value,
  ).catch(() => null)
  return {
    user,
    grantToken: (groupId: string) =>
      cookieStore.get(grantCookieName(groupId))?.value ?? null,
  }
})

type Context = Awaited<ReturnType<typeof createTRPCContext>>

// Avoid exporting the entire t-object
// since it's not very descriptive.
// For instance, the use of a t variable
// is common in i18n libraries.
const t = initTRPC.context<Context>().create({
  /**
   * @see https://trpc.io/docs/server/data-transformers
   */
  transformer: superjson,
})

// Base router and procedure helpers
export const createTRPCRouter = t.router

/**
 * Runs every procedure with the signed-in user as the actor, so the audit log
 * can name the account that acted.
 */
export const baseProcedure = t.procedure.use(({ ctx, next }) =>
  runAsActor(
    {
      uid: ctx.user?.uid ?? null,
      email: ctx.user?.email ?? null,
      participantId: null,
    },
    () => next(),
  ),
)

/** Thrown when a group needs a code or a sign-in before it can be used. */
export const ACCESS_REQUIRED = 'ACCESS_REQUIRED'

function accessDenied(access: GroupAccess) {
  return new TRPCError({
    code: 'FORBIDDEN',
    message: `${ACCESS_REQUIRED}:${access.mode}`,
  })
}

/**
 * For procedures that take a groupId: checks that the request may use the
 * group, and ties the audit log to the participant that access names.
 */
export const groupProcedure = t.procedure.use(
  async ({ ctx, next, getRawInput }) => {
    const input = (await getRawInput()) as { groupId?: unknown } | undefined
    const groupId = typeof input?.groupId === 'string' ? input.groupId : ''
    const access = await checkGroupAccess(
      groupId,
      ctx.user,
      ctx.grantToken(groupId),
    )
    if (!access.allowed) throw accessDenied(access)
    return runAsActor(
      {
        uid: ctx.user?.uid ?? null,
        email: ctx.user?.email ?? null,
        participantId: access.participantId,
      },
      () => next({ ctx: { ...ctx, access } }),
    )
  },
)

/**
 * For changes only a group's admin may make. A group with no admin yet (made
 * before sign-in existed, or with sign-in off) stays open to anyone with
 * access, as it was.
 */
export const groupAdminProcedure = groupProcedure.use(({ ctx, next }) => {
  if (!ctx.access.isAdmin && !ctx.access.canClaim)
    throw new TRPCError({ code: 'FORBIDDEN', message: 'ADMIN_REQUIRED' })
  return next()
})
