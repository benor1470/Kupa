'use client'

import { ExpensesDialog } from '@/app/groups/[groupId]/stats/expenses-dialog'
import { StatBar } from '@/app/groups/[groupId]/stats/stat-bar'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Currency } from '@/lib/currency'
import {
  CumulativePoint,
  NamedCategorySpending,
  PaidForCell,
  TopExpense,
} from '@/lib/totals'
import { formatCurrency } from '@/lib/utils'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { ReactNode, useState } from 'react'

/** Colors that read on both light and dark backgrounds. */
const PALETTE = [
  '#6366f1',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#06b6d4',
  '#a855f7',
  '#84cc16',
  '#ec4899',
  '#f97316',
  '#14b8a6',
]
const colorAt = (index: number) => PALETTE[index % PALETTE.length]

type Participant = { id: string; name: string }

function ChartCard({
  title,
  description,
  empty,
  children,
}: {
  title: string
  description: string
  empty: boolean
  children: ReactNode
}) {
  const t = useTranslations('Stats.Fun')
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {empty ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  )
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-3 rounded-sm"
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  )
}

/** Everyone's running total of what they paid, as lines over the days. */
export function CumulativePaidChart({
  points,
  participants,
  currency,
}: {
  points?: CumulativePoint[]
  participants: Participant[]
  currency?: Currency
}) {
  const t = useTranslations('Stats.Fun.Cumulative')
  const locale = useLocale()
  const data = points ?? []
  const last = data[data.length - 1]?.totals ?? {}
  const payers = participants
    .map((p, index) => ({ ...p, color: colorAt(index) }))
    .filter((p) => (last[p.id] ?? 0) > 0)
  const max = Math.max(1, ...payers.map((p) => last[p.id] ?? 0))

  const width = 600
  const height = 240
  const pad = { left: 8, right: 8, top: 12, bottom: 24 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  // With one day only, draw from a zero point so there is a line to see.
  const series =
    data.length === 1
      ? [{ date: data[0].date, totals: {} as Record<string, number> }, data[0]]
      : data
  const x = (index: number) =>
    pad.left + (series.length <= 1 ? 0 : (index / (series.length - 1)) * innerW)
  const y = (value: number) => pad.top + innerH - (value / max) * innerH
  const shortDate = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })

  return (
    <ChartCard
      title={t('title')}
      description={t('description')}
      empty={payers.length === 0}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto"
        role="img"
        aria-label={t('title')}
        style={{ direction: 'ltr' }}
      >
        {[0.25, 0.5, 0.75, 1].map((fraction) => (
          <line
            key={fraction}
            x1={pad.left}
            x2={width - pad.right}
            y1={y(max * fraction)}
            y2={y(max * fraction)}
            stroke="currentColor"
            strokeOpacity={0.1}
          />
        ))}
        {payers.map((payer) => (
          <polyline
            key={payer.id}
            fill="none"
            stroke={payer.color}
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={series
              .map(
                (point, index) =>
                  `${x(index)},${y(point.totals[payer.id] ?? 0)}`,
              )
              .join(' ')}
          />
        ))}
        {payers.map((payer) => (
          <circle
            key={payer.id}
            cx={x(series.length - 1)}
            cy={y(last[payer.id] ?? 0)}
            r={5}
            fill={payer.color}
          />
        ))}
        {series.length > 1 && (
          <>
            <text
              x={pad.left}
              y={height - 6}
              fontSize={12}
              fill="currentColor"
              fillOpacity={0.6}
            >
              {shortDate(series[0].date)}
            </text>
            <text
              x={width - pad.right}
              y={height - 6}
              fontSize={12}
              textAnchor="end"
              fill="currentColor"
              fillOpacity={0.6}
            >
              {shortDate(series[series.length - 1].date)}
            </text>
          </>
        )}
      </svg>
      <Legend
        items={payers.map((payer) => ({
          label: currency
            ? `${payer.name} · ${formatCurrency(currency, last[payer.id] ?? 0, locale)}`
            : payer.name,
          color: payer.color,
        }))}
      />
    </ChartCard>
  )
}

