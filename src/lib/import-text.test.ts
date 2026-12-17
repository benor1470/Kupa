import { parseAmount, parseImportText } from './import-text'

describe('parseImportText', () => {
  it('reads title, amount and payer from each line', () => {
    const { lines, errors } = parseImportText(
      "מסעדה על אסף; 51.00; דקל\n\nסנדוויץ'גבינה מהבוקר\t5\tבן אור\nApartment | €1,008.27 | אסף",
    )
    expect(errors).toEqual([])
    expect(lines).toEqual([
      { line: 1, title: 'מסעדה על אסף', amount: 5100, payerName: 'דקל' },
      {
        line: 3,
        title: "סנדוויץ'גבינה מהבוקר",
        amount: 500,
        payerName: 'בן אור',
      },
      { line: 4, title: 'Apartment', amount: 100827, payerName: 'אסף' },
    ])
  })

  it('reports lines it cannot read', () => {
    const { lines, errors } = parseImportText(
      'pizza 23 Dana\nx; 3; Dana\nTaxi; abc; Dana\nBus; 4;',
    )
    expect(lines).toEqual([])
    expect(errors.map((e) => [e.line, e.error])).toEqual([
      [1, 'columns'],
      [2, 'title'],
      [3, 'amount'],
      [4, 'payer'],
    ])
  })

  it('reads decimal commas and thousands separators', () => {
    expect(parseAmount('17,50')).toBe(1750)
    expect(parseAmount('1,008.27')).toBe(100827)
    expect(parseAmount('€9')).toBe(900)
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('1.234')).toBeNull()
  })
})
