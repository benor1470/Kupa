import { currentActor } from '@/lib/auth/actor'
import { isSignInEnabled } from '@/lib/auth/config'
import { SignedInUser } from '@/lib/auth/id-token'
import {
  hashToken,
  newAccessCode,
  newToken,
  sameAccessCode,
} from '@/lib/auth/tokens'
import {
  accessSecretsDoc,
  getDb,
  grantsCollection,
  groupDoc,
  isValidId,
  participantsCollection,
} from '@/lib/firestore'
import { Transaction } from '@google-cloud/firestore'

/**
 * How people get into a group:
 * - LINK: anyone with the group's link, as in the original app.
 * - GROUP_CODE: anyone who types the group's code once on their device.
 * - PARTICIPANT_CODE: each participant has a code of their own, and acts as
 *   that participant.
 * - SIGN_IN: each participant signs in with the Google account the admin
 *   gave them, and acts as that participant.
 * The group's admins sign in with Google and always get in.
 */
export const AccessMode = {
  LINK: 'LINK',
  GROUP_CODE: 'GROUP_CODE',
  PARTICIPANT_CODE: 'PARTICIPANT_CODE',
  SIGN_IN: 'SIGN_IN',
} as const
export type AccessMode = (typeof AccessMode)[keyof typeof AccessMode]
export const ACCESS_MODES = Object.values(AccessMode)

/** Kept on the group document. Nothing here is secret. */
export type AccessSettings = {
  mode: AccessMode
  /** Google accounts that manage the group, lower case. */
  admins: string[]
  /** For SIGN_IN: the Google account of each participant, lower case. */
  participantEmails: Record<string, string>
}

/** Kept apart, and only ever shown to the group's admins. */
type AccessSecrets = {
  groupCode: string | null
  groupCodeVersion: number
  participantCodes: Record<string, { code: string; version: number }>
}

export const DEFAULT_ACCESS: AccessSettings = {
  mode: AccessMode.LINK,
  admins: [],
  participantEmails: {},
}

/** The cookie that holds a device's access to one group. */
export const grantCookieName = (groupId: string) => `kupa_access_${groupId}`

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

function readSettings(data: Record<string, any> | undefined): AccessSettings {
  const access = data?.access
  if (!access || typeof access !== 'object') return DEFAULT_ACCESS
  return {
    mode: ACCESS_MODES.includes(access.mode) ? access.mode : AccessMode.LINK,
    admins: Array.isArray(access.admins)
      ? access.admins.filter((e: unknown) => typeof e === 'string')
      : [],
    participantEmails:
      access.participantEmails && typeof access.participantEmails === 'object'
        ? access.participantEmails
        : {},
  }
}

function readSecrets(data: Record<string, any> | undefined): AccessSecrets {
  return {
    groupCode: typeof data?.groupCode === 'string' ? data.groupCode : null,
    groupCodeVersion:
      typeof data?.groupCodeVersion === 'number' ? data.groupCodeVersion : 0,
    participantCodes:
      data?.participantCodes && typeof data.participantCodes === 'object'
        ? data.participantCodes
        : {},
  }
}

export async function getAccessSettings(
  groupId: string,
): Promise<AccessSettings | null> {
  if (!isValidId(groupId)) return null
  const snapshot = await groupDoc(groupId).get()
  if (!snapshot.exists) return null
  return readSettings(snapshot.data())
}

export type GroupAccess = {
  allowed: boolean
  isAdmin: boolean
  /** True when the group has no admin yet, so a signed-in user may claim it. */
  canClaim: boolean
  mode: AccessMode
  /** The participant the device or account is tied to, if the mode ties one. */
  participantId: string | null
  user: SignedInUser | null
}

/**
 * Decides whether a request may use a group. Admins always may. Otherwise it
 * depends on the group's mode: the link alone, a code entered on this device,
 * or a Google account the admin listed.
 */
