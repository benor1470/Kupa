import { Balances } from '@/lib/balances'
import { Currency } from '@/lib/currency'
import { Participant } from '@/lib/types'
import { cn, formatCurrency } from '@/lib/utils'
import { useLocale, useTranslations } from 'next-intl'

type Props = {
  balances: Balances
  participants: Participant[]
  currency: Currency
}

/**
 * Everyone's balance, one row each: the name, whether they get money back or
 * owe it, the amount, and a bar that grows right (gets back) or left (owes)
 * from the middle. Laid out left to right whatever the page's direction, so
 * the bars never flip with a right-to-left language.
 */
export function BalancesList({ balances, participants, currency }: Props) {
  const locale = useLocale()
  const t = useTranslations('Balances')
  const maxBalance = Math.max(
    1,
    ...Object.values(balances).map((b) => Math.abs(b.total)),
  )
  const rows = participants
    .map((participant) => ({
      participant,
      balance: balances[participant.id]?.total ?? 0,
    }))
    .sort((a, b) => b.balance - a.balance)

  return (
    <div dir="ltr" className="flex flex-col gap-2 text-sm">
      {rows.map(({ participant, balance }) => {
        const gets = balance > 0
        const owes = balance < 0
        const width = (Math.abs(balance) / maxBalance) * 50
        return (
          <div
            key={participant.id}
            data-testid="balance-row"
            data-participant={participant.name}
            className="rounded-lg border px-3 py-2"
          >
            <div className="flex items-baseline justify-between gap-3">
              <span dir="auto" className="font-medium truncate">
                {participant.name}
              </span>
              <span
                className={cn(
                  'shrink-0 font-semibold tabular-nums',
                  gets && 'text-green-700 dark:text-green-400',
                  owes && 'text-red-700 dark:text-red-400',
                  !gets && !owes && 'text-muted-foreground',
                )}
              >
                {gets && '+'}
                {formatCurrency(currency, balance, locale)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 mt-1">
              <div className="relative h-2 flex-1 rounded-full bg-muted">
                <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
                {balance !== 0 && (
                  <div
                    className={cn(
                      'absolute inset-y-0',
                      gets
                        ? 'left-1/2 rounded-r-full bg-green-500'
                        : 'right-1/2 rounded-l-full bg-red-500',
                    )}
                    style={{ width: `${width}%` }}
                  />
                )}
              </div>
              <span
                dir="auto"
                className="shrink-0 w-24 text-right text-xs text-muted-foreground"
              >
                {gets ? t('getsBack') : owes ? t('owes') : t('even')}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
