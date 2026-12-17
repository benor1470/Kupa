import { AccessSettings } from '@/lib/access'
import { logActivity } from '@/lib/api'
import { ActivityType } from '@/lib/types'
import { Transaction } from '@google-cloud/firestore'
import { TRPCError } from '@trpc/server'

export function requireAdmin(access: { isAdmin: boolean }) {
  if (!access.isAdmin)
    throw new TRPCError({ code: 'FORBIDDEN', message: 'ADMIN_REQUIRED' })
}

/**
 * Logs a change to who can get in. Codes never go in the log, and neither do
 * participants' email addresses: only which participants' accounts changed.
 */
export function logAccessChange(
  groupId: string,
  tx: Transaction,
  change:
    | { before: AccessSettings; after: AccessSettings }
    | { rotatedCodeFor: string },
) {
  const data =
    'rotatedCodeFor' in change
      ? { rotatedCodeFor: change.rotatedCodeFor }
      : {
          modeBefore: change.before.mode,
          modeAfter: change.after.mode,
          adminsBefore: change.before.admins,
          adminsAfter: change.after.admins,
          participantAccountsChanged: Array.from(
            new Set([
              ...Object.keys(change.before.participantEmails),
              ...Object.keys(change.after.participantEmails),
            ]),
          ).filter(
            (id) =>
              change.before.participantEmails[id] !==
              change.after.participantEmails[id],
          ),
        }
  logActivity(
    groupId,
    ActivityType.UPDATE_ACCESS,
    { data: JSON.stringify(data) },
    tx,
  )
}
