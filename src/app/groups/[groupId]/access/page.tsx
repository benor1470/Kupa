import { AccessSettingsPage } from '@/app/groups/[groupId]/access/access-settings'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Access')
  return { title: t('title') }
}

export default async function AccessPage() {
  return <AccessSettingsPage />
}
