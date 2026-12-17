import {
  BulkWriter,
  DocumentReference,
  FieldValue,
  Firestore,
  Timestamp,
  Transaction,
  WriteBatch,
} from '@google-cloud/firestore'

// The app keeps its data in Firestore (Native mode), always from the server:
// no browser talks to the database, and firestore.rules refuses every client.
//
// Layout, everything under one group document:
//   groups/{groupId}                       the group
//   groups/{groupId}/participants/{id}     its participants
//   groups/{groupId}/expenses/{id}         its expenses, with their split
//                                          rows and documents embedded
//   groups/{groupId}/activities/{id}       the audit log, create-only
//
// Nothing is ever deleted, at three levels: the code never calls delete; the
// client below refuses every delete, should one be added by mistake; and in
// production the service account's role has no permission to delete
// documents (see docs/firestore.md).

export class DeleteForbiddenError extends Error {
  constructor(what: string) {
    super(
      `${what} is not allowed: this database is append-only. Mark the record as deleted instead.`,
    )
    this.name = 'DeleteForbiddenError'
  }
}

/**
 * Makes the Firestore client refuse every way it has to delete a document or
 * a field. Done once, for the whole process.
 */
function forbidDeletes() {
  const refuse = (what: string) =>
    function () {
      throw new DeleteForbiddenError(what)
    }
  const methods: [{ prototype: object }, string, string][] = [
    [DocumentReference, 'delete', 'Deleting a document'],
    [WriteBatch, 'delete', 'Deleting a document'],
    [Transaction, 'delete', 'Deleting a document'],
    [BulkWriter, 'delete', 'Deleting a document'],
    [Firestore, 'recursiveDelete', 'Deleting a collection'],
  ]
  for (const [type, method, what] of methods)
    Object.defineProperty(type.prototype, method, {
      value: refuse(what),
      configurable: false,
      writable: false,
    })
  Object.defineProperty(FieldValue, 'delete', {
    value: refuse('Deleting a field'),
    configurable: false,
    writable: false,
  })
}

const globalForFirestore = globalThis as unknown as {
  firestore?: Firestore
  firestoreDeletesForbidden?: boolean
}

if (!globalForFirestore.firestoreDeletesForbidden) {
  forbidDeletes()
  globalForFirestore.firestoreDeletesForbidden = true
}

function createFirestore() {
  return new Firestore({
    // Both fall back to the defaults: the project of the credentials (on
    // Cloud Run, the service's own project) and the "(default)" database.
    projectId: process.env.FIRESTORE_PROJECT_ID || undefined,
    databaseId: process.env.FIRESTORE_DATABASE_ID || undefined,
    ignoreUndefinedProperties: true,
  })
}

/** The Firestore client, created on first use (not at build time). */
export function getDb(): Firestore {
  if (!globalForFirestore.firestore)
    globalForFirestore.firestore = createFirestore()
  return globalForFirestore.firestore
}

/**
 * Whether an id from a URL or a form can name a document. A slash would make
 * it a path into another collection, so ids are restricted to the characters
 * the app itself mints (nanoid), with a little room for older ids.
 */
export function isValidId(id: unknown): id is string {
  return (
    typeof id === 'string' && id.length > 0 && /^[A-Za-z0-9_-]{1,64}$/.test(id)
  )
}

export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Timestamp) return value.toDate()
  if (value instanceof Date) return value
  if (typeof value === 'string' || typeof value === 'number')
    return new Date(value)
  return null
}

/** A calendar date, as stored ("YYYY-MM-DD"), from a form's date. */
export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** A stored calendar date, carried at UTC midnight as the app expects. */
export function fromDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

export const groupsCollection = () => getDb().collection('groups')
export const groupDoc = (groupId: string) => groupsCollection().doc(groupId)
export const participantsCollection = (groupId: string) =>
  groupDoc(groupId).collection('participants')
export const expensesCollection = (groupId: string) =>
  groupDoc(groupId).collection('expenses')
export const activitiesCollection = (groupId: string) =>
  groupDoc(groupId).collection('activities')
/** One document per bulk import of expenses, so an import never runs twice. */
export const importsCollection = (groupId: string) =>
  groupDoc(groupId).collection('imports')
/** The group's access codes. Only its admins are ever shown them. */
export const accessSecretsDoc = (groupId: string) =>
  groupDoc(groupId).collection('private').doc('access')
/** Access given by a code, one per browser, named by its token's hash. */
export const grantsCollection = (groupId: string) =>
  groupDoc(groupId).collection('grants')
/** Google sign-in sessions, named by their token's hash. */
export const sessionsCollection = () => getDb().collection('sessions')
