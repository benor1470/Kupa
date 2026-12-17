import { getFirebaseWebConfig } from '@/lib/auth/config'
import { createRemoteJWKSet, jwtVerify } from 'jose'

/** Someone who signed in with Google. Their email is verified by Google. */
export type SignedInUser = {
  uid: string
  email: string
  name: string | null
}

// The keys Firebase Authentication signs its ID tokens with.
const FIREBASE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
)
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null

type Verifier = (idToken: string) => Promise<SignedInUser>
let verifierForTests: Verifier | null = null

/** Replaces the check of Google's signature, in tests only. */
export function setIdTokenVerifierForTests(verifier: Verifier | null) {
  verifierForTests = verifier
}

/**
 * Checks a Firebase ID token the browser got by signing in with Google: its
 * signature, project, issuer and age. Only a verified email is accepted, as it
 * is what names admins and participants.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
): Promise<SignedInUser> {
  if (verifierForTests) return verifierForTests(idToken)

  const config = getFirebaseWebConfig()
  if (!config) throw new Error('Sign-in is not enabled')
  jwks ??= createRemoteJWKSet(FIREBASE_JWKS_URL)
  const { payload } = await jwtVerify(idToken, jwks, {
    algorithms: ['RS256'],
    issuer: `https://securetoken.google.com/${config.projectId}`,
    audience: config.projectId,
    // A token is good for an hour, and is exchanged right after sign-in.
    maxTokenAge: '1h',
  })
  if (typeof payload.sub !== 'string' || payload.sub.length === 0)
    throw new Error('The token names no user')
  if (payload.email_verified !== true || typeof payload.email !== 'string')
    throw new Error('A verified email address is required')
  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name : null,
  }
}
