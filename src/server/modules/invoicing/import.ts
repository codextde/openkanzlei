import { today } from '../../../core/dates.ts'
import { unitFromText } from '../../../core/einvoice/units.ts'
import { parseCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveArticle, zArticle } from './articles.ts'
import { saveCustomer, zCustomer } from './customers.ts'

/** Splits a CSV file with ; , or tab; quotes may hold line breaks. */
export function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/))
  const separator = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0]!
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') (cell += '"', i++)
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === separator || char === '\n') {
      rows.at(-1)!.push(cell.replace(/\r$/, '').trim())
      cell = ''
      if (char === '\n') rows.push([])
    } else cell += char
  }
  rows.at(-1)!.push(cell.trim())
  return rows.filter((r) => r.some(Boolean))
}

/** UTF-8, or the Windows encoding German programs still write. */
function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\ufeff/, '')
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

type Fields = Record<string, { label: string; names: string }>
const customerFields: Fields = {
  name: { label: 'Name', names: 'name firma firmenname kunde kundenname unternehmen company name1' }, contact: { label: 'Ansprechpartner', names: 'ansprechpartner kontakt contact name2 kontaktperson' }, street: { label: 'Straße', names: 'strasse straße adresse anschrift street strassehausnummer' },
  zip: { label: 'PLZ', names: 'plz postleitzahl zip' }, city: { label: 'Ort', names: 'ort stadt city' }, country: { label: 'Land', names: 'land country laendercode' }, email: { label: 'E-Mail', names: 'email mail emailadresse' }, phone: { label: 'Telefon', names: 'telefon tel telefonnummer phone' },
  vatId: { label: 'USt-IdNr.', names: 'ustid ustidnr umsatzsteuerid vatid ustidentnr' }, customerNumber: { label: 'Kundennummer', names: 'kundennummer kundennr nummer nr kdnr debitorennummer' }, termDays: { label: 'Zahlungsziel', names: 'zahlungsziel zahlungszieltage ziel' }, iban: { label: 'IBAN', names: 'iban' },
}
const articleFields: Fields = {
  number: { label: 'Artikelnummer', names: 'artikelnummer artikelnr nummer nr artnr sku' }, name: { label: 'Bezeichnung', names: 'bezeichnung name artikel titel artikelbezeichnung artikelname' }, details: { label: 'Beschreibung', names: 'beschreibung text langtext details' },
  category: { label: 'Gruppe', names: 'gruppe kategorie warengruppe artikelgruppe' }, unit: { label: 'Einheit', names: 'einheit mengeneinheit me unit' }, price: { label: 'Preis', names: 'preis verkaufspreis vk nettopreis einzelpreis vknetto preisnetto price' }, cost: { label: 'Einkaufspreis', names: 'einkaufspreis ek ekpreis eknetto' },
  rate: { label: 'Steuersatz', names: 'steuersatz ust mwst umsatzsteuer steuer mehrwertsteuer' }, minStock: { label: 'Mindestbestand', names: 'mindestbestand meldebestand' }, stock: { label: 'Bestand', names: 'bestand lagerbestand menge' },
}
export type ImportKind = 'customers' | 'articles'
const fieldsOf = { customers: customerFields, articles: articleFields }
const normal = (text: string) => text.toLowerCase().normalize('NFKC').replace(/[^a-zäöüß0-9]/g, '')

export interface ImportPreview {
  kind: ImportKind
  /** Column of the file per field. */
  columns: { field: string; label: string; header: string }[]
  ignored: string[]
  rows: Record<string, string>[]
}
export function readImport(kind: ImportKind, bytes: Uint8Array): ImportPreview {
  const [header, ...lines] = parseCsv(decodeCsv(bytes))
  if (!header || lines.length === 0) throw new AppError('Die Datei ist leer oder keine CSV-Datei.')
  const fields = Object.entries(fieldsOf[kind])
  const found = header.map((h) => fields.find(([, f]) => f.names.split(' ').includes(normal(h)))?.[0] ?? null)
  const mapping = found.map((field, i) => (field && found.indexOf(field) === i ? field : null))
  if (!mapping.includes('name')) throw new AppError(`In der ersten Zeile fehlt die Spalte „${kind === 'customers' ? 'Name' : 'Bezeichnung'}“.`)
  return {
    kind,
    columns: mapping.flatMap((field, i) => (field ? [{ field, label: fieldsOf[kind][field]!.label, header: header[i]! }] : [])),
    ignored: header.filter((h, i) => !mapping[i] && h),
    rows: lines.slice(0, 20_000).map((cells) => Object.fromEntries(mapping.flatMap((field, i) => (field ? [[field, cells[i] ?? '']] : [])))),
  }
}

