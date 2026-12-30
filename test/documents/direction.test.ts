import { describe, expect, test } from 'bun:test'
import { readText } from '../../src/server/modules/documents/read/heuristics.ts'
import type { Known, Self } from '../../src/server/modules/documents/read/parties.ts'

/** x, y, text and letter size, in points from the top left corner. */
type Piece = [number, number, string, number?]
const page = (width: number, height: number, pieces: Piece[]) => ({ pages: [{ width, height, items: pieces.map(([x, y, text, h = 10]) => ({ text, x, y, w: text.length * h * 0.5, h, sure: 1 })) }], count: 1, attachments: [], ocr: false })
const column = (x: number, y: number, lines: string[], h = 10): Piece[] => lines.map((text, i) => [x, y + i * h * 1.3, text, h])
const letter = (...parts: Piece[][]) => page(595, 842, parts.flat())
const till = (lines: string[]) => page(226, 40 + lines.length * 13, column(12, 14, lines))

const own = { name: 'Holzwerk Sonnental GmbH', street: 'Hauptstraße 1', zip: '70173', city: 'Stuttgart' }
const full: Self = { ...own, vatId: 'DE136695976', taxNumber: '99/815/08154', iban: 'DE89370400440532013000' }
/** Only the name is known: a new client. */
const bare: Self = { name: own.name, vatId: null, taxNumber: null, iban: null }
const mine = [own.name, own.street, '70173 Stuttgart']
const myLine = 'Holzwerk Sonnental GmbH, Hauptstraße 1, 70173 Stuttgart'
const weber = ['Weber Bau GmbH', 'Lindenweg 4', '74523 Schwäbisch Hall']
const weberLine = 'Weber Bau GmbH · Lindenweg 4 · 74523 Schwäbisch Hall'
const erika = ['Frau', 'Erika Muster', 'Gartenweg 3', '74523 Schwäbisch Hall']

const facts = (title = 'Rechnung'): Piece[] => [[60, 270, title, 14], ...column(60, 300, ['Rechnungsnummer: 2026-118', 'Rechnungsdatum: 03.06.2026', 'Leistungsdatum: 02.06.2026'])]
const sums: Piece[] = [[60, 380, 'Holz und Montage'], [480, 380, '1.000,00 €'], [60, 420, 'Nettobetrag'], [480, 420, '1.000,00 €'], [60, 434, 'zzgl. 19 % USt'], [480, 434, '190,00 €'], [60, 448, 'Rechnungsbetrag'], [480, 448, '1.190,00 €']]
const body = (title?: string): Piece[] => [...facts(title), ...sums]
const foot = (...lines: string[]): Piece[] => column(60, 790, lines, 7)
const weberFoot = foot('Weber Bau GmbH · Lindenweg 4 · 74523 Schwäbisch Hall · Geschäftsführer Karl Weber', 'USt-IdNr. DE114288704 · Volksbank Hall eG · IBAN DE02 1203 0000 0000 2020 51')
const myFoot = foot('Holzwerk Sonnental GmbH · Hauptstraße 1 · 70173 Stuttgart', 'Steuernummer 99/815/08154 · USt-IdNr. DE136695976 · IBAN DE89 3704 0044 0532 0130 00')
const fuel = ['Zapfsäule 4', 'Super E10   62,10 l x 1,799', 'Rechnungsnummer: 4711-0815', 'Datum 03.06.2026  17:42', 'Nettobetrag 93,88', 'MwSt 19 % 17,84', 'Gesamtbetrag 111,72 EUR', 'Kartenzahlung girocard', 'Terminal-ID 5567 Trace-Nr. 1180']
const station = ['Tankstelle Nord', 'Am Ring 5', '74523 Schwäbisch Hall', 'USt-IdNr. DE114288704']
const guest = ['Rechnungsnummer: 7781', 'Datum 03.06.2026', 'Tisch 12', 'Speisen 7 %', 'Nettobetrag 93,88', 'MwSt 19 % 17,84', 'Gesamtbetrag 111,72 EUR', 'Bar erhalten']

interface Case {
  paper: ReturnType<typeof page>
  self?: Self
  partners?: Known[]
  more?: Record<string, unknown>
}
const known = (id: number, kind: Known['kind'], name: string): Known => ({ id, kind, name, vatId: null, taxNumber: null, iban: null, email: null })
const run = ({ paper, self = full, partners = [] }: Case) => readText(paper, { self, partners }).reading

