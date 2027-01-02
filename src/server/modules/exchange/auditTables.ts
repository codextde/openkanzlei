import { formatDate } from '../../../core/dates.ts'
import type { Column, Table } from '../../../core/exchange/gdpdu.ts'
import type { AccountKind } from '../../../core/ledger/types.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { berlinDay, jsonAt } from '../../rows.ts'
import { assetSchedule } from '../assets/service.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type DocumentKind, documentKinds } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type BatchOrigin, type EntryRow, type Partner } from '../ledger/service.ts'
import { openItems } from '../opos/service.ts'

export const auditAreas = {
  books: 'Buchungen, Konten und Salden', partners: 'Debitoren und Kreditoren', items: 'Offene Posten', assets: 'Anlagen', cash: 'Kassenbuch', documents: 'Belegliste', payroll: 'Lohnabrechnungen und Lohnkonten (DLS)', log: 'Änderungsprotokoll',
} as const
export type AuditArea = keyof typeof auditAreas
export interface AuditScope {
  fy: FiscalYear
  from: string
  to: string
  areas: AuditArea[]
}

export const originNames: Record<BatchOrigin, string> = {
  manual: 'Erfassung', bank: 'Bank', documents: 'Belege', cash: 'Kasse', invoices: 'Rechnungen', payroll: 'Lohn', assets: 'Anlagen', recurring: 'Wiederkehrend', closing: 'Abschluss', opening: 'EB-Werte', vat: 'Umsatzsteuer', import: 'Import', payments: 'Zahlungen',
}
const kindNames: Record<AccountKind, string> = { asset: 'Aktivkonto', liability: 'Passivkonto', equity: 'Eigenkapital', revenue: 'Ertrag', expense: 'Aufwand', tax_in: 'Vorsteuer', tax_out: 'Umsatzsteuer', carry: 'Vortrag', stat: 'Statistisch', customer: 'Debitor', supplier: 'Kreditor' }
const phases = { open: 'Eröffnungsbuchung', run: 'Laufende Buchung', close: 'Abschlussbuchung' }
const books = { all: 'Alle Bereiche', hgb: 'Nur Handelsbilanz', tax: 'Nur Steuerbilanz', calc: 'Nur Kalkulation' }
export const actionNames: Record<string, string> = {
  create: 'Angelegt', update: 'Geändert', save: 'Gespeichert', setting: 'Einstellung geändert', change: 'Geändert', upload: 'Abgelegt', undo: 'Zurückgenommen', restore: 'Wiederhergestellt', cancelExport: 'Übergabe verworfen', delete: 'Gelöscht', remove: 'Gelöscht', book: 'Gebucht', commit: 'Festgeschrieben', reverse: 'Storniert', import: 'Eingelesen', undoImport: 'Import zurückgenommen', export: 'Übergeben', access: 'Zugriff geändert',
}

/** Parts of the log that belong to the books; payroll, tax files and correspondence have no place in a tax audit package. */
const entityNames: Record<string, string> = {
  entry: 'Buchung', batch: 'Stapel', account: 'Konto', partner: 'Debitor oder Kreditor', partnerTerms: 'Zahlungsbedingungen', openItem: 'Offener Posten', openItems: 'Offene Posten', fiscalYear: 'Wirtschaftsjahr', client: 'Stammdaten', recurring: 'Wiederkehrende Buchung',
  bankTransaction: 'Bankumsatz', cashBook: 'Kassenbuch', cashEntry: 'Kassenbuchung', asset: 'Anlage', assetRun: 'Abschreibungslauf', assetEvent: 'Bewegung einer Anlage', document: 'Beleg', salesDoc: 'Ausgangsrechnung', exchangeImport: 'Import', exchangeExport: 'Übergabe',
}

const text = <R>(name: string, value: Column<R>['value'], more: Partial<Column<R>> = {}): Column<R> => ({ name, type: 'text', value, max: 60, ...more })
const money = <R>(name: string, value: Column<R>['value'], about?: string): Column<R> => ({ name, type: 'money', value, about })
const day = <R>(name: string, value: Column<R>['value'], about?: string): Column<R> => ({ name, type: 'date', value, about })
const whole = <R>(name: string, value: Column<R>['value'], more: Partial<Column<R>> = {}): Column<R> => ({ name, type: 'number', value, ...more })

