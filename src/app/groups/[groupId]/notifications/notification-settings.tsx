'use client'

import { useCurrentGroup } from '@/app/groups/[groupId]/current-group-context'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useActiveUser } from '@/lib/hooks'
import { PUSH_MODES, PushMode } from '@/lib/push-recipients'
import { trpc } from '@/trpc/client'
import { Bell, BellOff } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'

type Support = 'checking' | 'supported' | 'unsupported' | 'denied'

function base64UrlToBytes(value: string) {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function pushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

async function getRegistration() {
  const existing = await navigator.serviceWorker.getRegistration()
  if (!existing) await navigator.serviceWorker.register('/sw.js')
  return navigator.serviceWorker.ready
}

function subscriptionJson(subscription: PushSubscription) {
  const json = subscription.toJSON()
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  }
}

export function NotificationSettings() {
  const t = useTranslations('Notifications')
  const { groupId, group } = useCurrentGroup()
  const activeUser = useActiveUser(groupId)
  const utils = trpc.useUtils()
  const save = trpc.groups.push.save.useMutation()

  const [support, setSupport] = useState<Support>('checking')
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [mode, setMode] = useState<PushMode>('mine')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  const settingsQuery = trpc.groups.push.get.useQuery(
    { groupId, endpoint: endpoint ?? '' },
    { enabled: !!endpoint },
  )
  const settings = settingsQuery.data?.settings ?? null
  const enabled = !!settings && settings.mode !== 'off'

  useEffect(() => {
    if (settings) setMode(settings.mode === 'off' ? 'mine' : settings.mode)
  }, [settings])

  useEffect(() => {
    let cancelled = false
    const check = async () => {
      if (!pushSupported()) return setSupport('unsupported')
      if (Notification.permission === 'denied') return setSupport('denied')
      setSupport('supported')
      const registration = await navigator.serviceWorker.getRegistration()
      const subscription = await registration?.pushManager.getSubscription()
      if (!cancelled && subscription) setEndpoint(subscription.endpoint)
    }
    check().catch(() => setSupport('unsupported'))
    return () => {
      cancelled = true
    }
  }, [])

  const apply = useCallback(
    async (nextMode: PushMode) => {
      if (!activeUser) return
      setBusy(true)
      setError(false)
      try {
        const registration = await getRegistration()
        let subscription = await registration.pushManager.getSubscription()
        if (!subscription) {
          if (nextMode === 'off') return
          const permission = await Notification.requestPermission()
          if (permission !== 'granted') {
            setSupport(permission === 'denied' ? 'denied' : 'supported')
            return
          }
          const { publicKey } = await utils.groups.push.publicKey.fetch({
            groupId,
          })
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64UrlToBytes(publicKey),
          })
        }
        await save.mutateAsync({
          groupId,
          participantId: activeUser,
          mode: nextMode,
          subscription: subscriptionJson(subscription),
        })
        setEndpoint(subscription.endpoint)
        if (nextMode !== 'off') setMode(nextMode)
        await utils.groups.push.get.invalidate()
      } catch (e) {
        console.error(e)
        setError(true)
      } finally {
        setBusy(false)
      }
    },
    [activeUser, groupId, save, utils],
  )

  const activeName =
    group?.participants.find((p) => p.id === activeUser)?.name ?? ''

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {enabled ? (
            <Bell className="w-5 h-5" />
          ) : (
            <BellOff className="w-5 h-5" />
          )}
          {t('title')}
        </CardTitle>
        <CardDescription>
          {activeName ? t('description', { name: activeName }) : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {support === 'unsupported' && (
          <p className="text-sm">{t('unsupported')}</p>
        )}
        {support === 'denied' && <p className="text-sm">{t('denied')}</p>}
        {support === 'supported' && (
          <>
            <RadioGroup
              value={mode}
              onValueChange={(value) => {
                const next = value as PushMode
                setMode(next)
                if (enabled) void apply(next)
              }}
              disabled={busy}
            >
              {PUSH_MODES.filter((m) => m !== 'off').map((m) => (
                <div key={m} className="flex items-start gap-2">
                  <RadioGroupItem value={m} id={`push-${m}`} className="mt-1" />
                  <Label htmlFor={`push-${m}`} className="flex-1 leading-6">
                    {t(`modes.${m}`)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
            {enabled ? (
              <div className="grid gap-2">
                <p className="text-sm text-muted-foreground">{t('isOn')}</p>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void apply('off')}
                >
                  {t('turnOff')}
                </Button>
              </div>
            ) : (
              <Button
                disabled={busy || !activeUser}
                onClick={() => void apply(mode)}
              >
                {t('turnOn')}
              </Button>
            )}
            {error && <p className="text-sm text-destructive">{t('error')}</p>}
            <p className="text-sm text-muted-foreground">{t('perDevice')}</p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