const incoming: Record<string, Case> = {
  'fuel, address of the client on one line below the station': { paper: till([...station, myLine, ...fuel]) },
  'fuel, address of the client on one line, only the name is known': { paper: till([...station, myLine, ...fuel]), self: bare },
  'fuel, the station prints no address': { paper: till(['Tankstelle Nord', myLine, ...fuel]) },
  'fuel, address of the client at the end': { paper: till([...station, ...fuel, myLine]) },
  'fuel on a full page, address on one line': { paper: letter([[60, 40, 'Tankstelle Nord', 15]], [[60, 100, myLine]], column(60, 280, fuel)) },
  'letter with a window line': { paper: letter([[60, 40, 'Weber Bau GmbH', 15]], [[60, 118, weberLine, 7]], column(60, 132, mine), body(), weberFoot), more: { credit: false } },
  'letter with a window line, only the name is known': { paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body(), weberFoot), self: bare },
  'letter with a picture as letterhead, sender only in the footer': { paper: letter(column(60, 132, mine), body(), weberFoot), self: bare },
  'letter, window line and address of the client on one line': { paper: letter([[60, 40, 'Weber Bau GmbH', 15]], [[60, 60, 'Lindenweg 4, 74523 Schwäbisch Hall']], [[60, 135, myLine]], body(), weberFoot) },
  '"Rechnung an" and the address on one line': { paper: letter([[60, 40, 'Autohaus Nord', 15]], [[60, 135, `Rechnung an: ${myLine}`]], body()), self: bare },
  'sender in a column beside the window': { paper: letter(column(60, 132, mine), column(400, 126, [...weber, 'Tel. 0791 5550']), body()), self: bare },
  'restaurant, the host is named below': { paper: till(['Gasthaus Alte Mühle', 'Mühlgasse 6', '97070 Würzburg', ...guest, 'Angaben zur Bewirtung', 'Firma: Holzwerk Sonnental GmbH']), more: { paid: 'cash' } },
  'hotel, guest with a company, paid by card': { paper: letter([[200, 40, 'Hotel Seeblick', 15]], [[200, 60, 'Uferstraße 2 · 88131 Lindau']], column(60, 132, ['Holzwerk Sonnental GmbH', 'Herr Weber', 'Hauptstraße 1', '70173 Stuttgart']), body(), [[60, 500, 'Kartenzahlung Visa']], foot('Hotel Seeblick · Steuernummer 28/123/45678')) },
  'online shop, addresses side by side, seller in the footer': { paper: letter([[60, 110, 'Rechnungsadresse'], [320, 110, 'Lieferadresse']], column(60, 126, mine), column(320, 126, ['Weber Bau GmbH', 'Baustelle Nord', 'Lindenweg 4', '74523 Schwäbisch Hall']), body(), [[60, 500, 'Bezahlt mit PayPal']], foot('Schraubenversand24 GmbH · Industriestraße 9 · 04103 Leipzig · USt-IdNr. DE114288704')) },
  'from abroad, "Bill to" with the VAT id of the client': { paper: letter([[60, 40, 'Lumber Supplies Ltd', 15]], [[60, 120, 'Bill to']], column(60, 134, [...mine, 'VAT ID: DE136695976']), body('Invoice'), foot('Lumber Supplies Ltd, Dublin')) },
  'VAT id of the client without a label in the window': { paper: letter([[60, 40, 'Weber Bau GmbH', 15]], [[60, 118, weberLine, 7]], column(60, 132, [...mine, 'USt-IdNr. DE136695976']), body(), foot('Steuernummer 28/123/45678')) },
  'the supplier takes the money from the account of the client': { paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body(), [[60, 500, 'Der Betrag wird von Ihrem Konto IBAN DE89 3704 0044 0532 0130 00 abgebucht.'], [60, 514, 'Ihre USt-IdNr.: DE136695976']], weberFoot) },
  'debit without "Ihrem"': { paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body(), [[60, 500, 'Abbuchung per SEPA-Lastschrift von IBAN DE89 3704 0044 0532 0130 00']], foot('Weber Bau GmbH · Steuernummer 28/123/45678')) },
  'correction by the supplier': { paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body('Gutschrift'), [[60, 340, 'zu Rechnung RE-2026-77 vom 12.05.2026']], weberFoot), more: { credit: true } },
  'the supplier bears the name of the client and more': { paper: letter([[60, 40, 'Weber Elektrotechnik GmbH', 15]], [[60, 118, 'Weber Elektrotechnik GmbH · Lindenweg 4 · 74523 Schwäbisch Hall', 7]], column(60, 132, ['Weber GmbH', 'Hauptstraße 1', '70173 Stuttgart']), body()), self: { ...bare, name: 'Weber GmbH' } },
  'the supplier bears the only word of the name and has no legal form': { paper: letter([[60, 40, 'Elektro Weber', 15]], [[60, 60, 'Lindenweg 4, 74523 Schwäbisch Hall']], column(60, 132, ['Weber GmbH', 'Hauptstraße 1', '70173 Stuttgart']), body()), self: { ...bare, name: 'Weber GmbH' } },
  'the name of the client has a comma': { paper: till([...station, 'Praxis am Markt, Dr. Lang und Dr. Klein, Am Markt 3, 70173 Stuttgart', ...fuel]), self: { ...bare, name: 'Praxis am Markt, Dr. Lang und Dr. Klein' } },
  'sister company at the same address': { paper: letter([[60, 118, 'Sonnental Verwaltung AG · Hauptstraße 1 · 70173 Stuttgart', 7]], column(60, 132, mine), body(), foot('Sonnental Verwaltung AG · Steuernummer 28/123/45678')) },
  'the client is not named at all': { paper: till(['Baumarkt Süd', 'Industriestraße 9', '74523 Schwäbisch Hall', ...guest]) },
}