const has = (db: Db, table: string) => db.value("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]) !== null

/** Everything the books of a period consist of, table by table. Tables without a row stay out. */
export function auditTables(db: Db, client: Client, s: AuditScope): Table[] {
  const tables: Table[] = []
  const add = <R>(t: Table<R>) => void (t.rows.length && tables.push(t as Table))
  const wants = new Set(s.areas)
  const people = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]))
  const chart = getChart(db, client)
  const span = { clientId: client.id, fy: s.fy.id, from: s.from, to: s.to }
  const sum = balances(db, client.id, s.fy, { from: s.from, to: s.to })

  if (wants.has('books')) {
    type Entry = EntryRow & { batch: string; batchOrigin: BatchOrigin; committedAt: string | null }
    const entries = db.all<Entry>(
      `SELECT e.*, b.name AS batch, b.origin AS batchOrigin, b.committedAt FROM entries e JOIN batches b ON b.id = e.batchId
       WHERE e.clientId = $clientId AND e.fiscalYearId = $fy AND e.date >= $from AND e.date <= $to ORDER BY e.journalNo IS NULL, e.journalNo, e.date, e.id`, span)
    add<Entry>({
      file: 'buchungen.csv', name: 'Buchungen', about: 'Journal: jede Buchung mit Konto, Gegenkonto und Umsatz, in der Reihenfolge der Festschreibung', keys: 1, rows: entries,
      columns: [
        whole('Buchung', (e) => e.id, { about: 'Eindeutige Nummer der Buchung' }), whole('Journalnummer', (e) => e.journalNo, { about: 'Lückenlos je Wirtschaftsjahr, leer solange nicht festgeschrieben' }), day('Festgeschrieben', (e) => (e.journalNo ? e.committedAt : null)),
        day('Belegdatum', (e) => e.date), text('Belegnummer', (e) => e.doc1, { max: 36 }), text('Belegfeld2', (e) => e.doc2, { max: 36 }), text('Konto', (e) => e.account, { max: 9, refers: 'Konten' }), text('Gegenkonto', (e) => e.contra, { max: 9, refers: 'Konten' }),
        money('Umsatz', (e) => (e.reversal ? -e.amount : e.amount), 'Bruttobetrag, bei Generalumkehr negativ'), text('SH', (e) => e.side, { max: 1, about: 'Seite des Kontos', map: { S: 'Soll', H: 'Haben' } }), text('Steuerschluessel', (e) => e.taxKey, { max: 4 }),
        text('Buchungstext', (e) => e.text), money('Skonto', (e) => e.discount), text('Kostenstelle', (e) => e.cost1, { max: 36 }), text('Kostentraeger', (e) => e.cost2, { max: 36 }), day('Faellig', (e) => e.dueDate), day('Leistungsdatum', (e) => e.serviceDate),
        text('Waehrung', (e) => e.currency, { max: 3 }), money('Fremdwaehrungsbetrag', (e) => e.fxAmount), { name: 'Kurs', type: 'decimal', digits: 6, value: (e) => e.fxRate },
        text('Art', (e) => phases[e.phase], { max: 20 }), text('Bereich', (e) => books[e.book], { max: 20 }), text('Generalumkehr', (e) => (e.reversal ? 'J' : 'N'), { max: 1 }), whole('StornoZu', (e) => e.reversalOf, { about: 'Buchung, die storniert wird' }),
        whole('Beleg', (e) => e.documentId, { refers: 'Belege' }), text('Stapel', (e) => e.batch, { max: 80 }), text('Herkunft', (e) => originNames[e.batchOrigin], { max: 20 }), day('Erfasst', (e) => e.createdAt), text('ErfasstUm', (e) => time(e.createdAt), { max: 8, about: 'Uhrzeit in Deutschland' }), text('ErfasstVon', (e) => people.get(e.createdBy ?? 0) ?? 'System', { max: 120 }),
        text('Pruefsumme', (e) => e.hash, { max: 64, about: 'SHA-256 über die Buchung und die Prüfsumme davor' }),
      ],
    })
    type Posting = { id: number; entryId: number; date: string; account: string; debit: number; credit: number; vatCode: VatCode | null; vatBase: number; cost1: string | null }
    add<Posting>({
      file: 'buchungszeilen.csv', name: 'Buchungszeilen', about: 'Kontobewegungen: jede Buchung aufgelöst in Soll und Haben, mit den Steuerzeilen', keys: 1,
      rows: db.all<Posting>('SELECT id, entryId, date, account, debit, credit, vatCode, vatBase, cost1 FROM postings WHERE clientId = $clientId AND fiscalYearId = $fy AND date >= $from AND date <= $to ORDER BY account, date, id', span),
      columns: [
        whole('Zeile', (p) => p.id), whole('Buchung', (p) => p.entryId, { refers: 'Buchungen' }), day('Belegdatum', (p) => p.date), text('Konto', (p) => p.account, { max: 9, refers: 'Konten' }), money('Soll', (p) => p.debit), money('Haben', (p) => p.credit),
        text('Steuerart', (p) => p.vatCode, { max: 12, refers: 'Steuerarten' }), money('Bemessungsgrundlage', (p) => (p.vatCode ? p.vatBase : null)), text('Kostenstelle', (p) => p.cost1, { max: 36 }),
      ],
    })
    const used = new Set([...sum.keys(), ...entries.flatMap((e) => [e.account, e.contra])])
    add<string>({
      file: 'konten.csv', name: 'Konten', about: `Bebuchte Sach- und Personenkonten mit Salden vom ${formatDate(s.from)} bis ${formatDate(s.to)}`, keys: 1, rows: [...used].sort((a, b) => a.length - b.length || a.localeCompare(b)),
      columns: [
        text('Konto', (nr) => nr, { max: 9 }), text('Bezeichnung', (nr) => chart.get(nr)?.name, { max: 300 }), text('Kontenart', (nr) => kindNames[chart.get(nr)?.kind ?? 'stat'], { max: 20 }), text('Steuerautomatik', (nr) => chart.get(nr)?.auto, { max: 12, about: 'Steuerart, die das Konto von selbst rechnet' }),
        text('Abschlussposition', (nr) => chart.get(nr)?.hgb, { max: 60, about: 'Gliederung nach §§ 266, 275 HGB' }), money('EBWert', (nr) => sum.get(nr)?.opening ?? 0, 'Eröffnungswert des Wirtschaftsjahres, Soll positiv'), money('Vorher', (nr) => sum.get(nr)?.before ?? 0, 'Bewegung im Wirtschaftsjahr vor dem Zeitraum'),
        money('Soll', (nr) => sum.get(nr)?.debit ?? 0), money('Haben', (nr) => sum.get(nr)?.credit ?? 0), money('Saldo', (nr) => sum.get(nr)?.balance ?? 0, 'Soll positiv, Haben negativ'),
      ],
    })
    const codes = db.all<{ vatCode: VatCode }>('SELECT DISTINCT vatCode FROM postings WHERE clientId = $clientId AND fiscalYearId = $fy AND date >= $from AND date <= $to AND vatCode IS NOT NULL ORDER BY vatCode', span).map((r) => vatRules[r.vatCode])
    add<(typeof codes)[number]>({ file: 'steuerarten.csv', name: 'Steuerarten', about: 'Bedeutung der Steuerarten in den Buchungszeilen', keys: 1, rows: codes, columns: [text('Steuerart', (r) => r.code, { max: 12 }), text('Bezeichnung', (r) => r.label, { max: 120 }), { name: 'Steuersatz', type: 'decimal', digits: 2, value: (r) => r.rate }] })
    add<{ nr: string; name: string; dimension: number }>({ file: 'kostenstellen.csv', name: 'Kostenstellen', about: 'Kostenstellen (1) und Kostenträger (2)', keys: 1, rows: db.all('SELECT nr, name, dimension FROM costCenters WHERE clientId = ? ORDER BY dimension, nr', [client.id]), columns: [text('Nummer', (k) => k.nr, { max: 36 }), text('Bezeichnung', (k) => k.name, { max: 120 }), whole('Art', (k) => k.dimension)] })
  }
  if (wants.has('partners')) add<Partner>({
    file: 'personen.csv', name: 'Personenkonten', about: 'Debitoren und Kreditoren mit Anschrift und Bankverbindung', keys: 1, rows: db.all<Partner>('SELECT * FROM partners WHERE clientId = ? ORDER BY account', [client.id]),
    columns: [
      text('Konto', (p) => p.account, { max: 9 }), text('Art', (p) => (p.kind === 'customer' ? 'D' : 'K'), { max: 1, map: { D: 'Debitor', K: 'Kreditor' } }), text('Name', (p) => p.name, { max: 200 }), text('Strasse', (p) => p.street, { max: 120 }), text('PLZ', (p) => p.zip, { max: 12 }), text('Ort', (p) => p.city, { max: 80 }), text('Land', (p) => p.country, { max: 2 }),
      text('UStIdNr', (p) => p.vatId, { max: 20 }), text('Steuernummer', (p) => p.taxNumber, { max: 20 }), text('IBAN', (p) => p.iban, { max: 34 }), text('BIC', (p) => p.bic, { max: 11 }), whole('Zahlungsziel', (p) => p.termDays), whole('Skontotage', (p) => p.discountDays), { name: 'Skontosatz', type: 'decimal', digits: 2, value: (p) => p.discountPercent },
    ],
  })
  if (wants.has('items')) add<ReturnType<typeof openItems>[number]>({
    file: 'offene_posten.csv', name: 'OffenePosten', about: `Offene Posten der Debitoren und Kreditoren am ${formatDate(s.to)}`, keys: 1, rows: openItems(db, client.id, { asOf: s.to }),
    columns: [
      whole('Buchung', (o) => o.entryId, { about: 'Buchung, die den Posten eröffnet hat' }), text('Konto', (o) => o.account, { max: 9, refers: 'Personenkonten' }), text('Name', (o) => o.name, { max: 200 }), text('Belegnummer', (o) => o.doc1, { max: 36 }), day('Belegdatum', (o) => o.date), day('Faellig', (o) => o.dueDate),
      money('Betrag', (o) => o.amount), money('Bezahlt', (o) => o.paid), money('Offen', (o) => o.open),
    ],
  })
  if (wants.has('assets')) assetTables(db, client, s, add)
  if (wants.has('cash')) {
    type Line = { id: number; date: string; account: string; contra: string; doc1: string | null; text: string | null; debit: number; credit: number; balance: number }
    const rows: Line[] = []
    for (const account of chart.all().filter((a) => a.cash && sum.has(a.nr))) {
      const start = sum.get(account.nr)!
      let balance = start.opening + start.before
      for (const p of db.all<Omit<Line, 'balance'>>(
        `SELECT p.id, p.date, p.account, CASE WHEN e.account = p.account THEN e.contra ELSE e.account END AS contra, e.doc1, e.text, p.debit, p.credit FROM postings p JOIN entries e ON e.id = p.entryId
         WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.account = $nr AND p.phase <> 'open' AND p.date >= $from AND p.date <= $to ORDER BY p.date, p.id`, { ...span, nr: account.nr })) rows.push({ ...p, balance: (balance += p.debit - p.credit) })
    }
    add<Line>({
      file: 'kassenbuch.csv', name: 'Kassenbuch', about: 'Bewegungen der Kassenkonten mit fortlaufendem Bestand', keys: 1, rows,
      columns: [whole('Zeile', (l) => l.id), text('Kassenkonto', (l) => l.account, { max: 9 }), day('Datum', (l) => l.date), text('Belegnummer', (l) => l.doc1, { max: 36 }), text('Text', (l) => l.text), text('Gegenkonto', (l) => l.contra, { max: 9 }), money('Einnahme', (l) => l.debit), money('Ausgabe', (l) => l.credit), money('Bestand', (l) => l.balance, 'Bestand nach dieser Zeile')],
    })
  }
  if (wants.has('documents')) add<AuditDocument>({
    file: 'belege.csv', name: 'Belege', about: 'Belege des Zeitraums mit Prüfsumme der Datei', keys: 1, rows: auditDocuments(db, client.id, s),
    columns: [
      whole('Beleg', (d) => d.id), text('Datei', (d) => documentPath(d), { max: 220, about: 'Pfad in diesem Paket, wenn die Dateien beiliegen' }), text('Art', (d) => documentKinds[d.kind], { max: 30 }), text('Belegnummer', (d) => d.number, { max: 60 }), day('Belegdatum', (d) => d.date), text('Partner', (d) => d.partnerName, { max: 200 }), money('Betrag', (d) => d.amount),
      day('Abgelegt', (d) => d.createdAt), text('AbgelegtVon', (d) => people.get(d.createdBy ?? 0) ?? 'System', { max: 120 }), text('SHA256', (d) => d.sha, { max: 64 }),
    ],
  })
  if (wants.has('payroll') && has(db, 'payslips')) {
    type Slip = { id: number; number: number; name: string; month: string; payMonth: string; gross: number; tax: number; social: number; net: number; payout: number; cost: number; status: string }
    add<Slip>({
      file: 'lohnabrechnungen.csv', name: 'Lohnabrechnungen', about: 'Eine Zeile je Abrechnung. Die Lohnkonten nach der Digitalen LohnSchnittstelle (§ 41 Abs. 1 Satz 7 EStG) liegen je Kalenderjahr im Ordner lohn_dls_JJJJ.', keys: 1,
      rows: db.all<Slip>(`SELECT s.id, m.number, m.lastName || ', ' || m.firstName AS name, s.month, s.payMonth, s.gross, s.tax, s.social, s.net, s.payout, s.cost, r.status FROM payslips s JOIN employees m ON m.id = s.employeeId JOIN payRuns r ON r.id = s.runId
        WHERE s.clientId = $clientId AND s.payMonth >= substr($from, 1, 7) AND s.payMonth <= substr($to, 1, 7) ORDER BY s.payMonth, m.number, s.id`, { clientId: client.id, from: s.from, to: s.to }),
      columns: [
        whole('Abrechnung', (p) => p.id), whole('Personalnummer', (p) => p.number), text('Name', (p) => p.name, { max: 120 }), text('Monat', (p) => p.month, { max: 7, about: 'Monat, für den abgerechnet wird' }), text('Zahlmonat', (p) => p.payMonth, { max: 7 }), money('Brutto', (p) => p.gross), money('Steuern', (p) => p.tax), money('Sozialversicherung', (p) => p.social, 'Anteil der Beschäftigten'),
        money('Netto', (p) => p.net), money('Auszahlung', (p) => p.payout), money('Gesamtkosten', (p) => p.cost), text('Festgeschrieben', (p) => (p.status === 'locked' ? 'J' : 'N'), { max: 1 }),
      ],
    })
  }
  if (wants.has('log')) {
    type Log = { id: number; at: string; userId: number | null; action: string; entity: string; entityId: string | null; data: string | null }
    add<Log>({
      file: 'protokoll.csv', name: 'Protokoll', about: 'Änderungsprotokoll: alles zu den Buchungen des Zeitraums, gleich wann es war, und zu Stammdaten, Belegen und Übergaben ab dem ersten Tag', keys: 1,
      rows: db.all<Log>(
        `SELECT l.id, l.at, l.userId, l.action, l.entity, l.entityId, l.data FROM auditLog l LEFT JOIN entries e ON l.entity = 'entry' AND e.id = CAST(l.entityId AS INTEGER) LEFT JOIN batches b ON l.entity = 'batch' AND b.id = CAST(l.entityId AS INTEGER)
         WHERE l.clientId = $clientId AND l.entity IN (SELECT value FROM json_each($entities)) AND CASE l.entity
           WHEN 'entry' THEN COALESCE(e.date, ${jsonAt('l.data', '$.date')}, ${jsonAt('l.data', '$.before.date')}, $from) BETWEEN $from AND $to
           WHEN 'batch' THEN b.id IS NULL OR (b.start <= $to AND b."end" >= $from) ELSE ${berlinDay('l.at')} >= $from END ORDER BY l.id`, { clientId: client.id, from: s.from, to: s.to, entities: JSON.stringify(Object.keys(entityNames)) }),
      columns: [whole('Nummer', (l) => l.id), day('Datum', (l) => l.at), text('Uhrzeit', (l) => time(l.at), { max: 8 }), text('Person', (l) => people.get(l.userId ?? 0) ?? 'System', { max: 120 }), text('Vorgang', (l) => actionNames[l.action] ?? l.action, { max: 60 }), text('Gegenstand', (l) => entityNames[l.entity], { max: 60 }), text('Kennung', (l) => l.entityId, { max: 60 }), text('Inhalt', (l) => l.data, { max: 2000 })],
    })
  }
  return tables
}

