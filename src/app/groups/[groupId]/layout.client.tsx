'use client'

import { DeleteGroupNotice } from '@/app/groups/[groupId]/delete-group-notice'
import { useToast } from '@/components/ui/use-toast'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { PropsWithChildren, useEffect } from 'react'
import { AccessGate } from './access-gate'
import { ActiveUserGate } from './active-user-gate'
import { CurrentGroupProvider } from './current-group-context'
import { GroupHeader } from './group-header'
import { SaveGroupLocally } from './save-recent-group'

const ACCESS_REQUIRED_PREFIX = 'ACCESS_REQUIRED:'

export function GroupLayoutClient({
  groupId,
  children,
}: PropsWithChildren<{ groupId: string }>) {
  const { data, isLoading, error } = trpc.groups.get.useQuery({ groupId })
  const t = useTranslations('Groups.NotFound')
  const { toast } = useToast()

  // A locked group: show what it asks for instead of its pages.
  const accessMode = error?.message?.startsWith(ACCESS_REQUIRED_PREFIX)
    ? error.message.slice(ACCESS_REQUIRED_PREFIX.length)
    : null

  useEffect(() => {
    if (data && !data.group) {
      toast({
        description: t('text'),
        variant: 'destructive',
      })
    }
  }, [data])

  const props =
    isLoading || !data?.group
      ? { isLoading: true as const, groupId, group: undefined }
      : { isLoading: false as const, groupId, group: data.group }

  if (accessMode) {
    return (
      <div className="flex flex-col gap-4">
        <AccessGate groupId={groupId} mode={accessMode} />
      </div>
    )
  }

  if (isLoading) {
    return (
      <CurrentGroupProvider {...props}>
        <GroupHeader />
        {children}
      </CurrentGroupProvider>
    )
  }

  return (
    <CurrentGroupProvider {...props}>
      <GroupHeader />
      <DeleteGroupNotice />
      <ActiveUserGate
        groupId={groupId}
        participants={props.group?.participants ?? []}
        linkedParticipantId={data?.access?.participantId ?? null}
      >
        {children}
      </ActiveUserGate>
      <SaveGroupLocally />
    </CurrentGroupProvider>
  )
}