const outgoing: Record<string, Case> = {
  'letter with a window line and own bank data in the footer': { paper: letter([[60, 118, myLine.replaceAll(',', ' ·'), 7]], column(60, 132, weber), body(), myFoot), more: { credit: false } },
  'letter with a window line, only the name is known': { paper: letter([[60, 40, 'Holzwerk Sonnental GmbH', 15]], [[60, 118, myLine.replaceAll(',', ' ·'), 7]], column(60, 132, weber), body()), self: bare },
  'to a private person, letterhead on the right': { paper: letter(column(400, 40, mine), column(60, 132, erika), body(), foot('Steuernummer 99/815/08154')) },
  'a slogan in big letters above the own name': { paper: letter([[60, 30, 'MÖBEL NACH MASS', 20]], [[60, 60, 'Holzwerk Sonnental GmbH', 11]], column(60, 132, erika), body()), self: bare },
  'to a private person, picture as letterhead, tax number only in the footer': { paper: letter(column(60, 132, erika), body(), foot('Holzwerk Sonnental GmbH · Steuernummer 99/815/08154')) },
  'tax number in the form of the tax office for software': { paper: letter(column(60, 132, erika), body(), foot('Holzwerk Sonnental · St.-Nr. 2899081508154')) },
  'letterhead and customer on one line each': { paper: letter([[60, 40, myLine, 12]], [[60, 135, 'Rechnung an: Erika Muster, Gartenweg 3, 74523 Schwäbisch Hall']], body()), self: bare },
  'second bank account of the client': { paper: letter([[60, 40, 'Holzwerk Sonnental GmbH', 15]], column(60, 132, weber), body(), foot('Volksbank Hall eG · IBAN DE02 1203 0000 0000 2020 51')), self: { ...full, ibans: ['DE02120300000000202051'] } },
  'the client takes the money from the account of the customer': { paper: letter([[60, 118, myLine, 7]], column(60, 132, weber), body(), [[60, 500, 'Wir buchen den Betrag von Ihrem Konto IBAN DE02 1203 0000 0000 2020 51 ab.'], [60, 514, 'Ihre USt-IdNr.: DE114288704']], myFoot) },
  'customer abroad with a VAT id in the window': { paper: letter([[60, 118, myLine, 7]], column(60, 132, ['Tischler Wien GmbH', 'Ringgasse 3', 'A-1010 Wien', 'UID ATU12345678']), body(), myFoot) },
  'own online shop, "Kunde" beside the name': { paper: letter([[60, 40, 'Holzwerk Sonnental GmbH', 15]], [[60, 135, 'Kunde:'], [160, 135, 'Erika Muster'], [160, 148, 'Gartenweg 3'], [160, 161, '74523 Schwäbisch Hall']], body(), [[60, 500, 'Bezahlt mit PayPal']]), self: bare },
  'own hotel, guest pays by card': { paper: letter([[200, 40, 'Holzwerk Sonnental GmbH', 15]], [[200, 60, 'Hauptstraße 1 · 70173 Stuttgart']], column(60, 132, erika), body(), [[60, 500, 'Kartenzahlung girocard']], myFoot) },
  'till receipt of the own shop': { paper: till([...mine, 'Steuernummer 99/815/08154', ...guest]) },
  'correction to the customer': { paper: letter([[60, 118, myLine, 7]], column(60, 132, weber), body('Rechnungskorrektur'), myFoot), more: { credit: true } },
  'the customer settles by credit note (§ 14 Abs. 2 UStG)': {
    paper: letter([[60, 40, 'Weber Bau GmbH', 15]], [[60, 118, weberLine, 7]], column(60, 132, mine), body('Gutschrift'), [[60, 340, 'Abrechnung im Gutschriftverfahren nach § 14 Abs. 2 UStG'], [60, 500, 'Ihre Steuernummer: 99/815/08154'], [60, 514, 'Wir überweisen auf Ihr Konto IBAN DE89 3704 0044 0532 0130 00.']], weberFoot),
    partners: [known(7, 'customer', 'Weber Bau GmbH')], more: { credit: false, partnerId: 7 },
  },
  'credit note that names the tax number of the client (§ 14 Abs. 4 Nr. 2 UStG)': { paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body('Gutschrift'), [[60, 500, 'Ihre Steuernummer: 99/815/08154']], weberFoot), more: { credit: false } },
}