const clock = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const time = (at: string) => clock.format(new Date(at))

function assetTables(db: Db, client: Client, s: AuditScope, add: <R>(t: Table<R>) => void): void {
  if (has(db, 'assets')) {
    type Asset = { number: string; name: string; account: string; acquired: string; cost: number; supplier: string | null; documentNo: string | null; disposalDate: string | null; proceeds: number | null }
    add<Asset>({
      file: 'anlagen.csv', name: 'Anlagen', about: 'Anlagenverzeichnis: Anschaffung und Abgang jedes Wirtschaftsguts', keys: 1,
      rows: db.all<Asset>("SELECT number, name, account, acquired, cost, supplier, documentNo, disposalDate, proceeds FROM assets WHERE clientId = ? AND acquired <= ? AND (disposalDate IS NULL OR disposalDate >= ?) ORDER BY account, number", [client.id, s.to, s.from]),
      columns: [text('Inventarnummer', (a) => a.number, { max: 30 }), text('Bezeichnung', (a) => a.name, { max: 200 }), text('Konto', (a) => a.account, { max: 9 }), day('Anschaffung', (a) => a.acquired), money('Anschaffungskosten', (a) => a.cost), text('Lieferant', (a) => a.supplier, { max: 200 }), text('Belegnummer', (a) => a.documentNo, { max: 60 }), day('Abgang', (a) => a.disposalDate), money('Erloes', (a) => a.proceeds)],
    })
  }
  type Row = ReturnType<typeof assetSchedule>[number]
  add<Row>({
    file: 'anlagenspiegel.csv', name: 'Anlagenspiegel', about: `Entwicklung des Anlagevermögens je Konto bis ${formatDate(s.to)}, Steuerrecht`, keys: 1, rows: assetSchedule(db, client.id, s.fy.id, 'tax', s.to),
    columns: [
      text('Konto', (r) => r.account, { max: 9 }), text('Bezeichnung', (r) => r.name, { max: 200 }), text('Position', (r) => r.positionName, { max: 200 }), money('KostenBeginn', (r) => r.costOpening, 'Anschaffungs- und Herstellungskosten am Anfang'), money('Zugang', (r) => r.costAdditions), money('Abgang', (r) => r.costDisposals), money('Umbuchung', (r) => r.costTransfers), money('KostenEnde', (r) => r.costClosing),
      money('AbschreibungBeginn', (r) => r.depreciationOpening), money('AbschreibungJahr', (r) => r.depreciationYear), money('Zuschreibung', (r) => r.writeUps), money('AbschreibungEnde', (r) => r.depreciationClosing), money('Buchwert', (r) => r.bookValue), money('BuchwertVorjahr', (r) => r.previousBookValue),
    ],
  })
}

