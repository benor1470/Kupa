import { grantCookieName, redeemAccessCode } from '@/lib/access'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Codes are 8 characters from 31, so guessing one is hopeless as long as
// guesses are slowed down. Each wrong code waits a moment before answering.
const WRONG_CODE_DELAY_MS = 1500

/** Opens a group on this device with the code its admin gave out. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const { groupId } = await params
  const body = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null
  const code = typeof body?.code === 'string' ? body.code : ''
  const result = code ? await redeemAccessCode(groupId, code) : null
  if (!result) {
    await new Promise((resolve) => setTimeout(resolve, WRONG_CODE_DELAY_MS))
    return NextResponse.json({ error: 'Wrong code' }, { status: 403 })
  }
  const response = NextResponse.json({ participantId: result.participantId })
  response.cookies.set(grantCookieName(groupId), result.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
  })
  return response
}