const unclear: Record<string, Case> = {
  'two names side by side and nothing that tells': { paper: letter(column(60, 60, mine), column(400, 60, weber), body()), self: bare },
  'letter of somebody else with the bank account of the client': { paper: letter([[60, 40, 'Weber Bau GmbH', 15]], column(60, 132, mine), body(), foot('IBAN DE89 3704 0044 0532 0130 00')) },
  'till receipt that starts with the name of the client, numbers not known': { paper: till([...mine, ...guest]), self: bare },
}

const kinds = (list: Record<string, Case>) => Object.entries(list)
describe('who wrote the invoice', () => {
  test.each(kinds(incoming))('incoming: %s', (_, c) => {
    const { kind, unclear, ...rest } = run(c)
    expect({ kind: kind === 'receipt' ? 'invoice_in' : kind, unclear, ...Object.fromEntries(Object.keys(c.more ?? {}).map((k) => [k, rest[k as keyof typeof rest]])) }).toEqual({ kind: 'invoice_in', unclear: undefined, ...c.more })
  })
  test.each(kinds(outgoing))('outgoing: %s', (_, c) => {
    expect(run(c)).toMatchObject({ kind: 'invoice_out', ...c.more })
    expect(run(c).unclear).toBeUndefined()
  })
  test.each(kinds(unclear))('asks: %s', (_, c) => expect(run(c).unclear).toBe('issuer'))
  test('asks: "Gutschrift" that neither corrects an invoice nor says whose service it settles (§ 14 Abs. 4 Nr. 10 UStG)', () => {
    expect(run({ paper: letter([[60, 118, weberLine, 7]], column(60, 132, mine), body('Gutschrift'), weberFoot) })).toMatchObject({ kind: 'invoice_in', unclear: 'credit' })
  })
  // However little the master data say: it may ask, but not take one direction for the other.
  test.each([['invoice_in', incoming], ['invoice_out', outgoing]] as const)('%s: never the wrong way round, whatever is known about the client', (kind, list) => {
    const known: Partial<Self>[] = [{}, { vatId: full.vatId }, { taxNumber: full.taxNumber }, { iban: full.iban }, { street: own.street, zip: own.zip }, full]
    const wrong = kinds(list).flatMap(([name, c]) => known.flatMap((k, i) => {
      const r = run({ ...c, self: { ...bare, ...k, name: c.self?.name ?? own.name } })
      return !r.unclear && (r.kind === 'invoice_out') !== (kind === 'invoice_out') ? [`${name} (${i})`] : []
    }))
    expect(wrong).toEqual([])
  })
  test('the other side is the supplier of a fuel receipt, not the client', () => {
    expect(run(incoming['fuel, address of the client on one line below the station']!).fields).toMatchObject({ partner: { value: 'Tankstelle Nord' }, vatId: { value: 'DE114288704' }, buyer: { value: own.name } })
  })
})
