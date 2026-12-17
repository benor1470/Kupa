import { SignedInUser } from '@/lib/auth/id-token'
import { hashToken, newToken } from '@/lib/auth/tokens'
import { sessionsCollection, toDate } from '@/lib/firestore'

export const SESSION_COOKIE = 'spliit_session'
export const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60

/**
 * Starts a session for someone who signed in. The browser keeps the token in
 * an HTTP-only cookie; the database keeps only its hash, so a copy of the
 * database cannot be used to sign in.
 */
export async function createSession(user: SignedInUser) {
  const token = newToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000)
  await sessionsCollection().doc(hashToken(token)).create({
    uid: user.uid,
    email: user.email,
    name: user.name,
    createdAt: now,
    expiresAt,
    endedAt: null,
  })
  return { token, expiresAt }
}

/** Who the session belongs to, or null if it has expired or was ended. */
export async function getSessionUser(
  token: string | null | undefined,
): Promise<SignedInUser | null> {
  if (!token || token.length > 200) return null
  const snapshot = await sessionsCollection().doc(hashToken(token)).get()
  const data = snapshot.data()
  if (!snapshot.exists || !data) return null
  const expiresAt = toDate(data.expiresAt)
  if (data.endedAt || !expiresAt || expiresAt <= new Date()) return null
  return { uid: data.uid, email: data.email, name: data.name ?? null }
}

/** Ends a session when its owner signs out. The session is kept, as ended. */
export async function endSession(token: string | null | undefined) {
  if (!token || token.length > 200) return
  const ref = sessionsCollection().doc(hashToken(token))
  const snapshot = await ref.get()
  if (snapshot.exists && !snapshot.data()?.endedAt)
    await ref.update({ endedAt: new Date() })
}