export async function checkGroupAccess(
  groupId: string,
  user: SignedInUser | null,
  grantToken: string | null | undefined,
): Promise<GroupAccess> {
  if (!isValidId(groupId))
    return {
      allowed: false,
      isAdmin: false,
      canClaim: false,
      mode: AccessMode.LINK,
      participantId: null,
      user,
    }
  const settings = (await getAccessSettings(groupId)) ?? DEFAULT_ACCESS
  const email = user ? normalizeEmail(user.email) : null
  const isAdmin = !!email && settings.admins.includes(email)
  const base = {
    isAdmin,
    canClaim: settings.admins.length === 0,
    mode: settings.mode,
    user,
  }

  // With sign-in off, there are no admins and no codes: the link is enough.
  if (!isSignInEnabled() || settings.mode === AccessMode.LINK)
    return { ...base, allowed: true, participantId: null }
  if (isAdmin) return { ...base, allowed: true, participantId: null }

  if (settings.mode === AccessMode.SIGN_IN) {
    const participantId =
      Object.entries(settings.participantEmails).find(
        ([, participantEmail]) => participantEmail === email,
      )?.[0] ?? null
    return { ...base, allowed: participantId !== null, participantId }
  }

  const grant = await readGrant(groupId, grantToken)
  if (!grant) return { ...base, allowed: false, participantId: null }
  const secrets = readSecrets((await accessSecretsDoc(groupId).get()).data())

  if (settings.mode === AccessMode.GROUP_CODE) {
    const valid =
      grant.kind === 'GROUP' && grant.version === secrets.groupCodeVersion
    return { ...base, allowed: valid, participantId: null }
  }

  // PARTICIPANT_CODE
  const current =
    grant.participantId !== null
      ? secrets.participantCodes[grant.participantId]
      : undefined
  const valid =
    grant.kind === 'PARTICIPANT' &&
    current !== undefined &&
    current.version === grant.version
  return {
    ...base,
    allowed: valid,
    participantId: valid ? grant.participantId : null,
  }
}

type Grant = {
  kind: 'GROUP' | 'PARTICIPANT'
  participantId: string | null
  version: number
}

async function readGrant(
  groupId: string,
  token: string | null | undefined,
): Promise<Grant | null> {
  if (!token || token.length > 200) return null
  const snapshot = await grantsCollection(groupId).doc(hashToken(token)).get()
  const data = snapshot.data()
  if (!snapshot.exists || !data || data.revokedAt) return null
  return {
    kind: data.kind,
    participantId: data.participantId ?? null,
    version: typeof data.version === 'number' ? data.version : -1,
  }
}

/**
 * Saves the codes. Codes are only ever added or replaced by newer versions,
 * never removed, so the whole record is written each time.
 */
function writeSecrets(
  tx: Transaction,
  groupId: string,
  exists: boolean,
  secrets: AccessSecrets,
) {
  const ref = accessSecretsDoc(groupId)
  if (exists) tx.update(ref, { ...secrets })
  else tx.create(ref, secrets)
}

/**
 * Checks a code typed on a device. On a match, records a grant for that
 * device and returns its token, for a cookie. Only the token's hash is kept.
 */
export async function redeemAccessCode(
  groupId: string,
  code: string,
): Promise<{ token: string; participantId: string | null } | null> {
  if (!isValidId(groupId) || code.length > 40) return null
  const settings = await getAccessSettings(groupId)
  if (!settings) return null
  const secrets = readSecrets((await accessSecretsDoc(groupId).get()).data())

  let grant: Grant | null = null
  if (
    settings.mode === AccessMode.GROUP_CODE &&
    secrets.groupCode &&
    sameAccessCode(code, secrets.groupCode)
  ) {
    grant = {
      kind: 'GROUP',
      participantId: null,
      version: secrets.groupCodeVersion,
    }
  } else if (settings.mode === AccessMode.PARTICIPANT_CODE) {
    for (const [participantId, entry] of Object.entries(
      secrets.participantCodes,
    )) {
      if (sameAccessCode(code, entry.code)) {
        grant = { kind: 'PARTICIPANT', participantId, version: entry.version }
        break
      }
    }
  }
  if (!grant) return null

  const token = newToken()
  await grantsCollection(groupId)
    .doc(hashToken(token))
    .create({ ...grant, createdAt: new Date(), revokedAt: null })
  return { token, participantId: grant.participantId }
}

/**
 * What an admin sees: the settings, the codes, and who the participants are.
 * In PARTICIPANT_CODE mode, participants added since get their code here.
 */
