/**
 * Kupa's text format for expenses, read by the import screen and written by
 * the text export, so an export can be imported again as it is.
 *
 * One expense per line; its parts are separated by a vertical bar:
 *
 *   2026-12-17 13:30 | פיצה | 23.00 EUR | שילם: דקל | עבור: כולם
 *   17/12/2026 | טיסה | 347 | שילם: בן אור | עבור: בן אור=200, אסף=147
 *   מלון | 300 USD | שער: 0.92 | שילם: אסף | עבור: אסף×2, דקל
 *
 * Parts without a key come in this order: an optional date (with an optional
 * time), the title, the amount, and who paid. Every other part has a key:
 * date, time, paid by, for, category, notes, currency, rate, original,
 * type (reimbursement) and review, in Hebrew or in English. Lines that start
 * with # are skipped.
 *
 * "For" is everyone by default. A list of names splits evenly among them;
 * name×2 splits by shares, name=60% by percentage and name=12.50 by amount
 * (in the group's currency). The kinds can't be mixed on one line.
 *
 * A backslash keeps a character as it is: \| for a bar, \, for a comma in a
 * name, \n for a new line and \\ for a backslash.
 *
 * The older format still works: title; amount; payer (or tabs).
 */
import { getCurrency } from './currency'
import { convertToGroupCurrency } from './currency-conversion'

export const MAX_IMPORT_LINES = 200
const MAX_AMOUNT = 10_000_000_00
const NOTES_MAX = 5_000

export type ImportSplitMode =
  'EVENLY' | 'BY_SHARES' | 'BY_PERCENTAGE' | 'BY_AMOUNT'

export type ImportLine = {
  /** 1-based line number in the pasted text. */
  line: number
  /** YYYY-MM-DD, or null to use the date chosen on the screen. */
  date: string | null
  /** HH:MM, or null. */
  time: string | null
  title: string
  /** In the group currency's minor units. */
  amount: number
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: string | null
  payerName: string
  splitMode: ImportSplitMode
  /**
   * Who it is for, with shares as the app stores them: 100 each when even,
   * shares×100, basis points, or minor units. Null means everyone, evenly.
   */
  paidFor: { name: string; shares: number }[] | null
  categoryName: string | null
  notes: string | null
  isReimbursement: boolean
  /** Null to use the choice made on the screen. */
  needsReview: boolean | null
}

export type ImportLineError = { line: number; text: string; error: string }

type Key =
  | 'date'
  | 'time'
  | 'title'
  | 'amount'
  | 'payer'
  | 'for'
  | 'category'
  | 'notes'
  | 'currency'
  | 'rate'
  | 'original'
  | 'type'
  | 'review'

const KEYS: Record<Key, string[]> = {
  date: ['תאריך', 'date'],
  time: ['שעה', 'time'],
  title: ['תיאור', 'שם', 'title', 'description'],
  amount: ['סכום', 'מחיר', 'amount', 'price'],
  payer: ['שילם', 'שילמה', 'משלם', 'paid by', 'payer', 'paid'],
  for: ['עבור', 'for', 'split'],
  category: ['קטגוריה', 'category'],
  notes: ['הערה', 'הערות', 'notes', 'note'],
  currency: ['מטבע', 'currency'],
  rate: ['שער', 'rate'],
  original: ['מקור', 'original'],
  type: ['סוג', 'type'],
  review: ['בדיקה', 'לבדיקה', 'review'],
}

/** The keys the export writes. */
export const EXPORT_KEYS = {
  payer: 'שילם',
  for: 'עבור',
  category: 'קטגוריה',
  notes: 'הערה',
  rate: 'שער',
  original: 'מקור',
  type: 'סוג',
  review: 'בדיקה',
  everyone: 'כולם',
  reimbursement: 'החזר',
  yes: 'כן',
} as const

const keyOf = (text: string): Key | null => {
  const normalized = text.trim().replace(/\s+/g, ' ').toLowerCase()
  for (const key of Object.keys(KEYS) as Key[])
    if (KEYS[key].includes(normalized)) return key
  return null
}

const EVERYONE = ['כולם', 'כולן', 'הכל', 'all', 'everyone']
const YES = ['כן', 'yes', 'true', '1', 'v', '✓']
const NO = ['לא', 'no', 'false', '0']
const REIMBURSEMENT = ['החזר', 'reimbursement', 'repayment', 'העברה']
const EXPENSE = ['הוצאה', 'expense']

