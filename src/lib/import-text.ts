/**
 * Reads a pasted list of expenses, one per line: title, amount and who paid,
 * separated by semicolons, tabs or vertical bars. For example:
 *
 *   פיצה; 23.00; דקל
 *   Apartment; 1,008.27; אסף
 *
 * Amounts may carry a currency sign. A comma is a thousands separator when
 * the amount also has a dot, and a decimal comma otherwise.
 */

export type ImportLine = {
  /** 1-based line number in the pasted text. */
  line: number
  title: string
  /** In minor units (cents). */
  amount: number
  payerName: string
}

export type ImportLineError = { line: number; text: string; error: string }

export const MAX_IMPORT_LINES = 200

export function parseAmount(text: string): number | null {
  let value = text.replace(/[^\d.,-]/g, '')
  if (value.includes('.') && value.includes(','))
    value = value.replace(/,/g, '')
  else value = value.replace(',', '.')
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) return null
  const amount = Math.round(Number(value) * 100)
  return Number.isFinite(amount) && amount !== 0 ? amount : null
}

/** Names compare without case or extra spaces. */
export function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function parseImportText(text: string): {
  lines: ImportLine[]
  errors: ImportLineError[]
} {
  const lines: ImportLine[] = []
  const errors: ImportLineError[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    if (!raw.trim()) return
    const parts = raw.split(/[;\t|]/).map((part) => part.trim())
    if (parts.length !== 3)
      return errors.push({ line, text: raw, error: 'columns' })
    const [title, amountText, payerName] = parts
    const amount = parseAmount(amountText)
    if (title.length < 2 || title.length > 200)
      return errors.push({ line, text: raw, error: 'title' })
    if (amount === null || Math.abs(amount) > 10_000_000_00)
      return errors.push({ line, text: raw, error: 'amount' })
    if (!payerName || payerName.length > 50)
      return errors.push({ line, text: raw, error: 'payer' })
    lines.push({ line, title, amount, payerName })
  })
  if (lines.length > MAX_IMPORT_LINES)
    errors.push({ line: 0, text: '', error: 'tooMany' })
  return { lines, errors }
}
