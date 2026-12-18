import { EditGroup } from '@/app/groups/[groupId]/edit/edit-group'
import { SettingsNav } from '@/app/groups/[groupId]/settings-nav'
import { getRuntimeFeatureFlags } from '@/lib/featureFlags'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Settings')

  return {
    title: t('title'),
  }
}

export default async function EditGroupPage() {
  return (
    <>
      <SettingsNav current="edit" />
      <EditGroup runtimeFeatureFlags={await getRuntimeFeatureFlags()} />
    </>
  )
}
