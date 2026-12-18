'use client'

import {
  AuditChange,
  AuditSnapshot,
  diffSnapshots,
  isExpenseSnapshot,
} from '@/lib/audit'
import { Currency, getCurrency } from '@/lib/currency'
import { formatCurrency } from '@/lib/utils'
import { useLocale, useTranslations } from 'next-intl'
import { ReactNode } from 'react'

type Props = {
  before: AuditSnapshot | null
  after: AuditSnapshot | null
  currency: Currency
  participantName: (id: string) => string
  categoryName: (id: number) => string
}

/**
 * The fields an activity changed, each with its value before and after. For a
 * creation, the values it was created with.
 */
const SUMMARY_ORDER = [
  'title',
  'amount',
  'paidById',
  'paidFor',
  'expenseDate',
  'categoryName',
  'needsReview',
]

/** One line for the list: the first few fields, with their new value. */
export function AuditSummaryLine(props: Props) {
  const t = useTranslations('Activity.Fields')
  const tSummary = useTranslations('Activity')
  const { changes, format } = useAuditFormat(props)
  if (changes.length === 0) return null
  const shown = changes.filter(
    (change) =>
      !['updatedAt', 'documents', 'notes', 'deletedAt', 'deleteAt'].includes(
        change.field,
      ) &&
      // A new expense's title is already in the line above.
      !(props.before === null && change.field === 'title'),
  )
  const rank = (field: string) => {
    const index = SUMMARY_ORDER.indexOf(field)
    return index === -1 ? SUMMARY_ORDER.length : index
  }
  const first = [...shown]
    .sort((x, y) => rank(x.field) - rank(y.field))
    .slice(0, 3)
  const label = (field: string) => (t.has(field) ? t(field) : field)
  return (
    <div className="mt-0.5 text-xs text-muted-foreground">
      {first.map((change, index) => (
        <span key={change.field}>
          {index > 0 && ' · '}
          <span className="text-foreground">{label(change.field)}</span>{' '}
          {props.before !== null && props.after !== null && (
            <>
              <span className="line-through">{format(change, 'before')}</span>
              {' → '}
            </>
          )}
          {format(change, props.after === null ? 'before' : 'after')}
        </span>
      ))}
      {shown.length > first.length && (
        <span>
          {' '}
          {tSummary('moreChanges', { count: shown.length - first.length })}
        </span>
      )}
    </div>
  )
}

function useAuditFormat({
  before,
  after,
  currency,
  participantName,
  categoryName,
}: Props) {
  const t = useTranslations('Activity.Fields')
  const locale = useLocale()
  const changes = diffSnapshots(before, after)

  const originalCurrency = (snapshot: AuditSnapshot | null) =>
    isExpenseSnapshot(snapshot) ? snapshot.originalCurrency : null

  const format = (change: AuditChange, side: 'before' | 'after'): ReactNode => {
    const value = change[side]
    // Missing means false: the flag is only kept while it is on.
    if (change.field === 'needsReview') return value ? t('yes') : t('no')
    if (
      value === null ||
      value === '' ||
      (Array.isArray(value) && !value.length)
    )
      return <span className="text-muted-foreground">—</span>
    switch (change.field) {
      case 'amount':
        return formatCurrency(currency, value as number, locale)
      case 'originalAmount': {
        const code = originalCurrency(side === 'before' ? before : after)
        return code
          ? formatCurrency(getCurrency(code), value as number, locale)
          : String(value)
      }
      case 'paidById':
        return participantName(value as string)
      case 'categoryId':
        return categoryName(value as number)
      case 'paidFor':
        return (value as { participantId: string; shares: number }[])
          .map(
            ({ participantId, shares }) =>
              `${participantName(participantId)} (${shares})`,
          )
          .join(', ')
      case 'participants':
        return (value as { name: string }[]).map((p) => p.name).join(', ')
      case 'documents':
        return String((value as unknown[]).length)
      case 'isReimbursement':
        return value ? t('yes') : t('no')
      case 'deletedAt':
      case 'deleteAt':
        return new Date(value as string).toLocaleString(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      default:
        return String(value)
    }
  }

  return { changes, format }
}

export function AuditChanges(props: Props) {
  const { before } = props
  const t = useTranslations('Activity.Fields')
  const { changes, format } = useAuditFormat(props)
  if (changes.length === 0) return null
  const label = (field: string) => (t.has(field) ? t(field) : field)

  return (
    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      {changes.map((change) => (
        <li key={change.field}>
          <span className="font-medium text-foreground">
            {label(change.field)}:
          </span>{' '}
          {before !== null && (
            <>
              <span className="line-through">{format(change, 'before')}</span>
              {' → '}
            </>
          )}
          <span>{format(change, 'after')}</span>
        </li>
      ))}
    </ul>
  )
}