const CURRENCY_SIGNS: [string, string][] = [
  ['ש"ח', 'ILS'],
  ['ש״ח', 'ILS'],
  ['שח', 'ILS'],
  ['€', 'EUR'],
  ['$', 'USD'],
  ['₪', 'ILS'],
  ['£', 'GBP'],
  ['¥', 'JPY'],
]

/** Splits on `separator` where it isn't escaped by a backslash. */
function splitUnescaped(text: string, separator: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\\' && i + 1 < text.length) {
      current += char + text[i + 1]
      i++
    } else if (char === separator) {
      parts.push(current)
      current = ''
    } else current += char
  }
  parts.push(current)
  return parts
}

function unescape(text: string): string {
  return text.replace(/\\(.)/g, (_, char: string) =>
    char === 'n' ? '\n' : char,
  )
}

/** Escapes a value for the export. In a name list, commas are escaped too. */
export function escapePart(text: string, inList = false): string {
  let escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '\\n')
  if (inList) escaped = escaped.replace(/,/g, '\\,')
  return escaped
}

/** Names compare without case or extra spaces. */
export function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ')

/**
 * Reads a decimal number as typed: a comma is a thousands separator when the
 * number also has a dot or more than one comma, and a decimal comma otherwise.
 */
function readDecimal(text: string): string | null {
  let value = text.replace(/\s/g, '')
  const commas = (value.match(/,/g) ?? []).length
  if (value.includes('.') || commas > 1) value = value.replace(/,/g, '')
  else value = value.replace(',', '.')
  return /^-?\d+(\.\d+)?$/.test(value) ? value : null
}

/** An amount in minor units, with no more decimals than the currency has. */
function toMinorUnits(decimal: string, digits: number): number | null {
  const [, fraction = ''] = decimal.split('.')
  if (fraction.length > digits) return null
  const amount = Math.round(Number(decimal) * 10 ** digits)
  return Number.isFinite(amount) ? amount : null
}

/** An amount with an optional currency: "23", "€23", "23.00 EUR", "50 ₪". */
export function parseMoney(
  text: string,
): { value: string; currency: string | null } | null {
  let rest = text.trim()
  let currency: string | null = null
  const code = rest.match(/^[A-Za-z]{3}(?=[\s\d-])|[A-Za-z]{3}$/)
  if (code) {
    currency = code[0].toUpperCase()
    rest = rest.replace(code[0], '')
  } else {
    for (const [sign, signCode] of CURRENCY_SIGNS) {
      if (rest.includes(sign)) {
        currency = signCode
        rest = rest.replace(sign, '')
        break
      }
    }
  }
  const value = readDecimal(rest)
  return value === null ? null : { value, currency }
}

/** An amount in cents, never zero; null when it can't be read. */
export function parseAmount(text: string): number | null {
  const money = parseMoney(text)
  if (!money) return null
  const amount = toMinorUnits(money.value, 2)
  return amount === null || amount === 0 ? null : amount
}

const pad = (n: number) => String(n).padStart(2, '0')

function readTime(text: string): string | null {
  const match = text.trim().match(/^(\d{1,2})[:.](\d{2})$/)
  if (!match) return null
  const [hours, minutes] = [Number(match[1]), Number(match[2])]
  return hours < 24 && minutes < 60 ? `${pad(hours)}:${pad(minutes)}` : null
}

/** "2026-12-17", "17/12/2026", "17.12.26", each with an optional time. */
function readDate(text: string): { date: string; time: string | null } | null {
  const match = text
    .trim()
    .match(
      /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2}))(?:[ T]+(\d{1,2}[:.]\d{2}))?$/,
    )
  if (!match) return null
  const year = match[1]
    ? Number(match[1])
    : match[6].length === 2
      ? 2000 + Number(match[6])
      : Number(match[6])
  const month = Number(match[2] ?? match[5])
  const day = Number(match[3] ?? match[4])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null
  const time = match[7] ? readTime(match[7]) : null
  if (match[7] && !time) return null
  return { date: `${year}-${pad(month)}-${pad(day)}`, time }
}

export type FormatOptions = {
  /** The group's currency code; null when the group uses a custom symbol. */
  groupCurrencyCode: string | null
}

function digitsOf(code: string | null) {
  return code ? getCurrency(code).decimal_digits : 2
}

