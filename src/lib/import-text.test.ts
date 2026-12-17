import {
  ExportExpense,
  formatExpenseLine,
  parseAmount,
  parseImportText,
} from './import-text'

const EUR = { groupCurrencyCode: 'EUR' }

describe('parseImportText', () => {
  it('still reads the short format: title, amount and payer', () => {
    const { lines, errors } = parseImportText(
      "מסעדה על אסף; 51.00; דקל\n\nסנדוויץ'גבינה מהבוקר\t5\tבן אור\nApartment | €1,008.27 | אסף",
      EUR,
    )
    expect(errors).toEqual([])
    expect(
      lines.map(({ line, title, amount, payerName, paidFor, date }) => ({
        line,
        title,
        amount,
        payerName,
        paidFor,
        date,
      })),
    ).toEqual([
      {
        line: 1,
        title: 'מסעדה על אסף',
        amount: 5100,
        payerName: 'דקל',
        paidFor: null,
        date: null,
      },
      {
        line: 3,
        title: "סנדוויץ'גבינה מהבוקר",
        amount: 500,
        payerName: 'בן אור',
        paidFor: null,
        date: null,
      },
      {
        line: 4,
        title: 'Apartment',
        amount: 100827,
        payerName: 'אסף',
        paidFor: null,
        date: null,
      },
    ])
  })

  it('reports lines it cannot read', () => {
    const { lines, errors } = parseImportText(
      'pizza 23 Dana\nx; 3; Dana\nTaxi; abc; Dana\nBus; 4;\na | b | c | d | e',
    )
    expect(lines).toEqual([])
    expect(errors.map((e) => [e.line, e.error])).toEqual([
      [1, 'amount'],
      [2, 'title'],
      [3, 'amount'],
      [4, 'payer'],
      [5, 'columns'],
    ])
  })

  it('reads date, time, keys and every kind of split', () => {
    const { lines, errors } = parseImportText(
      [
        '# a comment',
        '2026-12-17 13:30 | פיצה | 23 EUR | שילם: דקל | עבור: כולם | קטגוריה: אוכל',
        '17/12/2026 | טיסה | 347 | שילם: בן אור | עבור: בן אור=200, אסף=147',
        'מלון | 300 USD | שער: 0.92 | שילם: אסף | עבור: אסף×2, דקל',
        'קפה | 4,5 | paid by: צח | for: צח=60%, יובל=40% | notes: בשדה\\nליד השער',
        'החזר לדקל | 50 | שילם: יובל | עבור: דקל | סוג: החזר | בדיקה: לא',
        'Bar \\| pub | 10 | שילם: Dana | עבור: Smith\\, J., Dana',
      ].join('\n'),
      EUR,
    )
    expect(errors).toEqual([])
    const [pizza, flight, hotel, coffee, back, bar] = lines
    expect(pizza).toMatchObject({
      date: '2026-12-17',
      time: '13:30',
      amount: 2300,
      originalCurrency: null,
      splitMode: 'EVENLY',
      paidFor: null,
      categoryName: 'אוכל',
      needsReview: null,
    })
    expect(flight).toMatchObject({
      date: '2026-12-17',
      time: null,
      splitMode: 'BY_AMOUNT',
      paidFor: [
        { name: 'בן אור', shares: 20000 },
        { name: 'אסף', shares: 14700 },
      ],
    })
    expect(hotel).toMatchObject({
      amount: 27600,
      originalAmount: 30000,
      originalCurrency: 'USD',
      conversionRate: '0.92',
      splitMode: 'BY_SHARES',
      paidFor: [
        { name: 'אסף', shares: 200 },
        { name: 'דקל', shares: 100 },
      ],
    })
    expect(coffee).toMatchObject({
      amount: 450,
      payerName: 'צח',
      splitMode: 'BY_PERCENTAGE',
      paidFor: [
        { name: 'צח', shares: 6000 },
        { name: 'יובל', shares: 4000 },
      ],
      notes: 'בשדה\nליד השער',
    })
    expect(back).toMatchObject({
      isReimbursement: true,
      needsReview: false,
      paidFor: [{ name: 'דקל', shares: 100 }],
    })
    expect(bar).toMatchObject({
      title: 'Bar | pub',
      paidFor: [
        { name: 'Smith, J.', shares: 100 },
        { name: 'Dana', shares: 100 },
      ],
    })
  })

  it('checks splits, currencies and dates', () => {
    const { errors } = parseImportText(
      [
        'a1 | 10 | Dana | עבור: Dana=60%, Ben=30%',
        'a2 | 10 | Dana | עבור: Dana=6, Ben=3',
        'a3 | 10 | Dana | עבור: Dana×2, Ben=5',
        'a4 | 10 | Dana | עבור: Dana, dana',
        'a5 | 10 USD | Dana',
        'a6 | 10 | Dana | שער: 2',
        '31/02/2026 | a7 | 10 | Dana',
        'a8 | 10 | Dana | הערה: x | הערה: y',
        'a9 | 10.123 | Dana',
      ].join('\n'),
      EUR,
    )
    expect(errors.map((e) => e.error)).toEqual([
      'percentSum',
      'amountSum',
      'splitMix',
      'splitDuplicate',
      'rateRequired',
      'rate',
      // An impossible date isn't a date, so it is read as the title.
      'columns',
      'repeatedKey',
      'amount',
    ])
  })

  it('reads decimal commas and thousands separators', () => {
    expect(parseAmount('17,50')).toBe(1750)
    expect(parseAmount('1,008.27')).toBe(100827)
    expect(parseAmount('1,000,000')).toBe(100000000)
    expect(parseAmount('€9')).toBe(900)
    expect(parseAmount('50 ₪')).toBe(5000)
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('1.234')).toBeNull()
  })
})

