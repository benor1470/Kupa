'use client'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useToast } from '@/components/ui/use-toast'
import { useAuth } from '@/lib/auth/use-auth'
import { Loader2, LogIn, UserRound } from 'lucide-react'
import { useTranslations } from 'next-intl'

/** Sign in with Google, or who is signed in. Hidden when sign-in is off. */
export function AuthButton() {
  const t = useTranslations('Auth')
  const { enabled, user, busy, signIn, signOut } = useAuth()
  const { toast } = useToast()
  if (!enabled) return null

  if (!user) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="-my-3 text-primary gap-1"
        disabled={busy}
        onClick={() =>
          signIn().catch(() =>
            toast({ description: t('signInFailed'), variant: 'destructive' }),
          )
        }
      >
        {busy ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <LogIn className="w-4 h-4" />
        )}
        <span className="hidden sm:inline">{t('signIn')}</span>
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="-my-3 text-primary"
          aria-label={user.email}
        >
          <UserRound className="w-4 h-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          {user.email}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy} onClick={() => signOut()}>
          {t('signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A button that signs in with Google, for pages that need it. */
export function SignInWithGoogleButton() {
  const t = useTranslations('Auth')
  const { busy, signIn } = useAuth()
  const { toast } = useToast()
  return (
    <Button
      disabled={busy}
      onClick={() =>
        signIn().catch(() =>
          toast({ description: t('signInFailed'), variant: 'destructive' }),
        )
      }
    >
      {busy ? (
        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
      ) : (
        <LogIn className="w-4 h-4 mr-2" />
      )}
      {t('signInWithGoogle')}
    </Button>
  )
}
