'use client'

import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { useActiveUser } from '@/lib/hooks'
import { trpc } from '@/trpc/client'
import { Loader2, Star } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { ExpenseForm } from './expense-form'

/** Shown on an expense that waits to be checked, with a way to clear it. */
function NeedsReviewNotice({
  groupId,
  expenseId,
}: {
  groupId: string
  expenseId: string
}) {
  const t = useTranslations('ExpenseForm.NeedsReview')
  const activeUser = useActiveUser(groupId)
  const { toast } = useToast()
  const utils = trpc.useUtils()
  const { mutateAsync, isPending } =
    trpc.groups.expenses.markReviewed.useMutation()
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm">
      <Star className="w-4 h-4 shrink-0 fill-amber-400 text-amber-500" />
      <div className="flex-1 min-w-[12rem]">{t('description')}</div>
      <Button
        size="sm"
        variant="secondary"
        disabled={isPending}
        onClick={async () => {
          try {
            await mutateAsync({
              groupId,
              expenseId,
              participantId:
                activeUser && activeUser !== 'None' ? activeUser : undefined,
            })
            await Promise.all([
              utils.groups.expenses.invalidate(),
              utils.groups.activities.invalidate(),
            ])
          } catch {
            toast({ description: t('error'), variant: 'destructive' })
          }
        }}
      >
        {isPending && <Loader2 className="w-4 h-4 me-2 animate-spin" />}
        {t('markReviewed')}
      </Button>
    </div>
  )
}

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const group = groupData?.group

  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const { data: expenseData } = trpc.groups.expenses.get.useQuery({
    groupId,
    expenseId,
  })
  const expense = expenseData?.expense

  const { mutateAsync: updateExpenseMutateAsync } =
    trpc.groups.expenses.update.useMutation()
  const { mutateAsync: deleteExpenseMutateAsync } =
    trpc.groups.expenses.delete.useMutation()

  const utils = trpc.useUtils()
  const router = useRouter()

  if (!group || !categories || !expense) return null

  return (
    <>
      {expense.needsReview && (
        <NeedsReviewNotice groupId={groupId} expenseId={expenseId} />
      )}
      <ExpenseForm
        group={group}
        expense={expense}
        categories={categories}
        onSubmit={async (expenseFormValues, participantId) => {
          await updateExpenseMutateAsync({
            expenseId,
            groupId,
            expenseFormValues,
            participantId,
          })
          utils.groups.expenses.invalidate()
          utils.groups.stats.invalidate()
          router.push(`/groups/${group.id}`)
        }}
        onDelete={async (participantId) => {
          await deleteExpenseMutateAsync({
            expenseId,
            groupId,
            participantId,
          })
          utils.groups.expenses.invalidate()
          utils.groups.stats.invalidate()
          router.push(`/groups/${group.id}`)
        }}
        runtimeFeatureFlags={runtimeFeatureFlags}
      />
    </>
  )
}