class LineError extends Error {}
function fail(error: string): never {
  throw new LineError(error)
}

function parseSplit(
  text: string,
  amount: number,
  groupDigits: number,
): Pick<ImportLine, 'splitMode' | 'paidFor'> {
  const value = text.trim()
  if (!value || EVERYONE.includes(value.toLowerCase()))
    return { splitMode: 'EVENLY', paidFor: null }
  const entries = splitUnescaped(value, ',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  let mode: ImportSplitMode | null = null
  const paidFor = entries.map((entry) => {
    let entryMode: ImportSplitMode = 'EVENLY'
    let name = entry
    let shares = 100
    const byValue = entry.match(/^(.*?)\s*=\s*([^=]+)$/)
    const byShares = entry.match(/^(.*?)\s*[×xX*]\s*(\d+(?:[.,]\d+)?)$/)
    if (byValue) {
      name = byValue[1]
      const raw = byValue[2].trim()
      if (raw.endsWith('%')) {
        entryMode = 'BY_PERCENTAGE'
        const percent = readDecimal(raw.slice(0, -1))
        const basisPoints = percent === null ? null : toMinorUnits(percent, 2)
        if (basisPoints === null || basisPoints <= 0) fail('splitValue')
        shares = basisPoints
      } else {
        entryMode = 'BY_AMOUNT'
        const money = parseMoney(raw)
        const minor = money ? toMinorUnits(money.value, groupDigits) : null
        if (minor === null || minor <= 0) fail('splitValue')
        shares = minor
      }
    } else if (byShares && byShares[1].trim()) {
      entryMode = 'BY_SHARES'
      name = byShares[1]
      shares = Math.round(Number(byShares[2].replace(',', '.')) * 100)
      if (!(shares > 0)) fail('splitValue')
    }
    name = cleanName(unescape(name))
    if (!name || name.length > 50) fail('splitName')
    // A plain name next to name×2 counts as one share.
    const sharesLike = (m: ImportSplitMode | null) =>
      m === 'EVENLY' || m === 'BY_SHARES'
    if (mode !== null && mode !== entryMode) {
      if (!(sharesLike(mode) && sharesLike(entryMode))) fail('splitMix')
      mode = 'BY_SHARES'
    } else mode = entryMode
    return { name, shares }
  })
  if (paidFor.length === 0) fail('splitName')
  const names = paidFor.map((p) => normalizeName(p.name))
  if (new Set(names).size !== names.length) fail('splitDuplicate')
  const sum = paidFor.reduce((total, p) => total + p.shares, 0)
  if (mode === 'BY_PERCENTAGE' && sum !== 10000) fail('percentSum')
  if (mode === 'BY_AMOUNT' && sum !== Math.abs(amount)) fail('amountSum')
  return { splitMode: mode ?? 'EVENLY', paidFor }
}

function parseLine(
  raw: string,
  line: number,
  options: FormatOptions,
): ImportLine {
  const parts = raw.includes('|')
    ? splitUnescaped(raw, '|')
    : raw.includes('\t')
      ? raw.split('\t')
      : raw.split(';')

  const keyed: Partial<Record<Key, string>> = {}
  const plain: string[] = []
  for (const part of parts) {
    const text = part.trim()
    if (!text) continue
    const match = text.match(/^([^:：]{1,20}?)\s*[:：]\s*([\s\S]*)$/)
    const key = match ? keyOf(match[1]) : null
    if (match && key) {
      if (keyed[key] !== undefined) fail('repeatedKey')
      keyed[key] = match[2]
    } else plain.push(text)
  }

  let date: string | null = null
  let time: string | null = null
  if (plain.length > 0 && keyed.date === undefined) {
    const leading = readDate(unescape(plain[0]))
    if (leading) {
      plain.shift()
      date = leading.date
      time = leading.time
    }
  }
  for (const key of ['title', 'amount', 'payer'] as const) {
    if (keyed[key] === undefined && plain.length > 0) keyed[key] = plain.shift()
  }
  if (plain.length > 0) fail('columns')

  if (keyed.date !== undefined) {
    const keyedDate = readDate(unescape(keyed.date))
    if (!keyedDate) fail('date')
    date = keyedDate.date
    time = keyedDate.time
  }
  if (keyed.time !== undefined) {
    time = readTime(unescape(keyed.time))
    if (!time) fail('time')
  }

  const title = cleanName(unescape(keyed.title ?? ''))
  if (title.length < 2 || title.length > 200) fail('title')

  const groupCode = options.groupCurrencyCode
  const groupDigits = digitsOf(groupCode)
  const money = keyed.amount ? parseMoney(unescape(keyed.amount)) : null
  if (!money) fail('amount')
  let currency = money.currency
  if (keyed.currency !== undefined) {
    const code = unescape(keyed.currency).trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(code) || (currency && currency !== code))
      fail('currency')
    currency = code
  }
  // A group with its own symbol has no currency code to convert from.
  if (!groupCode) currency = null
  const foreign = currency !== null && currency !== groupCode

  let rate: string | null = null
  if (keyed.rate !== undefined) {
    rate = readDecimal(unescape(keyed.rate))
    if (rate === null || !(Number(rate) > 0)) fail('rate')
  }

  let amount: number | null
  let originalAmount: number | null = null
  let originalCurrency: string | null = null
  if (keyed.original !== undefined) {
    // The amount is in the group's currency, and this is what was paid.
    if (foreign) fail('currency')
    const original = parseMoney(unescape(keyed.original))
    if (!original || !original.currency || !groupCode) fail('original')
    originalCurrency = original.currency
    originalAmount = toMinorUnits(original.value, digitsOf(originalCurrency))
    if (originalAmount === null || originalAmount === 0) fail('original')
    amount = toMinorUnits(money.value, groupDigits)
  } else if (foreign && groupCode) {
    if (rate === null) fail('rateRequired')
    originalCurrency = currency
    originalAmount = toMinorUnits(money.value, digitsOf(currency))
    if (originalAmount === null) fail('amount')
    const converted = convertToGroupCurrency(
      Number(money.value),
      Number(rate),
      getCurrency(groupCode),
    )
    amount = converted === null ? null : toMinorUnits(converted, groupDigits)
  } else {
    if (rate !== null) fail('rate')
    amount = toMinorUnits(money.value, groupDigits)
  }
  if (amount === null || amount === 0 || Math.abs(amount) > MAX_AMOUNT)
    fail('amount')

  const payerName = cleanName(unescape(keyed.payer ?? ''))
  if (!payerName || payerName.length > 50) fail('payer')

  const split = parseSplit(keyed.for ?? '', amount, groupDigits)

  const categoryName = cleanName(unescape(keyed.category ?? '')) || null
  if (categoryName && categoryName.length > 50) fail('category')
  const notes = unescape(keyed.notes ?? '').trim() || null
  if (notes && notes.length > NOTES_MAX) fail('notes')

  let isReimbursement = false
  if (keyed.type !== undefined) {
    const type = unescape(keyed.type).trim().toLowerCase()
    if (REIMBURSEMENT.includes(type)) isReimbursement = true
    else if (!EXPENSE.includes(type)) fail('type')
  }
  if (isReimbursement && amount < 0) fail('type')

  let needsReview: boolean | null = null
  if (keyed.review !== undefined) {
    const review = unescape(keyed.review).trim().toLowerCase()
    if (YES.includes(review)) needsReview = true
    else if (NO.includes(review)) needsReview = false
    else fail('review')
  }

  return {
    line,
    date,
    time,
    title,
    amount,
    originalAmount,
    originalCurrency,
    conversionRate: originalCurrency ? rate : null,
    payerName,
    ...split,
    categoryName,
    notes,
    isReimbursement,
    needsReview,
  }
}

