import { expect, test } from 'bun:test'
import { isClear, readPaper } from '../../src/core/bank/paper/read.ts'
import { layout } from '../../src/server/modules/documents/read/layout.ts'

type Place = [x: number, text: string]
/** Rows of a page. A place below zero is a right edge: that is how columns of amounts are printed. */
const read = (pages: (Place[] | number)[][], options: { today?: string; accounts?: { iban: string; currency: string }[]; sure?: number } = {}) => {
  const wide = (text: string) => text.length * 4.5
  const list = pages.map((rows) => {
    let y = 40
    const items = rows.flatMap((row) => {
      if (typeof row === 'number') return (y += row), []
      y += 11
      return row.map(([x, text]) => ({ text, x: x < 0 ? -x - wide(text) : x, y, w: wide(text), h: 9, sure: options.sure ?? 1 }))
    })
    return { width: 595, height: 842, items }
  })
  return readPaper(layout(list).rows, { today: '2026-12-31', ...options })
}
const amounts = (s: ReturnType<typeof read>[number]) => s.statement.lines.map((l) => [l.date, l.amount])

test('Kontostand mit Tag, Auszugsnummer daneben, Minus in der Spalte Soll', () => {
  const [s] = read([[
    [[40, 'Kontoauszug 2/2026'], [400, 'Seite 1 von 1']], [[40, 'Privatgirokonto 532013000, DE89 3704 0044 0532 0130 00']], 20,
    [[40, 'Datum'], [100, 'Erläuterung'], [-460, 'Betrag Soll EUR'], [-550, 'Betrag Haben EUR']],
    [[40, 'Kontostand am 30.01.2026, Auszug Nr. 1'], [-550, '5.000,00']], 6,
    [[40, '02.02.2026'], [100, 'Lastschrift'], [-460, '-45,90']], [[100, 'Stadtwerke Beispielstadt GmbH Abschlag 02/26']], [[100, 'EREF: 77 MREF: SW-1 CRED: DE98ZZZ09999999999']], 6,
    [[40, '03.02.2026'], [100, 'Gutschrift Überweisung'], [-550, '1.190,00']], [[100, 'Muster AG RE 2026-7']], 6,
    [[40, 'Kontostand am 27.02.2026 um 20:04 Uhr'], [-550, '6.144,10']], 14,
    [[40, 'Eingeräumte Kontoüberziehung 5.000,00 EUR, Sollzinssatz 9,90 % seit 01.02.2026']],
  ]])
  expect(isClear(s!)).toBeTrue()
  expect(s).toMatchObject({ statement: { number: '2', from: '2026-01-30', to: '2026-02-27', opening: 500_000, closing: 614_410, iban: 'DE89370400440532013000' } })
  expect(amounts(s!)).toEqual([['2026-02-02', -4_590], ['2026-02-03', 119_000]])
  expect(s!.statement.lines[0]).toMatchObject({ name: 'Stadtwerke Beispielstadt GmbH Abschlag 02/26', type: 'Lastschrift', mandateRef: 'SW-1', creditorId: 'DE98ZZZ09999999999' })
})

test('Zwei Tage mit Schrägstrich, Vorzeichen mit Abstand davor, Salden unter ihrer Überschrift', () => {
  const [s] = read([[
    [[40, 'Kontoauszug: Geschäftskonto vom 01.01.2026 bis 31.01.2026']], 10,
    [[40, 'Auszug'], [90, 'Seite'], [130, 'von'], [160, 'IBAN'], [420, 'alter Saldo EUR']],
    [[40, '001'], [90, '1'], [130, '1'], [160, 'DE89 3704 0044 0532 0130 00'], [-500, '- 1.000,00']], 12,
    [[40, 'Buchung/Wert'], [130, 'Vorgang/Buchungsinformation'], [-460, 'Soll'], [-550, 'Haben']],
    [[40, '02.01./05.01.'], [130, 'SEPA Überweisung an'], [-460, '- 123,45']], [[130, 'Erika Mustermann']], [[130, 'Verwendungszweck Erstattung']], 5,
    [[40, '07.01./07.01.'], [130, 'SEPA Überweisung von'], [-550, '+ 2.000,00']], [[130, 'Muster AG']], [[130, 'Verwendungszweck RE-1 und RE-2']], 20,
    [[40, 'Kontonummer'], [130, 'Summe Zahlungseingänge'], [300, 'Summe Zahlungsausgänge'], [450, 'neuer Kontostand']],
    [[40, '532013000'], [130, 'EUR + 2.000,00'], [300, 'EUR - 123,45'], [450, 'EUR + 876,55']],
  ]])
  expect(isClear(s!)).toBeTrue()
  expect(s).toMatchObject({ statement: { opening: -100_000, closing: 87_655, from: '2026-01-01', to: '2026-01-31' } })
  expect(s!.statement.lines).toMatchObject([{ date: '2026-01-02', valueDate: '2026-01-05', amount: -12_345, name: 'Erika Mustermann', text: 'Erstattung' }, { date: '2026-01-07', amount: 200_000, name: 'Muster AG', text: 'RE-1 und RE-2' }])
})

