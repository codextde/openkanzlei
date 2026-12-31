import type { TableCell } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import { compareBalances, type Difference } from '../../../core/exchange/compare.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { letterPdf, plainTable } from '../../pdf.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'
import { exchangeSettings } from './settings.ts'

/** Moving a client from another program: what the old firm sends, in which order it comes in, and whether the sums agree. */
export interface MoveState {
  /** datev: files in the DATEV format. gobd: a data set for tax audits with an index.xml. other: tables as CSV. */
  source: 'datev' | 'gobd' | 'other'
  /** First day of the first year that comes with its postings. */
  firstYear: string | null
  /** Steps the old firm has nothing for. */
  skipped: string[]
  oldFirm: { name: string; street: string; zip: string; city: string }
  finishedAt: string | null
}
const start: MoveState = { source: 'datev', firstYear: null, skipped: [], oldFirm: { name: '', street: '', zip: '', city: '' }, finishedAt: null }
export const getMove = (db: Db, clientId: number): MoveState | null => {
  const text = db.value<string>('SELECT state FROM exchangeMoves WHERE clientId = ?', [clientId])
  return text ? { ...start, ...readRow('Stand der Übernahme', { text }, () => json<Partial<MoveState>>(text, {})) } : null
}
export function saveMove(db: Db, clientId: number, change: Partial<MoveState>): MoveState {
  const state = { ...start, ...getMove(db, clientId), ...change }
  db.run('INSERT INTO exchangeMoves (clientId, state, updatedAt) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state, updatedAt = excluded.updatedAt', [clientId, JSON.stringify(state), new Date().toISOString()])
  return state
}

export interface MoveStep {
  key: string
  title: string
  /** What the old firm delivers. */
  ask: string
  /** What it is good for, and what happens without it. */
  why: string
  state: 'done' | 'open' | 'skipped' | 'bad'
  detail: string | null
  optional: boolean
  yearId?: number
  /** The page that takes it in; without one it goes into the box on the page of the move. */
  link?: string
}

const asked = {
  datev: {
    terms: 'Export der Stammdaten im DATEV-Format, Auswahl „Zahlungsbedingungen“', accounts: 'Export der Stammdaten im DATEV-Format, Auswahl „Kontenbeschriftungen“', partners: 'Export der Stammdaten im DATEV-Format, Auswahl „Debitoren/Kreditoren“', texts: 'Export der Stammdaten im DATEV-Format, Auswahl „Buchungstextkonstanten“ oder „Textschlüssel“',
    recurring: 'Export der Bewegungsdaten im DATEV-Format, Auswahl „Wiederkehrende Buchungen“', documents: 'Belegarchiv als ZIP mit document.xml, oder ein Archivmedium (Ordner mit Verzeichnis und Dateien) als ZIP. Je Datei höchstens 60 MB',
    opening: (day: string) => `Buchungsstapel mit den EB-Werten zum ${day}. Ersatzweise die Summen- und Saldenliste als CSV`, bookings: (year: string) => `Export der Bewegungsdaten im DATEV-Format, Auswahl „Buchungsstapel“, alle Stapel des Wirtschaftsjahres ${year}`,
  },
  gobd: {
    terms: null, accounts: 'Ist im Datensatz für die Betriebsprüfung enthalten (Tabelle der Konten)', partners: 'Ist im Datensatz für die Betriebsprüfung enthalten, bei manchen Programmen als eigener Export der Debitoren und Kreditoren', texts: null, recurring: null,
    documents: 'Archivmedium oder Belegexport: Ordner mit Verzeichnis und Dateien als ZIP. Je Datei höchstens 60 MB',
    opening: (day: string) => `Ist im Datensatz enthalten: als Buchungen zum ${day} oder als EB-Wert in der Kontentabelle`, bookings: (year: string) => `Datenträgerüberlassung nach GoBD (Z3) für ${year}: der ganze Ordner mit index.xml und allen Tabellen als ZIP`,
  },
  other: {
    terms: null, accounts: 'Kontenplan als CSV mit Nummer und Bezeichnung', partners: 'Kunden und Lieferanten als CSV mit Kontonummer, Name, Anschrift und Bankverbindung', texts: 'Buchungstexte als CSV mit den Spalten Nummer und Buchungstext', recurring: null,
    documents: 'Belege als ZIP, die Belegnummer im Dateinamen oder ein Verzeichnis (CSV) mit Dateiname, Nummer und Datum. Je Datei höchstens 60 MB',
    opening: (day: string) => `Summen- und Saldenliste zum ${day} als CSV, mit Debitoren und Kreditoren einzeln`, bookings: (year: string) => `Buchungsjournal ${year} als CSV mit Datum, Betrag, Konto, Gegenkonto, Belegnummer und Text`,
  },
} as const