/** A grid of who paid (rows) for whom (columns), shaded by amount. */
export function WhoPaidForWhomChart({
  groupId,
  cells,
  participants,
  currency,
}: {
  groupId: string
  cells?: PaidForCell[]
  participants: Participant[]
  currency?: Currency
}) {
  const t = useTranslations('Stats.Fun.PaidForWhom')
  const locale = useLocale()
  const data = cells ?? []
  const [open, setOpen] = useState<PaidForCell | null>(null)
  const cellOf = (payerId: string, forId: string) =>
    data.find((c) => c.payerId === payerId && c.forId === forId)
  const name = (id: string) => participants.find((p) => p.id === id)?.name ?? ''
  const payers = participants.filter((p) =>
    data.some((c) => c.payerId === p.id),
  )
  const max = Math.max(1, ...data.map((c) => c.amount))
  const short = (value: number) =>
    currency
      ? formatCurrency(currency, value, locale).replace(/[.,]00(?=\D*$)/, '')
      : String(value)

  return (
    <ChartCard
      title={t('title')}
      description={t('description')}
      empty={payers.length === 0}
    >
      <div className="overflow-x-auto">
        <table className="text-xs border-separate border-spacing-1">
          <thead>
            <tr>
              <th className="text-start font-normal text-muted-foreground">
                {t('corner')}
              </th>
              {participants.map((p) => (
                <th key={p.id} className="font-medium px-1 whitespace-nowrap">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {payers.map((payer) => (
              <tr key={payer.id}>
                <th className="text-start font-medium pe-2 whitespace-nowrap">
                  {payer.name}
                </th>
                {participants.map((p) => {
                  const cell = cellOf(payer.id, p.id)
                  const value = cell?.amount ?? 0
                  const strength = value / max
                  return (
                    <td key={p.id} className="p-0">
                      <button
                        type="button"
                        disabled={!cell}
                        onClick={() => cell && setOpen(cell)}
                        className="w-full rounded-md px-2 py-2 text-center whitespace-nowrap tabular-nums enabled:hover:ring-2 enabled:hover:ring-primary"
                        style={{
                          backgroundColor: value
                            ? `rgba(99, 102, 241, ${0.12 + strength * 0.75})`
                            : 'transparent',
                          color: strength > 0.55 ? 'white' : undefined,
                        }}
                        title={`${payer.name} → ${p.name}`}
                      >
                        {value ? short(value) : '·'}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {currency && (
        <ExpensesDialog
          open={open !== null}
          onClose={() => setOpen(null)}
          groupId={groupId}
          currency={currency}
          title={
            open
              ? t('cellTitle', {
                  payer: name(open.payerId),
                  for: name(open.forId),
                })
              : ''
          }
          description={
            open
              ? t('cellDescription', {
                  for: name(open.forId),
                  total: formatCurrency(currency, open.amount, locale),
                })
              : ''
          }
          emptyText={t('cellEmpty')}
          expenses={open?.expenses}
          isLoading={false}
        />
      )}
    </ChartCard>
  )
}

/** A ring of the group's own categories. */
export function CategoryDonut({
  categories,
  currency,
}: {
  categories?: NamedCategorySpending[]
  currency?: Currency
}) {
  const t = useTranslations('Stats.Fun.Categories')
  const locale = useLocale()
  const data = categories ?? []
  const total = data.reduce((sum, c) => sum + c.amount, 0)
  const radius = 70
  const circumference = 2 * Math.PI * radius
  const lengths = data.map((category) =>
    total ? (category.amount / total) * circumference : 0,
  )
  const slices = data.map((category, index) => {
    const length = lengths[index]
    const before = lengths.slice(0, index).reduce((sum, l) => sum + l, 0)
    return {
      ...category,
      label: category.name ?? t('none'),
      color: category.name === null ? '#9ca3af' : colorAt(index),
      dash: `${length} ${circumference - length}`,
      offset: -before,
    }
  })

  return (
    <ChartCard
      title={t('title')}
      description={t('description')}
      empty={total === 0}
    >
      <div className="flex flex-col sm:flex-row items-center gap-6">
        <svg
          viewBox="0 0 200 200"
          className="w-48 h-48 shrink-0 -rotate-90"
          role="img"
          aria-label={t('title')}
        >
          {slices.map((slice) => (
            <circle
              key={slice.label}
              cx={100}
              cy={100}
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth={36}
              strokeDasharray={slice.dash}
              strokeDashoffset={slice.offset}
            />
          ))}
        </svg>
        <ul className="flex-1 w-full space-y-1.5 text-sm">
          {slices.map((slice) => (
            <li key={slice.label} className="flex items-center gap-2">
              <span
                className="inline-block w-3 h-3 rounded-sm shrink-0"
                style={{ backgroundColor: slice.color }}
              />
              <span className="flex-1 truncate">{slice.label}</span>
              <span className="text-muted-foreground tabular-nums">
                {Math.round((slice.amount / total) * 100)}%
              </span>
              {currency && (
                <span className="tabular-nums">
                  {formatCurrency(currency, slice.amount, locale)}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </ChartCard>
  )
}

/** The biggest expenses, as bars. */
export function TopExpensesChart({
  groupId,
  expenses,
  participants,
  currency,
}: {
  groupId: string
  expenses?: TopExpense[]
  participants: Participant[]
  currency?: Currency
}) {
  const t = useTranslations('Stats.Fun.Top')
  const locale = useLocale()
  const data = expenses ?? []
  const max = data[0]?.amount ?? 0
  const name = (id: string) => participants.find((p) => p.id === id)?.name ?? ''

  return (
    <ChartCard
      title={t('title')}
      description={t('description')}
      empty={data.length === 0}
    >
      <ol className="flex flex-col gap-3">
        {data.map((expense, index) => (
          <li key={expense.id}>
            <Link
              href={`/groups/${groupId}/expenses/${expense.id}/edit`}
              className="flex flex-col gap-1.5 hover:opacity-80"
            >
              <div className="flex justify-between gap-2 text-sm">
                <span className="truncate">
                  {expense.title}
                  <span className="text-muted-foreground">
                    {' · '}
                    {name(expense.paidById)}
                  </span>
                </span>
                {currency && (
                  <span className="tabular-nums shrink-0">
                    {formatCurrency(currency, expense.amount, locale)}
                  </span>
                )}
              </div>
              <StatBar
                value={expense.amount}
                max={max}
                color={colorAt(index)}
              />
            </Link>
          </li>
        ))}
      </ol>
    </ChartCard>
  )
}
