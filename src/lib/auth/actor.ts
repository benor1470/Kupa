import { AsyncLocalStorage } from 'async_hooks'

/**
 * Who is acting, for the audit log: the signed-in account, if any, and the
 * participant the access check tied them to, if any. When set, that
 * participant is the one the log names, whatever the browser claimed.
 */
export type Actor = {
  uid: string | null
  email: string | null
  participantId: string | null
}

const storage = new AsyncLocalStorage<Actor>()

export function runAsActor<T>(actor: Actor, fn: () => T): T {
  return storage.run(actor, fn)
}

export function currentActor(): Actor | undefined {
  return storage.getStore()
}