/** The steps with their state read from the books, not from ticks. */
export function moveSteps(db: Db, client: Client, state: MoveState): MoveStep[] {
  const imported = new Map(db.all<{ kind: string; rows: number }>("SELECT kind, SUM(total) AS rows FROM exchangeImports WHERE clientId = ? AND status = 'done' GROUP BY kind", [client.id]).map((r) => [r.kind, r.rows]))
  const ask = asked[state.source]
  const step = (key: string, title: string, text: string | null, why: string, kinds: string[], optional = true): MoveStep[] => {
    const rows = kinds.reduce((n, k) => n + (imported.get(k) ?? 0), 0)
    return text === null ? [] : [{ key, title, ask: text, why, optional, state: rows ? 'done' : state.skipped.includes(key) ? 'skipped' : 'open', detail: rows ? `${rows.toLocaleString('de-DE')} Zeilen eingelesen` : null }]
  }
  /** Things another page takes in; what counts is what is there. */
  const elsewhere = (key: string, title: string, text: string, why: string, path: string, there: number, unit?: string): MoveStep => ({
    key, title, ask: text, why, optional: true, link: path, state: there ? 'done' : state.skipped.includes(key) ? 'skipped' : 'open', detail: there && unit ? `${there.toLocaleString('de-DE')} ${unit}` : null,
  })
  const steps: MoveStep[] = [
    ...step('terms', 'Zahlungsbedingungen', ask.terms, 'Adressen nennen nur die Nummer der Zahlungsbedingung. Deshalb kommt diese Datei vor den Debitoren und Kreditoren.', ['terms']),
    ...step('accounts', 'Kontenbeschriftungen', ask.accounts, 'Eigene Namen und eigene Konten des Mandanten. Ohne sie fehlen beim Einlesen der Buchungen einzelne Konten, die Sie dann von Hand zuordnen.', ['accounts', 'csvAccounts']),
    ...step('partners', 'Debitoren und Kreditoren', ask.partners, 'Namen, Anschriften, Bankverbindungen und USt-IdNr. Ohne sie heißen die Konten „Debitor 10001“.', ['partners', 'csvPartners'], state.source !== 'datev'),
    ...step('texts', 'Buchungstexte', ask.texts, 'Stehen danach beim Buchen in der Vorlagensuche.', ['texts']),
  ]
  const entries = db.all<{ fy: number; n: number; open: number }>("SELECT fiscalYearId AS fy, SUM(phase <> 'open') AS n, SUM(phase = 'open') AS open FROM entries WHERE clientId = ? GROUP BY fiscalYearId", [client.id])
  const years = moveYears(db, client, state)
  for (const [i, y] of years.entries()) {
    const have = entries.find((e) => e.fy === y.id)
    if (i === 0) {
      const key = `opening:${y.id}`
      steps.push({
        key, yearId: y.id, title: `Eröffnungswerte ${y.name}`, optional: false, state: have?.open ? 'done' : state.skipped.includes(key) ? 'skipped' : 'open', detail: have?.open ? `${have.open.toLocaleString('de-DE')} EB-Werte gebucht` : null, ask: ask.opening(formatDate(y.start)),
        why: 'Damit die Salden stimmen. Später folgende Jahre bekommen ihre Eröffnungswerte beim Jahreswechsel im Programm oder aus der Datei.',
      })
    }
    const key = `bookings:${y.id}`
    steps.push({
      key, yearId: y.id, title: `Buchungen ${y.name}`, optional: false, state: have?.n ? 'done' : state.skipped.includes(key) ? 'skipped' : 'open', detail: have?.n ? `${have.n.toLocaleString('de-DE')} Buchungen` : null, ask: ask.bookings(y.name),
      why: 'Mit allen Buchungen stehen Kontoblätter, offene Posten und Vorjahreswerte sofort zur Verfügung. Kostenstellen legt das Einlesen selbst an.',
    })
  }
  const count = (sql: string) => db.value<number>(sql, [client.id]) ?? 0
  steps.push(
    ...step('recurring', 'Wiederkehrende Buchungen', ask.recurring, 'Miete, Leasing und Ähnliches laufen dann ohne Unterbrechung weiter.', ['recurring']),
    elsewhere('assets', 'Anlagen', 'Anlagenverzeichnis oder Inventarliste als CSV oder Excel mit Bezeichnung, Konto, Anschaffung, Kosten, Nutzungsdauer und Buchwert', 'Für die Anlagenbuchführung gibt es kein allgemeines Format. Die Liste wird auf der Seite Anlagen eingelesen und mit den Sachkonten verglichen.', '/anlagen', count('SELECT COUNT(*) FROM assets WHERE clientId = ?'), 'Anlagen'),
    elsewhere('staff', 'Mitarbeiter', 'Personalstammdaten als CSV, dazu die Lohnkonten des laufenden Jahres als PDF', 'Nur wenn Sie auch den Lohn übernehmen. Die Stammdaten liest die Seite Mitarbeiter ein, die Vorträge des Jahres stehen in den Lohnkonten.', '/mitarbeiter', count('SELECT COUNT(*) FROM employees WHERE clientId = ?')),
    ...step('documents', 'Belege', ask.documents, 'Kommen nach den Buchungen: Das Programm hängt jeden Beleg an die Buchung mit derselben Kennung oder Belegnummer.', ['documents']),
  )
  for (const y of years) {
    const c = compareYear(db, client, y.id)
    const key = `control:${y.id}`
    steps.push({
      key, yearId: y.id, title: `Kontrolle ${y.name}`, optional: false, ask: `Summen- und Saldenliste ${y.name} als CSV${y.status === 'closed' ? '' : ', Stand der letzten übergebenen Buchung'}${state.source === 'gobd' ? '. Hat die Kontentabelle des Datensatzes Salden, kommen sie von dort' : ''}`, why: 'Das Programm vergleicht jeden Saldo mit dem alten Bestand. Erst wenn nichts abweicht, ist der Umzug fertig.',
      state: c.control ? (c.differences.length ? 'bad' : 'done') : state.skipped.includes(key) ? 'skipped' : 'open',
      detail: c.control ? (c.differences.length ? `${c.differences.length.toLocaleString('de-DE')} ${c.differences.length === 1 ? 'Konto weicht' : 'Konten weichen'} ab` : `Alle ${c.same.toLocaleString('de-DE')} Salden stimmen überein`) : null,
    })
  }
  return steps
}
export const moveYears = (db: Db, client: Client, state: MoveState): FiscalYear[] => fiscalYears(db, client.id).filter((y) => (!state.firstYear || y.start >= state.firstYear) && (y.start <= today() || db.value('SELECT 1 FROM entries WHERE fiscalYearId = ? LIMIT 1', [y.id]) !== null)).reverse()

