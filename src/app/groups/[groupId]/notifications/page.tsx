import { NotificationSettings } from '@/app/groups/[groupId]/notifications/notification-settings'
import { SettingsNav } from '@/app/groups/[groupId]/settings-nav'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Notifications')
  return { title: t('title') }
}

export default function NotificationsPage() {
  return (
    <>
      <SettingsNav current="notifications" />
      <NotificationSettings />
    </>
  )
}
