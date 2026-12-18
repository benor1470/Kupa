'use client'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  GROUP_TABS,
  GroupTab,
  groupTabForPath,
  groupTabHref,
} from '@/lib/group-tabs'
import { BarChart3, History, Plus, Scale, Settings } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { ComponentType } from 'react'

type Props = {
  groupId: string
}

const ICONS: Record<GroupTab, ComponentType<any>> = {
  overview: Scale,
  add: Plus,
  activity: History,
  charts: BarChart3,
  settings: Settings,
}

export function GroupTabs({ groupId }: Props) {
  const t = useTranslations('GroupTabs')
  const pathname = usePathname()
  const value = groupTabForPath(pathname)
  const router = useRouter()

  return (
    <Tabs
      value={value}
      className="[&>*]:border flex-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onValueChange={(value) => {
        router.push(groupTabHref(groupId, value as GroupTab))
      }}
    >
      <TabsList>
        {GROUP_TABS.map((tab) => {
          const Icon = ICONS[tab]
          const label = t(tab)
          return (
            <TabsTrigger
              key={tab}
              value={tab}
              title={label}
              aria-label={label}
              className="gap-1.5"
            >
              <Icon className="w-4 h-4" />
              <span className="text-xs sm:text-sm">{label}</span>
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}