export interface Comparison {
  control: { name: string; asOf: string; createdAt: string; id: number } | null
  differences: Difference[]
  same: number
}
/** Balances of the old program against ours on the same day. */
export function compareYear(db: Db, client: Client, yearId: number): Comparison {
  const fy = fiscalYear(db, client.id, yearId)
  const control = db.one<{ id: number; name: string; asOf: string; rows: string; createdAt: string }>('SELECT id, name, asOf, rows, createdAt FROM exchangeControls WHERE clientId = ? AND fiscalYearId = ?', [client.id, yearId])
  if (!control) return { control: null, differences: [], same: 0 }
  const chart = getChart(db, client)
  const ours = new Map([...balances(db, client.id, fy, { to: control.asOf })].filter(([nr]) => chart.get(nr)?.kind !== 'carry').map(([nr, b]) => [nr, { name: chart.get(nr)?.name ?? '', balance: b.balance }]))
  const theirs = readRow('Vergleichsliste', control, (r) => json<[string, string, number][]>(r.rows, [])).map(([account, name, balance]) => ({ account, name, balance }))
  const { rows: _, ...about } = control
  return { control: about, ...compareBalances(theirs, ours) }
}

/** Letter to the former firm with the list of files. */
export function moveLetter(db: Db, client: Client): Promise<Uint8Array> {
  const state = getMove(db, client.id)
  if (!state) throw new AppError('Der Umzug ist noch nicht begonnen.')
  const numbers = exchangeSettings(db, client)
  const steps = moveSteps(db, client, state).filter((s) => (s.state === 'open' || s.state === 'bad') && !(state.source === 'gobd' && s.ask.startsWith('Ist im Datensatz')))
  const rows: TableCell[][] = steps.map((s, i) => [{ text: String(i + 1), style: 'muted' }, { text: s.title, bold: true }, s.ask])
  return letterPdf(db, {
    to: { name: state.oldFirm.name || 'Bisherige Kanzlei', street: state.oldFirm.street, zip: state.oldFirm.zip, city: state.oldFirm.city },
    subject: `Übernahme der Buchführung: ${client.name}`,
    facts: [['Unser Zeichen', String(client.number)], ...(client.taxNumber ? [['Steuernummer', client.taxNumber] as [string, string]] : [])],
    content: [
      'Sehr geehrte Damen und Herren,', '\n',
      `wir übernehmen die Buchführung von ${client.name}. Bitte stellen Sie uns die folgenden Daten zur Verfügung, möglichst in dieser Reihenfolge:`, '\n',
      { table: { widths: [14, 150, '*'], headerRows: 1, body: [[{ text: '', style: 'th' }, { text: 'Daten', style: 'th' }, { text: 'Format', style: 'th' }], ...rows] }, layout: plainTable }, '\n',
      ...(state.source === 'datev' && numbers.consultantUsed ? [`Unsere Beraternummer ist ${numbers.consultantUsed}${numbers.clientNumber ? `, die Mandantennummer ${numbers.clientNumber}` : ''}. `, '\n'] : []),
      'Die Vollmacht unseres Mandanten legen wir bei.', '\n', '\n', 'Mit freundlichen Grüßen',
    ],
  })
}