test('Das Jahr steht unter dem Tag', () => {
  const [s] = read([[
    [[40, 'Kontoauszug vom 30.12.2025 bis 30.01.2026']], [[40, 'Alter Saldo per 30.12.2025'], [-550, 'EUR + 10,00']], 8,
    [[40, 'Buchung'], [80, 'Valuta'], [130, 'Vorgang'], [-460, 'Soll'], [-550, 'Haben']],
    [[40, '31.12.'], [80, '02.01.'], [130, 'SEPA Lastschrifteinzug von'], [-460, '- 45,90']], [[40, '2025'], [80, '2026'], [130, 'Beispiel Versicherung AG']], [[130, 'Beitrag 2026']], 5,
    [[40, '15.01.'], [80, '15.01.'], [130, 'Bareinzahlung'], [-550, '+ 100,00']], [[40, '2026'], [80, '2026']], 8,
    [[40, 'Neuer Saldo per 30.01.2026'], [-550, 'EUR + 64,10']],
  ]])
  expect(s!.problem).toBeNull()
  expect(s!.statement.lines).toMatchObject([{ date: '2025-12-31', valueDate: '2026-01-02', amount: -4_590, name: 'Beispiel Versicherung AG', text: 'Beitrag 2026' }, { date: '2026-01-15', amount: 10_000, type: 'Bareinzahlung' }])
})

test('Zeichen am Betrag, Wertstellung im Text, neueste Buchung oben, Kontostand nur einmal genannt', () => {
  const [s] = read([[
    [[40, 'Kontoauszug Januar 2026']], [[40, 'IBAN: DE89 3704 0044 0532 0130 00']], 20,
    [[40, 'Beschreibung'], [380, 'Verbuchungsdatum'], [-550, 'Betrag']],
    [[40, 'Café Beispiel'], [380, '03.01.2026'], [-550, '-4,20€']], [[40, 'Mastercard • Gastronomie']], [[40, 'Wertstellung 02.01.2026']], 8,
    [[40, 'Eva Kunz'], [380, '01.01.2026'], [-550, '+1.000,00€']], [[40, 'Miete Januar']], [[40, 'Wertstellung 01.01.2026']],
  ]])
  expect(s!.statement.lines).toMatchObject([{ date: '2026-01-01', amount: 100_000, name: 'Eva Kunz' }, { date: '2026-01-03', valueDate: '2026-01-02', amount: -420, name: 'Café Beispiel' }])
  expect(s!.problem).toContain('Anfangs- und Endbestand')
  expect(s!.statement).toMatchObject({ from: '2026-01-01', to: '2026-01-31' })
})

test('Englische Schreibweise und andere Währung', () => {
  const [s] = read([[
    [[40, 'Statement no. 3']], [[40, 'Account 532013000']], 8, [[40, 'Date'], [120, 'Details'], [-460, 'Amount'], [-550, 'Balance']],
    [[40, '02 Jan 2026'], [120, 'Payment from Sample Ltd'], [-460, '1,250.00 USD'], [-550, '1,350.00 USD']],
    [[40, '05 Jan 2026'], [120, 'Card purchase'], [-460, '-99.50 USD'], [-550, '1,250.50 USD']],
  ]], { accounts: [{ iban: 'DE89370400440532013000', currency: 'USD' }] })
  expect(s).toMatchObject({ problem: null, statement: { currency: 'USD', opening: 10_000, closing: 125_050, iban: 'DE89370400440532013000' } })
  expect(amounts(s!)).toEqual([['2026-01-02', 125_000], ['2026-01-05', -9_950]])
})

test('Ein Scan mit verlesenem Komma, ohne Auszugsjahr', () => {
  const [s] = read([[
    [[40, 'Kontoauszug Nr. 4']], [[40, 'alter Kontostand vom 01.03.'], [-550, '1.000,00 H']], [[40, 'Bu-Tag'], [80, 'Wert'], [130, 'Vorgang'], [-550, 'Betrag']],
    [[40, '02.03.'], [80, '02.03.'], [130, 'Überweisung'], [-553, '1.234.56 S']], [[130, 'Muster KG']],
    [[42, '05.03.'], [83, '05.03.'], [130, 'Gutschrift'], [-548, '300,00 H']],
    [[40, 'neuer Kontostand vom 31.03.'], [-550, '65,44 H']],
  ]], { sure: 0.9 })
  expect(s!.problem).toBeNull()
  expect(amounts(s!)).toEqual([['2026-03-02', -123_456], ['2026-03-05', 30_000]])
  expect(s!.doubts).toEqual(['Das Jahr steht nicht im Auszug.', 'Das Jahr steht nicht im Auszug.'])
})

test('Mehrere Umsätze an einem Tag, der nur einmal steht', () => {
  const [s] = read([[
    [[40, 'Kontoauszug vom 01.02.2026 bis 28.02.2026']], [[130, 'Anfangsbestand'], [-550, '0,00']], [[40, 'Buchungstag'], [130, 'Text'], [-550, 'Umsatz']],
    [[40, '02.02.2026'], [130, 'Einzahlung'], [-550, '100,00']], [[130, 'Entgelt'], [-550, '-1,00']], [[130, 'Kartenzahlung Laden']], [[130, 'Entgelt'], [-550, '-2,00']], [[40, 'Summe der Umsätze'], [-550, '97,00']],
    [[130, 'Endbestand'], [-550, '97,00']],
  ]])
  expect(s!.problem).toBeNull()
  expect(amounts(s!)).toEqual([['2026-02-02', 10_000], ['2026-02-02', -100], ['2026-02-02', -200]])
})
