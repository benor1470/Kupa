/**
 * Who this device acts as in a group. Every action in a group is done in a
 * participant's name, so a device must pick one before it can work there.
 */

export const activeUserKey = (groupId: string) => `${groupId}-activeUser`

/**
 * The participant this device acts as, or null when it still has to choose.
 *
 * A participant the access check ties to this device or account (a personal
 * code, or a Google account the admin listed) wins over a choice saved on the
 * device. A saved choice counts only while it names a participant of the
 * group: the old "nobody" choice, or a participant id from another group,
 * means the device has to choose again.
 */
export function resolveActiveUser(
  stored: string | null,
  participantIds: string[],
  linkedParticipantId?: string | null,
): string | null {
  if (linkedParticipantId && participantIds.includes(linkedParticipantId))
    return linkedParticipantId
  if (stored && participantIds.includes(stored)) return stored
  return null
}

/**
 * A choice made while creating the group, before it had an id: the creator's
 * participant name, kept under a temporary key. Returns its participant id.
 */
export function resolvePendingChoice(
  pendingName: string | null,
  participants: { id: string; name: string }[],
): string | null {
  if (!pendingName) return null
  return participants.find((p) => p.name === pendingName)?.id ?? null
}
