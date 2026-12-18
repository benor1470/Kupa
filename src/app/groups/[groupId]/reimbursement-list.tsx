import { Button } from '@/components/ui/button'
import { Reimbursement } from '@/lib/balances'
import { Currency } from '@/lib/currency'
import { Participant } from '@/lib/types'
import { formatCurrency } from '@/lib/utils'
import { ArrowRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'

type Props = {
  reimbursements: Reimbursement[]
  participants: Participant[]
  currency: Currency
  groupId: string
}

/**
 * The transfers that settle the group. Each one shows who pays and who gets
 * paid in boxes of their own, with an arrow between them, laid out left to
 * right so a name in Hebrew can't swap places with the other.
 */
export function ReimbursementList({
  reimbursements,
  participants,
  currency,
  groupId,
}: Props) {
  const locale = useLocale()
  const t = useTranslations('Balances.Reimbursements')
  if (reimbursements.length === 0) {
    return <p className="text-sm pb-2">{t('noImbursements')}</p>
  }

  const name = (id: string) => participants.find((p) => p.id === id)?.name ?? ''
  return (
    <ul className="flex flex-col gap-3 text-sm">
      {reimbursements.map((reimbursement, index) => (
        <li
          key={index}
          className="rounded-lg border p-3"
          data-testid="reimbursement-row"
          data-from={name(reimbursement.from)}
          data-to={name(reimbursement.to)}
        >
          <div dir="ltr" className="flex items-center gap-2">
            <div className="flex-1 min-w-0 rounded-md bg-red-50 dark:bg-red-950/40 px-2 py-1.5">
              <div dir="auto" className="text-xs text-muted-foreground">
                {t('payer')}
              </div>
              <div dir="auto" className="font-medium truncate">
                {name(reimbursement.from)}
              </div>
            </div>
            <div className="flex flex-col items-center shrink-0 px-1">
              <span className="font-semibold tabular-nums">
                {formatCurrency(currency, reimbursement.amount, locale)}
              </span>
              <ArrowRight className="w-5 h-5 text-muted-foreground" />
            </div>
            <div className="flex-1 min-w-0 rounded-md bg-green-50 dark:bg-green-950/40 px-2 py-1.5">
              <div dir="auto" className="text-xs text-muted-foreground">
                {t('payee')}
              </div>
              <div dir="auto" className="font-medium truncate">
                {name(reimbursement.to)}
              </div>
            </div>
          </div>
          <Button asChild variant="secondary" size="sm" className="w-full mt-2">
            <Link
              href={`/groups/${groupId}/expenses/create?reimbursement=yes&from=${reimbursement.from}&to=${reimbursement.to}&amount=${reimbursement.amount}`}
            >
              {t('markAsPaid')}
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  )
}
