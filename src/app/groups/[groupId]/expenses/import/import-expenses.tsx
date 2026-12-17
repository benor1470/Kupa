'use client'

import { useCurrentGroup } from '@/app/groups/[groupId]/current-group-context'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/components/ui/use-toast'
import { useActiveUser } from '@/lib/hooks'
import { ImportLine, normalizeName, parseImportText } from '@/lib/import-text'
import { randomId } from '@/lib/random'
import { formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { Loader2, Star } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

const pad = (n: number) => String(n).padStart(2, '0')
const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Adds many expenses at once from a pasted list in Kupa's text format (see
 * src/lib/import-text.ts), e.g. to move a group over from another app or to
 * bring back a text export. Each one can be starred for review.
 */
export function ImportExpenses() {
  const t = useTranslations('Import')
  const locale = useLocale()
  const router = useRouter()
  const { toast } = useToast()
  const { groupId, group } = useCurrentGroup()
  const activeUser = useActiveUser(groupId)
  const access = trpc.groups.get.useQuery({ groupId }).data?.access
  const existing = trpc.groups.expenses.list.useQuery({ groupId, limit: 100 })
  const utils = trpc.useUtils()
  const { mutateAsync, isPending } = trpc.groups.expenses.import.useMutation()

  // Minted once per visit: sending the same import twice adds nothing.
  const [importId] = useState(() => randomId())
  const [text, setText] = useState('')
  const [date, setDate] = useState(today)
  const [needsReview, setNeedsReview] = useState(true)
  const [notes, setNotes] = useState('')

  const groupCurrencyCode = group?.currencyCode ?? null
  const { lines, errors } = useMemo(
    () => parseImportText(text, { groupCurrencyCode }),
    [text, groupCurrencyCode],
  )

  if (!group) return null
  const currency = getCurrencyFromGroup(group)
  const money = (amount: number) => formatCurrency(currency, amount, locale)
  const forWhom = (line: ImportLine) => {
    if (line.paidFor === null) return t('forEveryone')
    return line.paidFor
      .map(({ name, shares }) => {
        switch (line.splitMode) {
          case 'BY_SHARES':
            return `${name}×${shares / 100}`
          case 'BY_PERCENTAGE':
            return `${name} ${shares / 100}%`
          case 'BY_AMOUNT':
            return `${name} ${money(shares)}`
          default:
            return name
        }
      })
      .join(', ')
  }

  if (access && !access.isAdmin)
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('adminOnly')}</CardDescription>
        </CardHeader>
      </Card>
    )

  const known = new Set(group.participants.map((p) => normalizeName(p.name)))
  const newNames = Array.from(
    new Map(
      lines
        .flatMap((line) => [
          line.payerName,
          ...(line.paidFor ?? []).map((p) => p.name),
        ])
        .filter((name) => !known.has(normalizeName(name)))
        .map((name) => [normalizeName(name), name]),
    ).values(),
  )
  const total = lines.reduce((sum, line) => sum + line.amount, 0)
  const existingKeys = new Set(
    (existing.data?.expenses ?? []).map(
      (e) => `${normalizeName(e.title)}|${e.amount}`,
    ),
  )
  const isDuplicate = (title: string, amount: number) =>
    existingKeys.has(`${normalizeName(title)}|${amount}`)
  const duplicates = lines.filter((line) =>
    isDuplicate(line.title, line.amount),
  )
  const canImport = lines.length > 0 && errors.length === 0 && !!date

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <details className="text-sm rounded-md border px-3 py-2">
          <summary className="cursor-pointer font-medium">
            {t('Help.title')}
          </summary>
          <div className="flex flex-col gap-2 pt-2" dir="auto">
            <p>{t('Help.line')}</p>
            <pre className="whitespace-pre-wrap rounded bg-muted p-2 text-xs">
              {t('Help.examples')}
            </pre>
            <ul className="list-disc ps-5 space-y-1">
              <li>{t('Help.order')}</li>
              <li>{t('Help.date')}</li>
              <li>{t('Help.amount')}</li>
              <li>{t('Help.for')}</li>
              <li>{t('Help.keys')}</li>
              <li>{t('Help.escape')}</li>
              <li>{t('Help.old')}</li>
            </ul>
            <p>
              {t('Help.export')}{' '}
              <a
                className="underline"
                href={`/groups/${groupId}/expenses/export/text`}
                target="_blank"
              >
                {t('Help.exportLink')}
              </a>
            </p>
          </div>
        </details>
        <div className="flex flex-col gap-2">
          <Label htmlFor="import-text">{t('listLabel')}</Label>
          <Textarea
            id="import-text"
            dir="auto"
            rows={8}
            placeholder={t('placeholder')}
            className="font-mono text-sm"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="import-date">{t('date')}</Label>
            <Input
              id="import-date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2 flex-1 min-w-[12rem]">
            <Label htmlFor="import-notes">{t('notes')}</Label>
            <Input
              id="import-notes"
              value={notes}
              maxLength={500}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="import-review"
            checked={needsReview}
            onCheckedChange={(checked) => setNeedsReview(checked === true)}
          />
          <Label htmlFor="import-review">{t('markForReview')}</Label>
        </div>

        {errors.length > 0 && (
          <div className="text-sm text-destructive">
            {errors.map((error) => (
              <div key={`${error.line}-${error.error}`}>
                {error.error === 'tooMany'
                  ? t('Errors.tooMany')
                  : t('lineError', {
                      line: error.line,
                      reason: t(`Errors.${error.error}`),
                    })}
              </div>
            ))}
          </div>
        )}

        {lines.length > 0 && (
          <div className="flex flex-col gap-2 text-sm">
            <div className="font-medium">
              {t('summary', {
                count: lines.length,
                total: money(total),
              })}
            </div>
            {newNames.length > 0 && (
              <div className="text-amber-700 dark:text-amber-400">
                {t('newParticipants', { names: newNames.join(', ') })}
              </div>
            )}
            {duplicates.length > 0 && (
              <div className="text-amber-700 dark:text-amber-400">
                {t('duplicates', { count: duplicates.length })}
              </div>
            )}
            <ul className="divide-y border rounded-md">
              {lines.map((line) => (
                <li
                  key={line.line}
                  className="flex justify-between gap-2 px-3 py-2"
                >
                  <span>
                    {(line.needsReview ?? needsReview) && (
                      <Star className="inline-block w-3.5 h-3.5 me-1 -mt-0.5 fill-amber-400 text-amber-500" />
                    )}
                    {line.title}
                    <span className="block text-xs text-muted-foreground">
                      {[
                        `${line.date ?? date}${line.time ? ` ${line.time}` : ''}`,
                        t('paidBy', { name: line.payerName }),
                        t('for', { names: forWhom(line) }),
                        line.categoryName,
                        line.isReimbursement ? t('reimbursement') : null,
                        line.originalCurrency && line.originalAmount !== null
                          ? `${(line.originalAmount / 100).toFixed(2)} ${line.originalCurrency}`
                          : null,
                        line.notes,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {isDuplicate(line.title, line.amount) && (
                      <span className="text-amber-700 dark:text-amber-400">
                        {' · '}
                        {t('maybeDuplicate')}
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums whitespace-nowrap">
                    {money(line.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex gap-2">
          <Button
            disabled={!canImport || isPending}
            onClick={async () => {
              try {
                const result = await mutateAsync({
                  groupId,
                  importId,
                  participantId:
                    activeUser && activeUser !== 'None'
                      ? activeUser
                      : undefined,
                  items: lines.map((line) => ({
                    title: line.title,
                    amount: line.amount,
                    payerName: line.payerName,
                    expenseDate: line.date ?? date,
                    expenseTime: line.time,
                    originalAmount: line.originalAmount,
                    originalCurrency: line.originalCurrency,
                    conversionRate: line.conversionRate,
                    splitMode: line.splitMode,
                    paidFor: line.paidFor,
                    categoryName: line.categoryName,
                    notes: line.notes ?? (notes.trim() || null),
                    isReimbursement: line.isReimbursement,
                    needsReview: line.needsReview ?? needsReview,
                  })),
                })
                await utils.invalidate()
                toast({
                  description: result.alreadyImported
                    ? t('alreadyImported')
                    : t('done', { count: result.expenseIds.length }),
                })
                router.push(`/groups/${groupId}/expenses`)
              } catch {
                toast({ description: t('error'), variant: 'destructive' })
              }
            }}
          >
            {isPending && <Loader2 className="w-4 h-4 me-2 animate-spin" />}
            {t('import', { count: lines.length })}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