const countries: Record<string, string> = { deutschland: 'DE', österreich: 'AT', oesterreich: 'AT', schweiz: 'CH', frankreich: 'FR', italien: 'IT', niederlande: 'NL', belgien: 'BE', polen: 'PL', dänemark: 'DK', luxemburg: 'LU', spanien: 'ES', tschechien: 'CZ' }
const cents = (value: string | undefined) => (value?.trim() ? parseCents(value) : null)

/** Writes the rows; customers and articles with a known number are updated. Rows with mistakes are left out and named. */
export function runImport(db: Db, client: Client, kind: ImportKind, rows: Record<string, string>[], userId: number | null): { created: number; updated: number; problems: { row: number; text: string }[] } {
  const result = { created: 0, updated: 0, problems: [] as { row: number; text: string }[] }
  rows.forEach((r, index) => {
    try {
      db.tx(() => {
        if (!r.name?.trim()) throw new AppError(kind === 'customers' ? 'Der Name fehlt.' : 'Die Bezeichnung fehlt.')
        if (kind === 'customers') {
          const id = r.customerNumber ? db.value<number>("SELECT id FROM partners WHERE clientId = ? AND kind = 'customer' AND customerNumber = ?", [client.id, r.customerNumber]) : null
          const country = r.country?.trim() ?? ''
          const old = id ? (db.one<Record<string, never>>('SELECT p.*, c.priceListId, c.discountPercent AS rebate, c.language, c.format, c.buyerReference, c.taxCase, c.paymentMeans FROM partners p LEFT JOIN salesCustomers c ON c.partnerId = p.id WHERE p.id = ?', [id]) ?? {}) : {}
          const given = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== ''))
          saveCustomer(db, client, zCustomer.parse({ ...old, ...given, country: country ? (country.length === 2 ? country.toUpperCase() : (countries[country.toLowerCase()] ?? 'DE')) : ((old as { country?: string }).country ?? 'DE'), termDays: r.termDays ? Number.parseInt(r.termDays) || null : ((old as { termDays?: number }).termDays ?? null) }), id ?? undefined)
          result[id ? 'updated' : 'created']++
        } else {
          const id = r.number ? db.value<number>('SELECT id FROM articles WHERE clientId = ? AND number = ?', [client.id, r.number]) : null
          const price = cents(r.price)
          if (r.price && price === null) throw new AppError(`„${r.price}“ ist kein Preis.`)
          const rate = r.rate ? Number(r.rate.replace(',', '.').replace(/[^\d.]/g, '')) : 19
          const stock = r.stock ? Number(r.stock.replace(/\./g, '').replace(',', '.')) : null
          const minStock = r.minStock ? Number(r.minStock.replace(/\./g, '').replace(',', '.')) : null
          const articleId = saveArticle(db, client, zArticle.parse({ number: r.number ?? '', name: r.name, details: r.details || null, category: r.category || null, unit: unitFromText(r.unit ?? ''), price: price ?? 0, cost: cents(r.cost), rate: rate > 0 && rate < 1 ? rate * 100 : rate, stock: stock !== null || minStock !== null, minStock: Number.isFinite(minStock) ? minStock : null }), id ?? undefined)
          if (!id && stock && Number.isFinite(stock)) db.insert('stockMoves', { clientId: client.id, articleId, date: today(), kind: 'opening', quantity: stock, cost: cents(r.cost), text: 'Import', createdAt: new Date().toISOString(), createdBy: userId })
          result[id ? 'updated' : 'created']++
        }
      })
    } catch (error) {
      result.problems.push({ row: index + 2, text: error instanceof AppError ? error.message : 'Die Zeile ist nicht lesbar.' })
    }
  })
  return result
}
