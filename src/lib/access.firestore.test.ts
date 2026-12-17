/**
 * @jest-environment node
 */
// Runs against the Firestore emulator, so it is skipped unless
// FIRESTORE_EMULATOR_HOST points at one.
import {
  AccessMode,
  AccessSettings,
  checkGroupAccess,
  claimGroupAdmin,
  getAccessAdminView,
  getAccessSettings,
  redeemAccessCode,
  rotateAccessCode,
  updateAccessSettings,
} from './access'
import { createGroup } from './api'
import { runAsActor } from './auth/actor'
import { hashToken } from './auth/tokens'
import { getDb, grantsCollection } from './firestore'

jest.mock('./random', () => ({
  randomId: () => require('node:crypto').randomUUID().replace(/-/g, ''),
}))

let signInEnabled = true
jest.mock('./auth/config', () => ({
  isSignInEnabled: () => signInEnabled,
  getFirebaseWebConfig: () => null,
}))

process.env.FIRESTORE_PROJECT_ID ||= 'demo-spliit'

const describeFirestore = process.env.FIRESTORE_EMULATOR_HOST
  ? describe
  : describe.skip

const admin = { uid: 'u-admin', email: 'Admin@Example.com', name: 'Admin' }
const stranger = { uid: 'u-x', email: 'x@example.com', name: null }
const noop = () => {}

describeFirestore('Group access (emulator)', () => {
  afterAll(() => getDb().terminate())
  beforeEach(() => {
    signInEnabled = true
  })

  async function setUp() {
    const group = await runAsActor(
      { uid: admin.uid, email: admin.email, participantId: null },
      () =>
        createGroup({
          name: 'Palermo',
          information: '',
          currency: '€',
          currencyCode: 'EUR',
          participants: [{ name: 'Ben' }, { name: 'Yuval' }],
        }),
    )
    const [ben, yuval] = ['Ben', 'Yuval'].map(
      (name) => group.participants.find((p) => p.name === name)!.id,
    )
    return { groupId: group.id, ben, yuval }
  }

  async function setMode(groupId: string, patch: Partial<AccessSettings>) {
    const current = (await getAccessSettings(groupId))!
    await updateAccessSettings(groupId, { ...current, ...patch }, noop)
  }

  it('makes the creator the admin and keeps the link enough by default', async () => {
    const { groupId } = await setUp()
    const settings = await getAccessSettings(groupId)
    expect(settings).toMatchObject({
      mode: AccessMode.LINK,
      admins: ['admin@example.com'],
    })
    const access = await checkGroupAccess(groupId, null, null)
    expect(access).toMatchObject({ allowed: true, isAdmin: false })
    expect((await checkGroupAccess(groupId, admin, null)).isAdmin).toBe(true)
  })

  it('refuses an id that is not a group id', async () => {
    const access = await checkGroupAccess('', null, null)
    expect(access.allowed).toBe(false)
  })

  it('lets everyone in when sign-in is off, whatever the mode', async () => {
    const { groupId } = await setUp()
    await setMode(groupId, { mode: AccessMode.GROUP_CODE })
    signInEnabled = false
    expect((await checkGroupAccess(groupId, null, null)).allowed).toBe(true)
  })

  it('checks the group code, and a new code shuts out the old one', async () => {
    const { groupId } = await setUp()
    await setMode(groupId, { mode: AccessMode.GROUP_CODE })
    expect((await checkGroupAccess(groupId, stranger, null)).allowed).toBe(
      false,
    )
    expect((await checkGroupAccess(groupId, admin, null)).allowed).toBe(true)

    expect(await redeemAccessCode(groupId, 'WRONG-CODE')).toBeNull()
    const view = await getAccessAdminView(groupId)
    const typed = view.groupCode!.toLowerCase().replace('-', ' ')
    const redeemed = await redeemAccessCode(groupId, typed)
    expect(redeemed).not.toBeNull()
    expect(
      (await checkGroupAccess(groupId, null, redeemed!.token)).allowed,
    ).toBe(true)

    await rotateAccessCode(groupId, null, noop)
    expect(
      (await checkGroupAccess(groupId, null, redeemed!.token)).allowed,
    ).toBe(false)
    expect(await redeemAccessCode(groupId, view.groupCode!)).toBeNull()

    // The old device's access is kept on record, not deleted.
    const grant = await grantsCollection(groupId)
      .doc(hashToken(redeemed!.token))
      .get()
    expect(grant.exists).toBe(true)

    const newCode = (await getAccessAdminView(groupId)).groupCode!
    expect(newCode).not.toBe(view.groupCode)
    expect(await redeemAccessCode(groupId, newCode)).not.toBeNull()
  })

  it('ties a personal code to its participant', async () => {
    const { groupId, ben, yuval } = await setUp()
    await setMode(groupId, { mode: AccessMode.PARTICIPANT_CODE })
    const view = await getAccessAdminView(groupId)
    const code = (id: string) =>
      view.participants.find((p) => p.id === id)!.code!
    expect(code(ben)).not.toBe(code(yuval))

    const benDevice = (await redeemAccessCode(groupId, code(ben)))!
    const yuvalDevice = (await redeemAccessCode(groupId, code(yuval)))!
    expect(benDevice.participantId).toBe(ben)
    expect(
      await checkGroupAccess(groupId, null, benDevice.token),
    ).toMatchObject({ allowed: true, participantId: ben })

    await rotateAccessCode(groupId, ben, noop)
    expect(
      (await checkGroupAccess(groupId, null, benDevice.token)).allowed,
    ).toBe(false)
    expect(
      await checkGroupAccess(groupId, null, yuvalDevice.token),
    ).toMatchObject({ allowed: true, participantId: yuval })
  })

  it('lets in only the Google accounts the admin listed', async () => {
    const { groupId, yuval } = await setUp()
    await setMode(groupId, {
      mode: AccessMode.SIGN_IN,
      participantEmails: { [yuval]: ' Yuval@Example.com ' },
    })
    const yuvalUser = { uid: 'u-y', email: 'yuval@example.com', name: null }
    expect(await checkGroupAccess(groupId, yuvalUser, null)).toMatchObject({
      allowed: true,
      participantId: yuval,
    })
    expect((await checkGroupAccess(groupId, stranger, null)).allowed).toBe(
      false,
    )
    expect((await checkGroupAccess(groupId, null, null)).allowed).toBe(false)
  })

  it('needs at least one admin, and only an admin-less group can be claimed', async () => {
    const { groupId } = await setUp()
    await expect(
      updateAccessSettings(
        groupId,
        { mode: AccessMode.LINK, admins: [], participantEmails: {} },
        noop,
      ),
    ).rejects.toThrow()
    await expect(
      claimGroupAdmin(groupId, stranger.email, noop),
    ).rejects.toThrow()

    const orphan = await createGroup({
      name: 'No admin',
      information: '',
      currency: '€',
      currencyCode: 'EUR',
      participants: [{ name: 'A' }],
    })
    expect((await checkGroupAccess(orphan.id, stranger, null)).canClaim).toBe(
      true,
    )
    await claimGroupAdmin(orphan.id, stranger.email, noop)
    expect((await checkGroupAccess(orphan.id, stranger, null)).isAdmin).toBe(
      true,
    )
  })
})
