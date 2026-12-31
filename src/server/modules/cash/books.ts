import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { Split } from '../../../core/cash/lines.ts'
import { cashAccounts } from '../../../core/cash/report.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client, corporations, zCents, zDate } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { settingsOf } from '../invoicing/settings.ts'
import { forgetChart, getChart } from '../ledger/chart.ts'

export interface Book {
  id: number
  clientId: number
  name: string
  account: string
  start: string
  opening: number
  /** drawer: open cash box without a till. till: electronic register that prints Z reports. */
  kind: 'drawer' | 'till'
  transfer: 'day' | 'month'
  cardAccount: string | null
  costCenter: string | null
  /** Accounts chosen before for the cases of a Z report. */
  mapping: Record<string, { account: string | null; taxKey: string | null }>
  active: number
}
export interface Template {
  id: number
  clientId: number
  name: string
  direction: 'in' | 'out'
  account: string | null
  taxKey: string | null
  costCenter: string | null
  position: number
}

const parse = (row: Omit<Book, 'mapping'> & { mapping: string }): Book => ({ ...row, mapping: json(row.mapping, {}) })
export const listBooks = (db: Db, clientId: number): Book[] => readRows('Kasse', db.all<Omit<Book, 'mapping'> & { mapping: string }>('SELECT * FROM cashBooks WHERE clientId = ? ORDER BY active DESC, account', [clientId]), parse)
export function getBook(db: Db, clientId: number, id: number): Book {
  const row = db.one<Omit<Book, 'mapping'> & { mapping: string }>('SELECT * FROM cashBooks WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Kasse gibt es nicht.', undefined, 404)
  return parse(row)
}

export interface LastClosing {
  id: number
  date: string
  balance: number
  hash: string
}
export const lastClosing = (db: Db, book: Pick<Book, 'id'>): LastClosing | null => db.one<LastClosing>('SELECT id, date, balance, hash FROM cashClosings WHERE bookId = ? ORDER BY date DESC LIMIT 1', [book.id])
export const balanceAt = (db: Db, book: Book, date: string): number => book.opening + (db.value<number>('SELECT SUM(amount) FROM cashEntries WHERE bookId = ? AND date <= ?', [book.id, date]) ?? 0)

export const zBook = z.object({
  name: z.string().trim().min(1, 'Der Name fehlt.').max(60), account: z.string(), start: zDate, opening: zCents.nonnegative('Der Bestand kann nicht negativ sein.'), kind: z.enum(['drawer', 'till']), transfer: z.enum(['day', 'month']),
  cardAccount: z.string().nullable(), costCenter: z.string().max(36).nullable(), active: z.boolean(),
})

export function saveBook(db: Db, client: Client, input: z.output<typeof zBook>, id?: number): number {
  const chart = getChart(db, client)
  const account = chart.get(input.account)
  if (!account?.cash) throw new AppError('Eine Kasse braucht ein Kassenkonto, zum Beispiel ' + chart.std(client.chart === 'skr03' ? '1000' : '1600') + '.', 'account')
  if (input.cardAccount && !chart.get(input.cardAccount)) throw new AppError('Dieses Konto gibt es nicht.', 'cardAccount')
  if (input.start > today()) throw new AppError('Der Beginn liegt in der Zukunft.', 'start')
  if (db.value('SELECT id FROM cashBooks WHERE clientId = ? AND account = ? AND id IS NOT ?', [client.id, account.nr, id ?? null])) throw new AppError(`Zum Konto ${account.nr} gibt es schon eine Kasse.`, 'account')
  const row = { ...input, account: account.nr, cardAccount: input.cardAccount && chart.get(input.cardAccount)!.nr }
  if (id) {
    const before = getBook(db, client.id, id)
    const used = db.value('SELECT 1 FROM cashEntries WHERE bookId = ? LIMIT 1', [id])
    if (used && (before.account !== row.account || before.start !== row.start || before.opening !== row.opening)) throw new AppError('Konto, Beginn und Anfangsbestand stehen fest, sobald die Kasse Einträge hat.', 'opening')
    db.update('cashBooks', id, row)
    return id
  }
  const created = db.insert('cashBooks', { ...row, clientId: client.id, createdAt: new Date().toISOString() })
  if (!db.value('SELECT 1 FROM cashTemplates WHERE clientId = ? LIMIT 1', [client.id])) standardTemplates(client).forEach((t, position) => db.insert('cashTemplates', { ...t, account: t.account && chart.std(t.account), clientId: client.id, position }))
  return created
}

const corporate = (client: Client) => corporations.includes(client.legalForm)

/** What a small shop pays and takes in cash every week. */
function standardTemplates(client: Client): Omit<Template, 'id' | 'clientId' | 'position'>[] {
  const four = client.chart === 'skr04'
  const accounts = cashAccounts[client.chart]
  const taxed = client.vatMethod !== 'none'
  const t = (name: string, direction: 'in' | 'out', account: string, taxKey: string | null = null) => ({ name, direction, account, taxKey: taxed ? taxKey : null, costCenter: null })
  return [
    ...(settingsOf(client).smallBusiness ? [t('Tageseinnahme', 'in', four ? '4185' : '8195')] : [t('Tageseinnahme 19 %', 'in', four ? '4400' : '8400'), t('Tageseinnahme 7 %', 'in', four ? '4300' : '8300')]),
    t('Von der Bank geholt', 'in', accounts.transit),
    ...(corporate(client) ? [] : [t('Privat eingelegt', 'in', accounts.privateIn)]),
    t('Zur Bank gebracht', 'out', accounts.transit),
    t('Waren 7 %', 'out', four ? '5300' : '3300'), t('Waren 19 %', 'out', four ? '5400' : '3400'), t('Bürobedarf', 'out', four ? '6815' : '4930', '9'), t('Porto', 'out', four ? '6800' : '4910'),
    t('Betriebsbedarf', 'out', four ? '6850' : '4980', '9'), t('Tanken', 'out', four ? '6530' : '4530', '9'), t('Bewirtung', 'out', four ? '6640' : '4650', '9'),
    ...(corporate(client) ? [] : [t('Privat entnommen', 'out', accounts.privateOut)]),
  ]
}

/** Own clearing account for card sales, so that they do not mix with deposits on the way to the bank. */
export function cardAccountOf(db: Db, client: Client, book: Book): string {
  if (book.cardAccount) return book.cardAccount
  const chart = getChart(db, client)
  const [nr, like] = client.chart === 'skr03' ? ['1361', '1360'] : ['1461', '1460']
  const free = chart.std(nr)
  if (chart.gap(free)) throw new AppError(`Die Nummer ${nr} ist in Ihrem Kontenrahmen vergeben. Bitte bei der Kasse ein Konto für Kartenzahlungen angeben.`, 'cardAccount')
  if (!chart.get(free)) {
    db.insert('accountOverrides', { clientId: client.id, nr: free, name: 'Kartenzahlungen unterwegs', basedOn: chart.std(like), props: '{}' })
    forgetChart(db, client.id)
  }
  db.update('cashBooks', book.id, { cardAccount: free })
  book.cardAccount = free
  return book.cardAccount
}

export const getSplits = (text: string): Split[] => json<Split[]>(text, [])
