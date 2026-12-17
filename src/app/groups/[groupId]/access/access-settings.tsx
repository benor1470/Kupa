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
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/components/ui/use-toast'
import { useAuth } from '@/lib/auth/use-auth'
import { trpc } from '@/trpc/client'
import { Copy, Loader2, RefreshCw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useCurrentGroup } from '../current-group-context'

const MODES = ['LINK', 'GROUP_CODE', 'PARTICIPANT_CODE', 'SIGN_IN'] as const

export function AccessSettingsPage() {
  const t = useTranslations('Access')
  const { groupId } = useCurrentGroup()
  const { enabled, user, isLoading: authLoading } = useAuth()
  const group = trpc.groups.get.useQuery({ groupId })
  const access = group.data?.access

  if (authLoading || group.isLoading) return null

  if (!enabled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('signInOff')}</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  if (!user) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('signInToManage')}</CardDescription>
        </CardHeader>
        <CardContent>
          <SignInWithGoogleButton />
        </CardContent>
      </Card>
    )
  }

  if (access && !access.isAdmin) {
    return access.canClaim ? (
      <ClaimAdmin groupId={groupId} email={user.email} />
    ) : (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('notAdmin')}</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return <AdminAccessForm groupId={groupId} selfEmail={user.email} />
}

function ClaimAdmin({ groupId, email }: { groupId: string; email: string }) {
  const t = useTranslations('Access')
  const utils = trpc.useUtils()
  const claim = trpc.groups.access.claim.useMutation({
    onSuccess: () => utils.groups.invalidate(),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('noAdminYet', { email })}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          disabled={claim.isPending}
          onClick={() => claim.mutate({ groupId })}
        >
          {claim.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {t('becomeAdmin')}
        </Button>
      </CardContent>
    </Card>
  )
}

function CodeLine({
  code,
  onRotate,
  rotating,
}: {
  code: string | null
  onRotate: () => void
  rotating: boolean
}) {
  const t = useTranslations('Access')
  const { toast } = useToast()
  return (
    <div className="flex items-center gap-2">
      <code className="font-mono text-base tracking-wider">{code ?? '—'}</code>
      {code && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={t('copy')}
          onClick={() => {
            navigator.clipboard?.writeText(code)
            toast({ description: t('copied') })
          }}
        >
          <Copy className="w-4 h-4" />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title={t('newCode')}
        disabled={rotating}
        onClick={() => {
          if (window.confirm(t('newCodeConfirm'))) onRotate()
        }}
      >
        <RefreshCw className={rotating ? 'w-4 h-4 animate-spin' : 'w-4 h-4'} />
      </Button>
    </div>
  )
}

function AdminAccessForm({
  groupId,
  selfEmail,
}: {
  groupId: string
  selfEmail: string
}) {
  const t = useTranslations('Access')
  const { toast } = useToast()
  const utils = trpc.useUtils()
  const { data } = trpc.groups.access.get.useQuery({ groupId })
  const update = trpc.groups.access.update.useMutation()
  const rotate = trpc.groups.access.rotateCode.useMutation({
    onSuccess: () => utils.groups.access.get.invalidate({ groupId }),
  })

  const [mode, setMode] = useState<string>('LINK')
  const [admins, setAdmins] = useState('')
  const [emails, setEmails] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!data) return
    setMode(data.settings.mode)
    setAdmins(data.settings.admins.join('\n'))
    setEmails(
      Object.fromEntries(data.participants.map((p) => [p.id, p.email ?? ''])),
    )
  }, [data])

  if (!data) return null

  const dirty =
    mode !== data.settings.mode ||
    admins.trim() !== data.settings.admins.join('\n') ||
    data.participants.some((p) => (emails[p.id] ?? '') !== (p.email ?? ''))

  async function save() {
    const adminList = admins
      .split(/[\s,]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
    if (!adminList.includes(selfEmail.toLowerCase())) adminList.push(selfEmail)
    try {
      await update.mutateAsync({
        groupId,
        mode,
        admins: adminList,
        participantEmails: emails,
      })
      await utils.groups.invalidate()
      toast({ description: t('saved') })
    } catch {
      toast({ description: t('saveFailed'), variant: 'destructive' })
    }
  }

  const savedMode = data.settings.mode

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <RadioGroup
            value={mode}
            onValueChange={setMode}
            className="space-y-3"
          >
            {MODES.map((value) => (
              <div key={value} className="flex items-start gap-3">
                <RadioGroupItem
                  value={value}
                  id={`mode-${value}`}
                  className="mt-1"
                />
                <Label
                  htmlFor={`mode-${value}`}
                  className="space-y-1 font-normal"
                >
                  <div className="font-medium">{t(`Modes.${value}.title`)}</div>
                  <div className="text-sm text-muted-foreground">
                    {t(`Modes.${value}.description`)}
                  </div>
                </Label>
              </div>
            ))}
          </RadioGroup>

          {mode === 'SIGN_IN' && (
            <div className="space-y-2">
              <div className="font-medium">{t('participantAccounts')}</div>
              {data.participants.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate">{p.name}</span>
                  <Input
                    type="email"
                    dir="ltr"
                    placeholder="name@gmail.com"
                    value={emails[p.id] ?? ''}
                    onChange={(event) =>
                      setEmails({ ...emails, [p.id]: event.target.value })
                    }
                  />
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="admins" className="font-medium">
              {t('admins')}
            </Label>
            <Textarea
              id="admins"
              dir="ltr"
              className="min-h-20"
              value={admins}
              onChange={(event) => setAdmins(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">{t('adminsHint')}</p>
          </div>

          <Button onClick={save} disabled={!dirty || update.isPending}>
            {update.isPending && (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            )}
            {t('save')}
          </Button>
        </CardContent>
      </Card>

      {savedMode === 'GROUP_CODE' && (
        <Card>
          <CardHeader>
            <CardTitle>{t('groupCode')}</CardTitle>
            <CardDescription>{t('groupCodeHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            <CodeLine
              code={data.groupCode}
              rotating={rotate.isPending}
              onRotate={() => rotate.mutate({ groupId, participantId: null })}
            />
          </CardContent>
        </Card>
      )}

      {savedMode === 'PARTICIPANT_CODE' && (
        <Card>
          <CardHeader>
            <CardTitle>{t('participantCodes')}</CardTitle>
            <CardDescription>{t('participantCodesHint')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.participants.map((p) => (
              <div key={p.id} className="flex items-center gap-2">
                <span className="w-28 shrink-0 truncate">{p.name}</span>
                <CodeLine
                  code={p.code}
                  rotating={rotate.isPending}
                  onRotate={() =>
                    rotate.mutate({ groupId, participantId: p.id })
                  }
                />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
