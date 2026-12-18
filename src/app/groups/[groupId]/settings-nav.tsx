'use client'

import { useCurrentGroup } from '@/app/groups/[groupId]/current-group-context'
import {
  SETTINGS_PAGES,
  SettingsPage,
  settingsPageHref,
} from '@/lib/group-tabs'
import { cn } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import Link from 'next/link'

/** The pages under the settings tab, as a row of links at the top of each. */
export function SettingsNav({ current }: { current: SettingsPage }) {
  const t = useTranslations('GroupTabs.Settings')
  const { groupId } = useCurrentGroup()
  const { data } = trpc.groups.get.useQuery({ groupId })
  const isAdmin = data?.access?.isAdmin ?? false
  // Importing is for admins; everyone else sees the other three.
  const pages = SETTINGS_PAGES.filter((page) => page !== 'import' || isAdmin)

  return (
    <nav className="flex flex-wrap gap-2 mt-4 mb-4">
      {pages.map((page) => (
        <Link
          key={page}
          href={settingsPageHref(groupId, page)}
          className={cn(
            'rounded-full border px-3 py-1 text-sm',
            page === current
              ? 'bg-primary text-primary-foreground border-primary'
              : 'hover:bg-accent',
          )}
        >
          {t(page)}
        </Link>
      ))}
    </nav>
  )
}
