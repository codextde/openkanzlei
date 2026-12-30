import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { dueBy } from '../../../core/payroll/due.ts'
import { activityWords, contributionGroupWords, personGroupWords } from '../../../core/payroll/keyWords.ts'
import { fundOf, inProfessionalFund } from '../../../core/payroll/professionalFunds.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { plainTable, renderPdf } from '../../pdf.ts'
import { placeOf } from '../practice/place.ts'
import { listNotices, type Notice } from './notices.ts'
import { lastLocked } from './run.ts'
import { employee, employees } from './service.ts'

/**
 * What was reported to the social security funds, for the employee: at least once a year by 30 April, and at once when the job ends
 * (§ 28a Abs. 5 SGB IV, read on 29.12.2026; § 25 DEÜV, which said it before, is repealed). Notices that only concern the accident insurance (92) stay out.
 */
const reported = "reason <> '92' AND state <> 'open'"

export interface SocialCertificateRow {
  employeeId: number
  name: string
  number: number
  year: number
  /** Notices that were submitted, and those still to come. */
  notices: number
  open: number
  /** The year, or the job, is paid to its end and everything is submitted. */
  complete: boolean
  /** The job ended in this year: it is due right after the last notice, `due` is that day. */
  ended: boolean
  due: string | null
}

/** Years with submitted notices, newest first; for everybody without an employee. */
export function socialCertificateRows(db: Db, clientId: number, employeeId: number | null): SocialCertificateRow[] {
  const people = new Map(employeeId ? [[employeeId, employee(db, clientId, employeeId, '9999-12-31')]] : employees(db, clientId, { who: 'all', date: '9999-12-31' }).map((e) => [e.id, e]))
  const last = lastLocked(db, clientId) ?? ''
  const place = placeOf(db, clientId)
  return db
    .all<{ employeeId: number; year: string; notices: number; open: number; submitted: string | null }>(
      `SELECT employeeId, substr(start, 1, 4) AS year, SUM(state <> 'open') AS notices, SUM(state = 'open') AS open, MAX(submittedAt) AS submitted FROM payNotices
       WHERE clientId = $clientId AND reason <> '92' AND ($employeeId IS NULL OR employeeId = $employeeId) GROUP BY employeeId, substr(start, 1, 4) HAVING notices > 0 ORDER BY year DESC`,
      { clientId, employeeId },
    )
    .map((r) => {
      const e = people.get(r.employeeId)!
      const year = Number(r.year)
      const ends = e.end !== null && yearOf(e.end) === year
      return {
        employeeId: e.id, name: `${e.lastName}, ${e.firstName}`, number: e.number, year, notices: r.notices, open: r.open,
        complete: r.open === 0 && last >= (ends ? e.end!.slice(0, 7) : `${year}-12`), ended: ends, due: ends ? (r.open ? null : r.submitted) : dueBy(`${year + 1}-04-30`, place).due,
      }
    })
    .sort((a, b) => b.year - a.year || a.number - b.number)
}

export interface CertificatePerson {
  employeeId: number
  name: string
  number: number
  notices: Notice[]
}
export function certificateNotices(db: Db, client: Client, year: number, employeeId: number | null): CertificatePerson[] {
  const wanted = new Set(db.all<{ id: number }>(`SELECT id FROM payNotices WHERE clientId = $clientId AND ${reported} AND substr(start, 1, 4) = $year AND ($employeeId IS NULL OR employeeId = $employeeId)`, { clientId: client.id, year: String(year), employeeId }).map((r) => r.id))
  if (!wanted.size) return []
  const list = listNotices(db, client).filter((n) => wanted.has(n.id)).sort((a, b) => a.number - b.number || (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '') || a.start.localeCompare(b.start) || a.id - b.id)
  return [...Map.groupBy(list, (n) => n.employeeId)].map(([id, notices]) => ({ employeeId: id, name: fullName(employee(db, client.id, id, '9999-12-31')), number: notices[0]!.number, notices }))
}

/** The same for everybody: it stands once at the top. */
const onTop = ['Betriebsnummer des Arbeitgebers', 'Betriebsnummer des Beschäftigungsbetriebs', 'Hauptbetriebsnummer', 'Name des Arbeitgebers', 'Personalnummer', 'Versicherungsnummer', 'Name', 'Vorname', 'Titel', 'Abgabegrund', 'Stornierung']
/** Data for the tax office and about the health insurance of short-term workers are not for this paper. */
const notShown = ['Steuernummer des Arbeitgebers', 'Steuer-Identifikationsnummer', 'Art der Besteuerung', 'Krankenversicherungsschutz']
/** What the employee reads of one notice, keys in words. */
export const certificateFields = (n: Notice, jobTitle: string | null): [string, string][] =>
  n.fields.filter(([k]) => !onTop.includes(k) && !notShown.includes(k)).map(([k, v]) => [k, k === 'Personengruppe' ? personGroupWords(v) : k.startsWith('Beitragsgruppe') ? contributionGroupWords(v.replaceAll(' ', '')) : k === 'Tätigkeitsschlüssel' ? activityWords(v, jobTitle) : v])
