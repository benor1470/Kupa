import { redirect } from 'next/navigation'

// Balances now open the overview tab, above the expenses.
export default async function BalancesPage({
  params,
}: {
  params: Promise<{ groupId: string }>
}) {
  const { groupId } = await params
  redirect(`/groups/${groupId}/expenses`)
}