describe('formatExpenseLine', () => {
  const base: ExportExpense = {
    date: '2026-12-17',
    time: null,
    title: 'Pizza',
    amount: 2300,
    originalAmount: null,
    originalCurrency: null,
    conversionRate: null,
    payerName: 'Dana',
    splitMode: 'EVENLY',
    paidFor: [
      { name: 'Dana', shares: 100 },
      { name: 'Ben', shares: 100 },
    ],
    forEveryone: true,
    categoryName: null,
    notes: null,
    isReimbursement: false,
    needsReview: false,
  }

  const roundTrip = (expense: ExportExpense) => {
    const text = formatExpenseLine(expense, EUR)
    const { lines, errors } = parseImportText(text, EUR)
    expect(errors).toEqual([])
    return { text, line: lines[0] }
  }

  it('writes lines that read back the same', () => {
    expect(roundTrip(base).text).toBe(
      '2026-12-17 | Pizza | 23.00 EUR | שילם: Dana | עבור: כולם',
    )

    const full: ExportExpense = {
      ...base,
      time: '09:05',
      title: 'Bar | pub',
      amount: 27600,
      originalAmount: 30000,
      originalCurrency: 'USD',
      conversionRate: '0.92',
      splitMode: 'BY_SHARES',
      paidFor: [
        { name: 'Smith, J.', shares: 250 },
        { name: 'Ben', shares: 100 },
      ],
      forEveryone: false,
      categoryName: 'Stay',
      notes: 'line one\nline two',
      needsReview: true,
    }
    const { text, line } = roundTrip(full)
    expect(text).toBe(
      '2026-12-17 09:05 | Bar \\| pub | 300.00 USD | שילם: Dana | עבור: Smith\\, J.×2.5, Ben×1 | שער: 0.92 | קטגוריה: Stay | בדיקה: כן | הערה: line one\\nline two',
    )
    expect(line).toMatchObject({
      date: full.date,
      time: full.time,
      title: full.title,
      amount: full.amount,
      originalAmount: full.originalAmount,
      originalCurrency: 'USD',
      conversionRate: '0.92',
      splitMode: 'BY_SHARES',
      paidFor: full.paidFor,
      categoryName: 'Stay',
      notes: full.notes,
      needsReview: true,
    })

    for (const expense of [
      {
        ...base,
        splitMode: 'BY_PERCENTAGE' as const,
        paidFor: [
          { name: 'Dana', shares: 6050 },
          { name: 'Ben', shares: 3950 },
        ],
      },
      {
        ...base,
        splitMode: 'BY_AMOUNT' as const,
        paidFor: [
          { name: 'Dana', shares: 1300 },
          { name: 'Ben', shares: 1000 },
        ],
      },
      { ...base, forEveryone: false, paidFor: [{ name: 'Ben', shares: 100 }] },
      { ...base, isReimbursement: true },
      { ...base, amount: -2300 },
      // An amount changed by hand after the conversion keeps both amounts.
      {
        ...base,
        amount: 2000,
        originalAmount: 2500,
        originalCurrency: 'USD',
        conversionRate: '0.9',
      },
    ]) {
      const { line } = roundTrip(expense)
      expect(line).toMatchObject({
        amount: expense.amount,
        splitMode: expense.splitMode,
        isReimbursement: expense.isReimbursement,
        originalAmount: expense.originalAmount,
        originalCurrency: expense.originalCurrency,
        paidFor:
          expense.splitMode === 'EVENLY' && expense.forEveryone
            ? null
            : expense.paidFor,
      })
    }
  })
})
