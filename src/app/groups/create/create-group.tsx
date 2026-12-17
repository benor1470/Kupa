'use client'

import { saveRecentGroup } from '@/app/groups/recent-groups-helpers'
import { SignInWithGoogleButton } from '@/components/auth/auth-button'
import { GroupForm } from '@/components/group-form'
import { useAuth } from '@/lib/auth/use-auth'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

export const CreateGroup = ({
  defaultCurrencyCode,
}: {
  defaultCurrencyCode: string
}) => {
  const { mutateAsync } = trpc.groups.create.useMutation()
  const utils = trpc.useUtils()
  const router = useRouter()
  const t = useTranslations('Auth')
  const { enabled, user, isLoading } = useAuth()

  if (isLoading) return null
  if (enabled && !user) {
    return (
      <div className="flex flex-col items-start gap-4 p-4">
        <p>{t('signInToCreate')}</p>
        <SignInWithGoogleButton />
      </div>
    )
  }

  return (
    <GroupForm
      defaultCurrencyCode={defaultCurrencyCode}
      onSubmit={async (groupFormValues) => {
        const { groupId } = await mutateAsync({ groupFormValues })
        // Saved here rather than only once the group page has loaded it, so the
        // group is not lost if the user leaves before that.
        saveRecentGroup({ id: groupId, name: groupFormValues.name })
        await utils.groups.invalidate()
        router.push(`/groups/${groupId}`)
      }}
    />
  )
}
