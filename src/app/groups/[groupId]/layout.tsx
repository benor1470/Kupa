import { cached } from '@/app/cached-functions'
import { checkRequestGroupAccess } from '@/lib/access-request'
import { Metadata } from 'next'
import { PropsWithChildren } from 'react'
import { GroupLayoutClient } from './layout.client'

type Props = {
  params: Promise<{
    groupId: string
  }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { groupId } = await params
  // A locked group's name is only shown to those who may open it.
  const access = await checkRequestGroupAccess(groupId).catch(() => null)
  const group = access?.allowed ? await cached.getGroup(groupId) : null

  return {
    title: {
      default: group?.name ?? '',
      template: group ? `%s · ${group.name} · Kupa` : '%s · Kupa',
    },
  }
}

export default async function GroupLayout({
  children,
  params,
}: PropsWithChildren<Props>) {
  const { groupId } = await params
  return <GroupLayoutClient groupId={groupId}>{children}</GroupLayoutClient>
}
