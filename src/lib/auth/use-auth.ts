'use client'

import type { FirebaseWebConfig } from '@/lib/auth/config'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

export type AuthState = {
  enabled: boolean
  firebase: FirebaseWebConfig | null
  user: { uid: string; email: string; name: string | null } | null
}

const AUTH_QUERY_KEY = ['auth', 'session']

/** A failed sign-in, with a short code that says why (shown to the user). */
export class SignInError extends Error {
  constructor(readonly code: string) {
    super(`Sign-in failed: ${code}`)
  }
}

/** Codes for a sign-in the user stopped themselves: nothing to report. */
const CANCELLED_CODES = new Set([
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/user-cancelled',
])

export function isSignInCancelled(error: unknown) {
  return error instanceof SignInError && CANCELLED_CODES.has(error.code)
}

function firebaseErrorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (typeof code === 'string') return code
  }
  return 'unknown'
}

async function fetchAuthState(): Promise<AuthState> {
  const response = await fetch('/api/auth/session', { cache: 'no-store' })
  if (!response.ok) return { enabled: false, firebase: null, user: null }
  return (await response.json()) as AuthState
}

/**
 * Signs in with Google through Firebase, in a popup, then trades the ID token
 * for this site's own session cookie. Firebase itself keeps no sign-in.
 */
async function signInWithGoogle(config: FirebaseWebConfig) {
  const [{ initializeApp, getApps }, auth] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ])
  const app = getApps()[0] ?? initializeApp(config)
  const firebaseAuth = auth.getAuth(app)
  await auth.setPersistence(firebaseAuth, auth.inMemoryPersistence)
  const provider = new auth.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  let idToken: string
  try {
    const credential = await auth.signInWithPopup(firebaseAuth, provider)
    idToken = await credential.user.getIdToken()
    await auth.signOut(firebaseAuth)
  } catch (error) {
    console.error('Google sign-in failed', error)
    throw new SignInError(firebaseErrorCode(error))
  }

  const response = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: unknown
    } | null
    const reason = typeof body?.error === 'string' ? `: ${body.error}` : ''
    throw new SignInError(`server ${response.status}${reason}`)
  }
}

export function useAuth() {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: AUTH_QUERY_KEY,
    queryFn: fetchAuthState,
    staleTime: 5 * 60 * 1000,
  })
  const [busy, setBusy] = useState(false)

  const refreshAll = useCallback(async () => {
    // Access to groups depends on who is signed in: ask again for everything.
    await queryClient.invalidateQueries()
  }, [queryClient])

  const signIn = useCallback(async () => {
    if (!data?.firebase) return
    setBusy(true)
    try {
      await signInWithGoogle(data.firebase)
      await refreshAll()
    } finally {
      setBusy(false)
    }
  }, [data?.firebase, refreshAll])

  const signOut = useCallback(async () => {
    setBusy(true)
    try {
      await fetch('/api/auth/session', { method: 'DELETE' })
      await refreshAll()
    } finally {
      setBusy(false)
    }
  }, [refreshAll])

  return {
    enabled: data?.enabled ?? false,
    user: data?.user ?? null,
    isLoading,
    busy,
    signIn,
    signOut,
  }
}
