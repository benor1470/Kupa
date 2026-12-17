import { getFirebaseWebConfig } from '@/lib/auth/config'
import { verifyFirebaseIdToken } from '@/lib/auth/id-token'
import {
  createSession,
  endSession,
  getSessionUser,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from '@/lib/auth/session'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
}

/** Whether sign-in is on, how to sign in, and who is signed in. */
export async function GET() {
  const firebase = getFirebaseWebConfig()
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  const user = firebase ? await getSessionUser(token).catch(() => null) : null
  return NextResponse.json(
    { enabled: firebase !== null, firebase, user },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/** Signs in: trades a Google ID token from Firebase for a session cookie. */
export async function POST(req: Request) {
  if (!getFirebaseWebConfig())
    return NextResponse.json({ error: 'Sign-in is off' }, { status: 404 })
  const body = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null
  const idToken = typeof body?.idToken === 'string' ? body.idToken : null
  if (!idToken || idToken.length > 8000)
    return NextResponse.json({ error: 'Missing token' }, { status: 400 })

  let user
  try {
    user = await verifyFirebaseIdToken(idToken)
  } catch (error) {
    console.error('Sign-in token refused', error)
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 })
  }
  let token
  try {
    ;({ token } = await createSession(user))
  } catch (error) {
    console.error('Could not save the session', error)
    return NextResponse.json({ error: 'Session not saved' }, { status: 500 })
  }
  const response = NextResponse.json({ user })
  response.cookies.set(SESSION_COOKIE, token, {
    ...cookieOptions,
    maxAge: SESSION_MAX_AGE_SECONDS,
  })
  return response
}

/** Signs out. The session is kept on record, as ended. */
export async function DELETE() {
  await endSession((await cookies()).get(SESSION_COOKIE)?.value)
  const response = NextResponse.json({ ok: true })
  response.cookies.set(SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  return response
}