export async function getAccessAdminView(groupId: string) {
  const settings = (await getAccessSettings(groupId)) ?? DEFAULT_ACCESS
  const { secrets, participants } = await getDb().runTransaction(async (tx) => {
    const [secretsSnapshot, participantsSnapshot] = await Promise.all([
      tx.get(accessSecretsDoc(groupId)),
      tx.get(participantsCollection(groupId)),
    ])
    const secrets = readSecrets(secretsSnapshot.data())
    const participants = participantsSnapshot.docs
      .map((doc) => ({ ...doc.data(), id: doc.id }) as Record<string, any>)
      .filter((p) => !p.deletedAt)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    if (settings.mode === AccessMode.PARTICIPANT_CODE) {
      const missing = participants.filter(
        (p) => !secrets.participantCodes[p.id],
      )
      if (missing.length > 0) {
        for (const p of missing)
          secrets.participantCodes[p.id] = { code: newAccessCode(), version: 0 }
        writeSecrets(tx, groupId, secretsSnapshot.exists, secrets)
      }
    }
    return { secrets, participants }
  })
  return {
    settings,
    groupCode: secrets.groupCode,
    participants: participants.map((p) => ({
      id: p.id as string,
      name: p.name as string,
      email: settings.participantEmails[p.id] ?? null,
      code: secrets.participantCodes[p.id]?.code ?? null,
    })),
  }
}

/**
 * Changes how people get into the group. Codes are created for whatever the
 * new mode needs, and kept: switching back gives the same codes.
 * Returns the settings before and after, for the audit log.
 */
export async function updateAccessSettings(
  groupId: string,
  next: AccessSettings,
  onWrite: (
    tx: Transaction,
    change: { before: AccessSettings; after: AccessSettings },
  ) => void,
) {
  return getDb().runTransaction(async (tx) => {
    const groupRef = groupDoc(groupId)
    const secretsRef = accessSecretsDoc(groupId)
    const [groupSnapshot, secretsSnapshot] = await Promise.all([
      tx.get(groupRef),
      tx.get(secretsRef),
    ])
    if (!groupSnapshot.exists) throw new Error('Invalid group ID')
    const before = readSettings(groupSnapshot.data())
    const secrets = readSecrets(secretsSnapshot.data())

    const after: AccessSettings = {
      mode: next.mode,
      admins: Array.from(new Set(next.admins.map(normalizeEmail))).filter(
        Boolean,
      ),
      participantEmails: Object.fromEntries(
        Object.entries(next.participantEmails)
          .map(([id, email]) => [id, normalizeEmail(email)] as const)
          .filter(([, email]) => email.length > 0),
      ),
    }
    if (after.admins.length === 0)
      throw new Error('A group needs at least one admin')

    if (after.mode === AccessMode.GROUP_CODE && !secrets.groupCode)
      secrets.groupCode = newAccessCode()
    if (after.mode === AccessMode.PARTICIPANT_CODE) {
      const participants = await tx.get(participantsCollection(groupId))
      for (const doc of participants.docs) {
        if (!secrets.participantCodes[doc.id])
          secrets.participantCodes[doc.id] = {
            code: newAccessCode(),
            version: 0,
          }
      }
    }

    tx.update(groupRef, { access: after })
    writeSecrets(tx, groupId, secretsSnapshot.exists, secrets)
    onWrite(tx, { before, after })
    return { before, after }
  })
}

/**
 * Gives the group (or one participant) a new code. Devices that got in with
 * the old one need the new one; their old access stays on record, unused.
 */
export async function rotateAccessCode(
  groupId: string,
  participantId: string | null,
  onWrite: (tx: Transaction) => void,
) {
  return getDb().runTransaction(async (tx) => {
    const snapshot = await tx.get(accessSecretsDoc(groupId))
    const secrets = readSecrets(snapshot.data())
    if (participantId === null) {
      secrets.groupCode = newAccessCode()
      secrets.groupCodeVersion += 1
    } else {
      const current = secrets.participantCodes[participantId]
      secrets.participantCodes[participantId] = {
        code: newAccessCode(),
        version: (current?.version ?? -1) + 1,
      }
    }
    writeSecrets(tx, groupId, snapshot.exists, secrets)
    onWrite(tx)
  })
}

/** Makes a signed-in user the admin of a group that has none yet. */
export async function claimGroupAdmin(
  groupId: string,
  email: string,
  onWrite: (
    tx: Transaction,
    change: { before: AccessSettings; after: AccessSettings },
  ) => void,
) {
  return getDb().runTransaction(async (tx) => {
    const ref = groupDoc(groupId)
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) throw new Error('Invalid group ID')
    const settings = readSettings(snapshot.data())
    if (settings.admins.length > 0)
      throw new Error('This group already has an admin')
    const after = { ...settings, admins: [normalizeEmail(email)] }
    tx.update(ref, { access: after })
    onWrite(tx, { before: settings, after })
    return { before: settings, after }
  })
}

/** The email of whoever is signed in for this request, for the audit log. */
export function actorEmail() {
  return currentActor()?.email ?? null
}
