import { checkGroupAccess, grantCookieName } from '@/lib/access'
import { getSessionUser, SESSION_COOKIE } from '@/lib/auth/session'
import { cookies } from 'next/headers'

/** The access check for a page or route, from the request's cookies. */
export async function checkRequestGroupAccess(groupId: string) {
  const cookieStore = await cookies()
  const user = await getSessionUser(
    cookieStore.get(SESSION_COOKIE)?.value,
  ).catch(() => null)
  return checkGroupAccess(
    groupId,
    user,
    cookieStore.get(grantCookieName(groupId))?.value,
  )
}