export function parseImportText(
  text: string,
  options: FormatOptions = { groupCurrencyCode: null },
): { lines: ImportLine[]; errors: ImportLineError[] } {
  const lines: ImportLine[] = []
  const errors: ImportLineError[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    try {
      lines.push(parseLine(trimmed, line, options))
    } catch (error) {
      if (!(error instanceof LineError)) throw error
      errors.push({ line, text: raw, error: error.message })
    }
  })
  if (lines.length > MAX_IMPORT_LINES)
    errors.push({ line: 0, text: '', error: 'tooMany' })
  return { lines, errors }
}

export type ExportExpense = {
  date: string
  time: string | null
  title: string
  amount: number
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: string | null
  payerName: string
  splitMode: ImportSplitMode
  paidFor: { name: string; shares: number }[]
  /** True when it is split evenly among the whole group. */
  forEveryone: boolean
  categoryName: string | null
  notes: string | null
  isReimbursement: boolean
  needsReview: boolean
}

const trimZeros = (value: string) =>
  value.includes('.') ? value.replace(/\.?0+$/, '') : value

function formatMinor(amount: number, digits: number) {
  return (amount / 10 ** digits).toFixed(digits)
}

/** One line of the text format, which `parseImportText` reads back. */
export function formatExpenseLine(
  expense: ExportExpense,
  options: FormatOptions,
): string {
  const groupCode = options.groupCurrencyCode
  const groupDigits = digitsOf(groupCode)
  const withCode = (amount: string, code: string | null) =>
    code ? `${amount} ${code}` : amount
  const parts = [
    expense.time ? `${expense.date} ${expense.time}` : expense.date,
    escapePart(expense.title),
  ]

  const groupAmount = withCode(
    formatMinor(expense.amount, groupDigits),
    groupCode,
  )
  const keyedParts: string[] = []
  if (
    groupCode &&
    expense.originalCurrency &&
    expense.originalAmount !== null &&
    expense.originalCurrency !== groupCode
  ) {
    const original = formatMinor(
      expense.originalAmount,
      digitsOf(expense.originalCurrency),
    )
    const converted =
      expense.conversionRate === null
        ? null
        : convertToGroupCurrency(
            Number(original),
            Number(expense.conversionRate),
            getCurrency(groupCode),
          )
    const rate = expense.conversionRate
      ? `${EXPORT_KEYS.rate}: ${trimZeros(expense.conversionRate)}`
      : null
    if (
      converted !== null &&
      toMinorUnits(converted, groupDigits) === expense.amount
    ) {
      parts.push(withCode(original, expense.originalCurrency))
    } else {
      // The amount was changed by hand after the conversion: keep both.
      parts.push(groupAmount)
      keyedParts.push(
        `${EXPORT_KEYS.original}: ${withCode(original, expense.originalCurrency)}`,
      )
    }
    if (rate) keyedParts.push(rate)
  } else parts.push(groupAmount)

  parts.push(`${EXPORT_KEYS.payer}: ${escapePart(expense.payerName)}`)

  const name = (n: string) => escapePart(n, true)
  const forText = (() => {
    if (expense.splitMode === 'EVENLY')
      return expense.forEveryone
        ? EXPORT_KEYS.everyone
        : expense.paidFor.map((p) => name(p.name)).join(', ')
    return expense.paidFor
      .map((p) => {
        switch (expense.splitMode) {
          case 'BY_SHARES':
            return `${name(p.name)}×${trimZeros((p.shares / 100).toFixed(2))}`
          case 'BY_PERCENTAGE':
            return `${name(p.name)}=${trimZeros((p.shares / 100).toFixed(2))}%`
          default:
            return `${name(p.name)}=${formatMinor(p.shares, groupDigits)}`
        }
      })
      .join(', ')
  })()
  parts.push(`${EXPORT_KEYS.for}: ${forText}`)
  parts.push(...keyedParts)
  if (expense.categoryName)
    parts.push(`${EXPORT_KEYS.category}: ${escapePart(expense.categoryName)}`)
  if (expense.isReimbursement)
    parts.push(`${EXPORT_KEYS.type}: ${EXPORT_KEYS.reimbursement}`)
  if (expense.needsReview)
    parts.push(`${EXPORT_KEYS.review}: ${EXPORT_KEYS.yes}`)
  if (expense.notes)
    parts.push(`${EXPORT_KEYS.notes}: ${escapePart(expense.notes)}`)
  return parts.join(' | ')
}

/** The help at the top of an export. Its lines start with #, so import skips them. */
export const FORMAT_HELP = [
  '# קופה: הוצאה בכל שורה, והחלקים מופרדים ב- |',
  '# תאריך [שעה] | תיאור | סכום [מטבע] | שילם: שם | עבור: כולם',
  '# עבור: כולם, או שמות (חלוקה שווה), שם×2 (לפי חלקים), שם=60% (לפי אחוזים), שם=12.50 (לפי סכום)',
  '# עוד: קטגוריה, הערה, מטבע, שער, מקור, סוג: החזר, בדיקה: כן',
  '# \\| הוא קו בתוך טקסט, \\, פסיק בתוך שם, \\n שורה חדשה',
]