export interface AuditDocument {
  id: number
  sha: string
  name: string
  mime: string
  size: number
  kind: DocumentKind
  number: string | null
  date: string | null
  partnerName: string | null
  amount: number | null
  createdAt: string
  createdBy: number | null
}
/** Papers of the books: tied to a posting of the period, or dated in it and not private to payroll, tax or correspondence. */
export const auditDocuments = (db: Db, clientId: number, s: Pick<AuditScope, 'fy' | 'from' | 'to'>, limited = false): AuditDocument[] =>
  db.all<AuditDocument>(
    `SELECT id, sha, name, mime, size, kind, number, date, partnerName, amount, createdAt, createdBy FROM documents d WHERE clientId = $clientId AND deletedAt IS NULL AND limited = ${limited ? 1 : 0}
       AND (EXISTS (SELECT 1 FROM entries e WHERE e.documentId = d.id AND e.clientId = d.clientId AND e.fiscalYearId = $fy AND e.date >= $from AND e.date <= $to)
         OR (kind IN ('invoice_in','invoice_out','receipt','cash','bank') AND COALESCE(date, ${berlinDay('createdAt')}) BETWEEN $from AND $to AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.documentId = d.id)))
     ORDER BY COALESCE(date, createdAt), id`, { clientId, fy: s.fy.id, from: s.from, to: s.to })
export const documentPath = (d: Pick<AuditDocument, 'id' | 'name'>): string => `belege/${d.id}_${d.name.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-120)}`