const wordy = (v: string) => v.length > 60
/** Two facts a line; what needs words gets one of its own. */
const factsOf = (rows: [string, string][]): Content[] => [
  grid(rows.filter(([, v]) => !wordy(v))),
  { table: { widths: [116, '*'], body: rows.filter(([, v]) => wordy(v)).map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v]) }, layout: plainTable, fontSize: 8.5 },
].filter((g) => (g.table.body as unknown[]).length)
const grid = (rows: [string, string][]) => ({
  table: { widths: [116, '*', 116, '*'], body: Array.from({ length: Math.ceil(rows.length / 2) }, (_, i): TableCell[] => [rows[i * 2]!, rows[i * 2 + 1] ?? ['', '']].flatMap(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v])) },
  layout: plainTable, fontSize: 8.5,
})

export function socialCertificatePdf(db: Db, client: Client, year: number, employeeId: number | null): Promise<Uint8Array> {
  const list = certificateNotices(db, client, year, employeeId)
  if (!list.length) throw new AppError(`Für ${year} ist noch keine Meldung abgegeben.`, undefined, 404)
  return renderPdf({
    info: { title: `Meldebescheinigung ${year}` },
    footer: (page: number, pages: number) => ({ margin: [48, 14, 40, 0], columns: [{ text: `${client.name}  ·  Stand ${formatDate(today())}`, style: 'muted', fontSize: 7.5 }, { text: `Seite ${page} von ${pages}`, alignment: 'right', style: 'muted', fontSize: 7.5 }] }),
    content: list.map((p, i): Content => {
      const e = employee(db, client.id, p.employeeId, '9999-12-31')
      const facts = new Map(p.notices.at(-1)!.fields)
      const fund = inProfessionalFund(e) ? fundOf(e.pensionFundOffice) : null
      return {
        ...(i > 0 && { pageBreak: 'before' as const }),
        stack: [
          { text: client.name, bold: true }, { text: [client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), style: 'muted', margin: [0, 0, 0, 18] },
          { text: p.name }, { text: e.street ?? '' }, { text: [e.zip, e.city].filter(Boolean).join(' '), margin: [0, 0, 0, 22] },
          { text: `Meldebescheinigung zur Sozialversicherung ${year}`, style: 'title', margin: [0, 0, 0, 6] },
          { text: `Diese Angaben haben wir für Sie an die Sozialversicherung gemeldet (§ 28a Abs. 5 SGB IV). ${fund ? 'Ihr Versorgungswerk hat eine Kopie der Meldungen bekommen.' : 'Aus dem gemeldeten Entgelt berechnet die Rentenversicherung später Ihre Rente.'} Bitte prüfen Sie die Angaben und bewahren Sie das Blatt auf.`, margin: [0, 0, 0, 8] },
          grid([['Versicherungsnummer', facts.get('Versicherungsnummer') ?? 'noch nicht bekannt'], ['Personalnummer', String(p.number)], ['Arbeitgeber', client.name], ['Betriebsnummer', facts.get('Betriebsnummer des Beschäftigungsbetriebs') ?? facts.get('Betriebsnummer des Arbeitgebers') ?? ''], ...(fund ? [['Versorgungswerk', fund.name], ['Mitgliedsnummer', e.pensionFundNumber ?? 'noch nicht bekannt']] as [string, string][] : [])]),
          ...p.notices.map((n): Content => ({
            unbreakable: true,
            stack: [
              { text: n.fields.find(([k]) => k === 'Abgabegrund')![1], style: 'h2', margin: [0, 14, 0, 2] },
              { text: [`Gemeldet am ${formatDate(n.submittedAt)}`, n.cancels ? '. Damit wurde die frühere Meldung mit diesen Angaben storniert.' : n.state === 'replaced' ? '. Diese Meldung wurde später storniert.' : ''], style: 'muted', margin: [0, 0, 0, 3] },
              ...factsOf(certificateFields(n, e.jobTitle)),
            ],
          })),
        ],
      }
    }),
  })
}

export async function certificateFile(db: Db, clientId: number, employeeId: number, year: number): Promise<{ name: string; bytes: Uint8Array }> {
  const e = employee(db, clientId, employeeId, '9999-12-31')
  return { name: `Meldebescheinigung ${year} ${e.lastName} ${e.firstName}.pdf`.replace(/[/\\]/g, '-'), bytes: await socialCertificatePdf(db, getClient(db, clientId), year, employeeId) }
}
