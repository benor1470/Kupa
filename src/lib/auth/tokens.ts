import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'

/** A random token for a cookie. Only its hash is stored. */
export function newToken() {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

// No 0/O, 1/I/L, so that a code read out loud is typed right.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** An access code, like 7K3M-QX9P. */
export function newAccessCode() {
  const chars = Array.from(
    { length: 8 },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  )
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

/** A code as typed, made comparable: no spaces or dashes, upper case. */
export function normalizeAccessCode(code: string) {
  return code.replace(/[\s-]/g, '').toUpperCase()
}

/** Compares two codes in constant time. */
export function sameAccessCode(a: string, b: string) {
  const left = Buffer.from(normalizeAccessCode(a))
  const right = Buffer.from(normalizeAccessCode(b))
  return left.length === right.length && timingSafeEqual(left, right)
}
