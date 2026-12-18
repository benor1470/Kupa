import { AccessSettingsPage } from '@/app/groups/[groupId]/access/access-settings'
import { SettingsNav } from '@/app/groups/[groupId]/settings-nav'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Access')
  return { title: t('title') }
}

export default async function AccessPage() {
  return (
    <>
      <SettingsNav current="access" />
      <AccessSettingsPage />
    </>
  )
}
