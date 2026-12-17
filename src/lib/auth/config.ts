import { env } from '@/lib/env'

/** What the browser needs to sign in with Google through Firebase. */
export type FirebaseWebConfig = {
  apiKey: string
  authDomain: string
  projectId: string
}

/**
 * The Firebase configuration, or null when sign-in is off. It is read at
 * runtime, so one image can serve any project. None of it is secret: Firebase
 * web API keys only identify the project.
 */
export function getFirebaseWebConfig(): FirebaseWebConfig | null {
  const apiKey = env.FIREBASE_API_KEY
  const projectId = env.FIREBASE_PROJECT_ID ?? env.FIRESTORE_PROJECT_ID
  if (!apiKey || !projectId) return null
  return {
    apiKey,
    projectId,
    authDomain: env.FIREBASE_AUTH_DOMAIN ?? `${projectId}.firebaseapp.com`,
  }
}

export function isSignInEnabled() {
  return getFirebaseWebConfig() !== null
}
