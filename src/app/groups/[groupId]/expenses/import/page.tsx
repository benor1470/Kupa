import { ImportExpenses } from '@/app/groups/[groupId]/expenses/import/import-expenses'
import { SettingsNav } from '@/app/groups/[groupId]/settings-nav'
import { getTranslations } from 'next-intl/server'

export async function generateMetadata() {
  const t = await getTranslations('Import')
  return { title: t('title') }
}

export default function ImportExpensesPage() {
  return (
    <>
      <SettingsNav current="import" />
      <ImportExpenses />
    </>
  )
}
