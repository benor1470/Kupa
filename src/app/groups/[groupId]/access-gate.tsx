'use client'

import { SignInWithGoogleButton } from '@/components/auth/auth-button'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/lib/auth/use-auth'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, Lock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

/** What a group that can't be opened yet asks for, by its mode. */
export function AccessGate({
  groupId,
  mode,
}: {
  groupId: string
  mode: string
}) {
  const t = useTranslations('Access.Gate')
  const { user, signOut } = useAuth()
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)

  const needsCode = mode === 'GROUP_CODE' || mode === 'PARTICIPANT_CODE'

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setWrong(false)
    try {
      const response = await fetch(`/api/groups/${groupId}/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      if (!response.ok) {
        setWrong(true)
        return
      }
      if (typeof window !== 'undefined') {
        const { participantId } = (await response.json()) as {
          participantId: string | null
        }
        // A personal code says who this is: remember it as the active user.
        if (participantId)
          localStorage.setItem(`${groupId}-activeUser`, participantId)
      }
      await queryClient.invalidateQueries()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="w-5 h-5" />
          {t('title')}
        </CardTitle>
        <CardDescription>
          {needsCode
            ? t(mode === 'GROUP_CODE' ? 'groupCode' : 'participantCode')
            : user
              ? t('notListed', { email: user.email })
              : t('signIn')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {needsCode && (
          <form onSubmit={submit} className="flex gap-2">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="ABCD-2345"
              autoCapitalize="characters"
              autoComplete="off"
              className="font-mono uppercase"
              aria-label={t('codeLabel')}
            />
            <Button type="submit" disabled={busy || code.trim().length < 4}>
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('open')}
            </Button>
          </form>
        )}
        {wrong && <p className="text-sm text-destructive">{t('wrongCode')}</p>}
        {!user && (
          <div className="space-y-2">
            {needsCode && (
              <p className="text-sm text-muted-foreground">{t('adminHint')}</p>
            )}
            <SignInWithGoogleButton />
          </div>
        )}
        {user && !needsCode && (
          <Button variant="secondary" onClick={() => signOut()}>
            {t('otherAccount')}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
