'use client'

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
import {
  activeUserKey,
  resolveActiveUser,
  resolvePendingChoice,
} from '@/lib/active-user'
import { useTranslations } from 'next-intl'
import { PropsWithChildren, useEffect, useState } from 'react'

type Props = PropsWithChildren<{
  groupId: string
  participants: { id: string; name: string }[]
  linkedParticipantId: string | null
}>

/**
 * Nobody works in a group anonymously: until this device says which
 * participant it acts as, the group's pages are replaced by the choice.
 */
export function ActiveUserGate({
  groupId,
  participants,
  linkedParticipantId,
  children,
}: Props) {
  const t = useTranslations('Expenses.ActiveUserModal')
  const [state, setState] = useState<'checking' | 'chosen' | 'choose'>(
    'checking',
  )
  const [selected, setSelected] = useState('')
  const ids = participants.map((p) => p.id)
  const idsKey = ids.join(',')

  useEffect(() => {
    const key = activeUserKey(groupId)
    // A choice made on the create-group form, before the group had an id.
    const pending = resolvePendingChoice(
      localStorage.getItem('newGroup-activeUser'),
      participants,
    )
    localStorage.removeItem('newGroup-activeUser')
    localStorage.removeItem(`${groupId}-newUser`)
    if (pending) localStorage.setItem(key, pending)

    const active = resolveActiveUser(
      localStorage.getItem(key),
      ids,
      linkedParticipantId,
    )
    if (active) {
      localStorage.setItem(key, active)
      setState('chosen')
    } else {
      localStorage.removeItem(key)
      setState('choose')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, idsKey, linkedParticipantId])

  if (state === 'checking') return null
  if (state === 'chosen') return <>{children}</>

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!ids.includes(selected)) return
            localStorage.setItem(activeUserKey(groupId), selected)
            setState('chosen')
          }}
        >
          <RadioGroup value={selected} onValueChange={setSelected}>
            <div className="flex flex-col gap-4 my-2">
              {participants.map((participant) => (
                <div key={participant.id} className="flex items-center gap-2">
                  <RadioGroupItem
                    value={participant.id}
                    id={`active-${participant.id}`}
                  />
                  <Label
                    htmlFor={`active-${participant.id}`}
                    className="flex-1"
                  >
                    {participant.name}
                  </Label>
                </div>
              ))}
            </div>
          </RadioGroup>
          <Button type="submit" disabled={!ids.includes(selected)}>
            {t('save')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('footer')}</p>
        </form>
      </CardContent>
    </Card>
  )
}
