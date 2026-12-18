'use client'

import {
  AuditChanges,
  AuditSummaryLine,
} from '@/app/groups/[groupId]/activity/audit-changes'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'
import { Currency } from '@/lib/currency'
import { useActiveUser } from '@/lib/hooks'
import { ActivityType } from '@/lib/types'
import { cn, DateTimeStyle, formatDate } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { ChevronRight, Loader2, Undo2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export type Activity =
  AppRouterOutput['groups']['activities']['list']['activities'][number]

type Props = {
  groupId: string
  activity: Activity
  participant?: { name: string }
  dateStyle: DateTimeStyle
  currency: Currency
  participantName: (id: string) => string
  categoryName: (id: number) => string
}

function useSummary(activity: Activity, participantName?: string) {
  const t = useTranslations('Activity')
  const participant = participantName ?? activity.actorEmail ?? t('someone')
  const expense =
    activity.activityType === ActivityType.UPDATE_ACCESS
      ? ''
      : (activity.data ?? '')

  const tr = (key: string) =>
    t.rich(key, {
      expense,
      participant,
      em: (chunks) => <em>&ldquo;{chunks}&rdquo;</em>,
      strong: (chunks) => <strong>{chunks}</strong>,
    })

  if (activity.activityType == ActivityType.UPDATE_GROUP) {
    return <>{tr('settingsModified')}</>
  } else if (activity.activityType == ActivityType.CREATE_EXPENSE) {
    return <>{tr('expenseCreated')}</>
  } else if (activity.activityType == ActivityType.UPDATE_EXPENSE) {
    return <>{tr('expenseUpdated')}</>
  } else if (activity.activityType == ActivityType.DELETE_EXPENSE) {
    return <>{tr('expenseDeleted')}</>
  } else if (activity.activityType == ActivityType.SCHEDULE_GROUP_DELETION) {
    return <>{tr('groupDeletionScheduled')}</>
  } else if (activity.activityType == ActivityType.RESTORE_GROUP) {
    return <>{tr('groupRestored')}</>
  } else if (activity.activityType == ActivityType.RESTORE_EXPENSE) {
    return <>{tr('expenseRestored')}</>
  } else if (activity.activityType == ActivityType.CREATE_GROUP) {
    return <>{tr('groupCreated')}</>
  } else if (activity.activityType == ActivityType.UPDATE_ACCESS) {
    return (
      <>
        {tr(
          activity.data?.includes('rotatedCodeFor')
            ? 'accessCodeRotated'
            : 'accessChanged',
        )}
      </>
    )
  }
}

function RestoreExpenseButton({
  groupId,
  expenseId,
}: {
  groupId: string
  expenseId: string
}) {
  const t = useTranslations('Activity')
  const { toast } = useToast()
  const activeUserId = useActiveUser(groupId)
  const utils = trpc.useUtils()
  const { mutateAsync, isPending } = trpc.groups.expenses.restore.useMutation()

  return (
    <Button
      size="sm"
      variant="outline"
      className="mt-1 h-7"
      disabled={isPending}
      onClick={async (event) => {
        event.stopPropagation()
        try {
          await mutateAsync({
            groupId,
            expenseId,
            participantId: activeUserId ?? undefined,
          })
          await utils.groups.invalidate()
        } catch {
          toast({
            title: t('restoreError'),
            description: t('restoreErrorDescription'),
            variant: 'destructive',
          })
        }
      }}
    >
      {isPending ? (
        <Loader2 className="w-3 h-3 mr-1 animate-spin" />
      ) : (
        <Undo2 className="w-3 h-3 mr-1" />
      )}
      {t('restoreExpense')}
    </Button>
  )
}

export function ActivityItem({
  groupId,
  activity,
  participant,
  dateStyle,
  currency,
  participantName,
  categoryName,
}: Props) {
  const router = useRouter()
  const locale = useLocale()
  const t = useTranslations('Activity')
  const [showChanges, setShowChanges] = useState(false)

  // A deleted expense has no page to open; it can be restored from here.
  const expenseExists =
    activity.expense !== undefined && activity.expense.deletedAt === null
  const isDeletedExpense =
    activity.activityType === ActivityType.DELETE_EXPENSE &&
    !!activity.expense?.deletedAt
  const hasChanges = activity.before !== null || activity.after !== null
  const summary = useSummary(activity, participant?.name)

  return (
    <div
      className={cn(
        'flex justify-between sm:rounded-lg px-2 sm:pr-1 sm:pl-2 py-2 text-sm hover:bg-accent gap-1 items-stretch',
        expenseExists && 'cursor-pointer',
      )}
      onClick={() => {
        if (expenseExists) {
          router.push(`/groups/${groupId}/expenses/${activity.expenseId}/edit`)
        }
      }}
    >
      <div className="flex flex-col justify-between items-start">
        {dateStyle !== undefined && (
          <div className="mt-1 text-xs/5 text-muted-foreground">
            {formatDate(activity.time, locale, { dateStyle })}
          </div>
        )}
        <div className="my-1 text-xs/5 text-muted-foreground">
          {formatDate(activity.time, locale, { timeStyle: 'short' })}
        </div>
      </div>
      <div className="flex-1">
        <div className="m-1">{summary}</div>
        {hasChanges && (
          <div className="mx-1">
            <AuditSummaryLine
              before={activity.before}
              after={activity.after}
              currency={currency}
              participantName={participantName}
              categoryName={categoryName}
            />
            <button
              type="button"
              className="text-xs underline text-muted-foreground"
              onClick={(event) => {
                event.stopPropagation()
                setShowChanges((shown) => !shown)
              }}
            >
              {showChanges ? t('hideChanges') : t('showChanges')}
            </button>
            {showChanges && (
              <AuditChanges
                before={activity.before}
                after={activity.after}
                currency={currency}
                participantName={participantName}
                categoryName={categoryName}
              />
            )}
          </div>
        )}
        {isDeletedExpense && activity.expenseId && (
          <div className="mx-1">
            <RestoreExpenseButton
              groupId={groupId}
              expenseId={activity.expenseId}
            />
          </div>
        )}
      </div>
      {expenseExists && (
        <Button
          size="icon"
          variant="link"
          className="self-center hidden sm:flex w-5 h-5"
          asChild
        >
          <Link href={`/groups/${groupId}/expenses/${activity.expenseId}/edit`}>
            <ChevronRight className="w-4 h-4" />
          </Link>
        </Button>
      )}
    </div>
  )
}
