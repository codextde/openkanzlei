import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth, monthNames, today } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { countryName, exemptIn } from '../../../core/payroll/abroadKinds.ts'
import { certificatePensionRows, certificatePensions, insurerOf } from '../../../core/payroll/pension.ts'
import { certificateLines, wageAccount, type WageAccountRow } from '../../../core/payroll/reports.ts'
import { type EmployeeRecord, employmentKinds, endReasons, fullName, weekHours } from '../../../core/payroll/record.ts'
import { type Slip, slipTax } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, letterPdf, moneyCell, plainTable, renderPdf, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx } from '../../xlsx.ts'
import finanzaemter from '../../../data/finanzaemter.json' with { type: 'json' }
import { accountDetails } from './accountDetails.ts'
import { corrections, insuredTimes, timeText } from './insuredTimes.ts'
import { statementDates, statements } from './authorities.ts'
import { effective, paidIn } from './effective.ts'
import { listNotices } from './notices.ts'
import { nameOf } from './run.ts'
import { employee, employees } from './service.ts'
import { payrollSettings } from './settings.ts'
import { certificates } from './yearEnd.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const numbers = (db: Db, client: Client) => new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))

// ── Lohnjournal ────────────────────────────────────────────────────────────────────────────────────────────────────

const journalColumns: [string, (s: Slip) => number][] = [
  ['Brutto', (s) => s.gross], ['Steuerbrutto', (s) => s.taxable.regular + s.taxable.once], ['Lohnsteuer', (s) => s.tax.regular.wage + s.tax.once.wage - s.tax.settled.wage], ['Soli', (s) => s.tax.regular.soli + s.tax.once.soli - s.tax.settled.soli], ['Kirchenst.', (s) => s.tax.regular.church + s.tax.once.church - s.tax.settled.church],
  ['SV Mitarb.', (s) => s.sv.employee], ['Netto', (s) => s.net], ['Auszahlung', (s) => s.payout], ['SV Arbeitg.', (s) => s.sv.employer], ['Umlagen', (s) => s.sv.levies], ['Pauschst.', (s) => s.sv.flatTax + s.tax.flat.reduce((n, f) => n + f.wage + f.soli + f.church, 0)], ['Kosten', (s) => s.cost],
]
export interface JournalRow {
  id: number
  number: number
  name: string
  month: string
  correction: boolean
  values: number[]
}
/** Everybody who was paid with the runs of some months, corrections as differences. */
export function journal(db: Db, client: Client, from: string, to: string): { columns: string[]; rows: JournalRow[]; total: number[] } {
  const people = numbers(db, client)
  const rows = paidIn(db, client.id, from, to).map((r) => ({
    id: r.id, number: people.get(r.employeeId)!.number, name: nameOf(r.slip.person), month: r.month, correction: r.month !== r.payMonth || r.before !== null,
    values: journalColumns.map(([, pick]) => pick(r.slip) - (r.before ? pick(r.before) : 0)),
  }))
  return { columns: journalColumns.map(([name]) => name), rows, total: journalColumns.map((_, i) => rows.reduce((n, r) => n + r.values[i]!, 0)) }
}
const span = (from: string, to: string) => (from === to ? formatMonth(from) : `${formatMonth(from)} bis ${formatMonth(to)}`)

export function journalPdf(db: Db, client: Client, from: string, to: string): Promise<Uint8Array> {
  const j = journal(db, client, from, to)
  return reportPdf(db, client, {
    title: 'Lohnjournal', subtitle: span(from, to), landscape: true,
    content: {
      table: {
        headerRows: 1, widths: [16, '*', 30, 44, 46, 42, 32, 38, 42, 44, 44, 44, 36, 38, 46],
        body: [
          [th('Nr.'), th('Name'), th('Monat'), ...j.columns.map((c) => th(c, true))],
          ...j.rows.map((r): TableCell[] => [String(r.number), { text: `${r.name}${r.correction ? ' (Korrektur)' : ''}` }, `${r.month.slice(5)}/${r.month.slice(0, 4)}`, ...r.values.map((v) => moneyCell(v))]),
          [{ text: 'Summe', colSpan: 3, bold: true }, '', '', ...j.total.map((v) => moneyCell(v, { bold: true }))],
        ],
      },
      layout: { ...plainTable, paddingLeft: () => 2, paddingRight: () => 2 }, fontSize: 7,
    },
  })
}
export function journalSheet(db: Db, client: Client, from: string, to: string): Uint8Array {
  const j = journal(db, client, from, to)
  return xlsx([{ name: 'Lohnjournal', title: [`Lohnjournal ${client.name}`, span(from, to)], columns: [{ label: 'Personalnummer', type: 'number', width: 15 }, { label: 'Name' }, { label: 'Monat', width: 10 }, ...j.columns.map((label) => ({ label, type: 'money' as const }))], rows: [...j.rows.map((r) => [r.number, r.name, r.month, ...r.values]), ['', 'Summe', '', ...j.total]], bold: [j.rows.length] }])
}

// ── Lohnkonto ──────────────────────────────────────────────────────────────────────────────────────────────────────

const months = monthNames.map((m) => m.slice(0, 3))
/** § 4 Abs. 1 Nr. 3 LStDV: certificate, time, office and day belong into the wage account. */
const exemptNotes = (e: EmployeeRecord, year: number) =>
  (e.abroad?.stays ?? []).filter((s) => exemptIn(s, `${year}-01-01`, `${year}-12-31`)).map((s) =>
    [`Freistellungsbescheinigung ${countryName(s.country)}`, s.certificate.office, s.certificate.issued && `ausgestellt ${formatDate(s.certificate.issued)}`, `gültig ${formatDate(s.certificate.from ?? s.start)} bis ${formatDate(s.certificate.until ?? s.end)}`].filter(Boolean).join('  ·  '))

const rateText = (n: number | null) => (n === null ? '' : `${String(n).replace('.', ',')} %`)
/** Insurer, groups, rates and children, for each time they were the same (§ 8 Abs. 1 BVV). */
function insuranceTable(client: Client, slips: Slip[], corrected: string[]): Content[] {
  const times = insuredTimes(client, slips)
  return [
    ...(times.length ? [{ margin: [0, 8, 0, 0], table: { headerRows: 1, widths: [96, 44, 44, 110, 44, 32, 32, 100, '*'], body: [[th('Sozialversicherung'), th('Personen'), th('Beiträge'), th('Krankenkasse'), th('Zusatz', true), th('U1', true), th('U2', true), th('Pflegeversicherung'), th('Besonderes')], ...times.map((t): TableCell[] => [timeText(t), t.personGroup, t.contributionGroup, t.insurer, ...[t.supplement, t.u1, t.u2].map((n): TableCell => ({ text: rateText(n), alignment: 'right' })), t.children, t.marks])] }, layout: plainTable, fontSize: 7 } as Content] : []),
    ...(corrected.length ? [{ text: corrected.join('  ·  '), style: 'muted', margin: [0, 4, 0, 0] } as Content] : []),
  ]
}

export function accountPdf(db: Db, client: Client, year: number, employeeId: number | null): Promise<Uint8Array> {
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`, employeeId)
  const people = employees(db, client.id, { who: 'active', date: `${year}-12-31` }).filter((e) => slips.has(e.id))
  if (people.length === 0) throw new AppError('Für dieses Jahr gibt es noch keine festgeschriebene Abrechnung.')
  const details = accountDetails(db, client, year, employeeId)
  const format = (value: number | null, kind?: string) => (value === null || (value === 0 && kind !== 'sum') ? '' : kind === 'days' ? String(value) : formatCents(value))
  const line = (r: WageAccountRow): TableCell[] => [{ text: r.label, bold: r.kind === 'sum' }, ...r.months.map((v) => ({ text: format(v, r.kind), alignment: 'right' as const, bold: r.kind === 'sum' })), { text: format(r.total, r.kind), alignment: 'right' as const, bold: true }]
  return reportPdf(db, client, {
    title: 'Lohnkonto', subtitle: `Kalenderjahr ${year}`, landscape: true,
    content: people.map((e, i): Content => ({
      ...(i ? { pageBreak: 'before' as const } : {}),
      stack: [
        { text: `${e.number}  ${fullName(e)}`, style: 'h2' },
        { text: [`geboren ${formatDate(e.birthDate)}`, [e.street, [e.zip, e.city].filter(Boolean).join(' '), e.country === 'DE' ? '' : countryName(e.country)].filter(Boolean).join(', '), e.nationality && e.nationality !== 'DE' && `Staatsangehörigkeit ${countryName(e.nationality)}`, employmentKinds[e.kind], `Eintritt ${formatDate(e.start)}`, e.end && `Austritt ${formatDate(e.end)}`, e.taxIdNumber && `Steuer-ID ${e.taxIdNumber}`, e.taxClass && `Steuerklasse ${e.taxClass}`, e.svNumber && `SV-Nummer ${e.svNumber}`, e.partialRetirement && `Altersteilzeit ${formatDate(e.partialRetirement.start)} bis ${formatDate(e.partialRetirement.end)}`].filter(Boolean).join('  ·  '), style: 'muted', margin: [0, 0, 0, 6] },
        ...exemptNotes(e, year).map((text): Content => ({ text, style: 'muted', margin: [0, 0, 0, 6] })),
        ...certificatePensions([...slips.get(e.id)!.values()]).map((p): Content => ({ text: [`Versorgungsbezug, maßgebendes Jahr ${p.year}`, ...(p.base === null ? ['nur Einmalzahlung'] : [`Bemessungsgrundlage ${formatEuro(p.base)}`, `gezahlt ${p.months ? `in den Monaten ${p.months}` : 'im ganzen Jahr'}`])].join('  ·  '), style: 'muted', margin: [0, 0, 0, 6] })),
        {
          table: { headerRows: 1, widths: ['*', ...months.map(() => 40), 46], body: [[th(''), ...months.map((m) => th(m, true)), th('Jahr', true)], ...[...wageAccount(slips.get(e.id)!, year), ...details.get(e.id)!.accident].map(line)] },
          layout: { ...plainTable, paddingLeft: () => 2, paddingRight: () => 2 }, fontSize: 6.3,
        },
        ...insuranceTable(client, [...slips.get(e.id)!.values()], corrections(db, client.id, e.id, year)),
        ...(details.get(e.id)!.away.length ? [{ margin: [0, 8, 0, 0], table: { headerRows: 1, widths: [200, 60, 60, 110], body: [[th('Fehlzeit'), th('von'), th('bis'), th('ohne Entgelt')], ...details.get(e.id)!.away.map((a): TableCell[] => [a.label, formatDate(a.from), formatDate(a.to), a.unpaid])] }, layout: plainTable, fontSize: 7 } as Content] : []),
      ],
    })),
  })
}
export function accountSheet(db: Db, client: Client, year: number): Uint8Array {
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const people = employees(db, client.id, { who: 'active', date: `${year}-12-31` }).filter((e) => slips.has(e.id))
  if (people.length === 0) throw new AppError('Für dieses Jahr gibt es noch keine festgeschriebene Abrechnung.')
  const details = accountDetails(db, client, year)
  return xlsx([...people.map((e): Sheet => {
    const rows = [...wageAccount(slips.get(e.id)!, year), ...details.get(e.id)!.accident]
    return { name: `${e.number} ${e.lastName}`, title: [`Lohnkonto ${year}: ${fullName(e)}`, client.name], columns: [{ label: 'Wert', width: 44 }, ...months.map((label) => ({ label, type: 'money' as const, width: 11 })), { label: 'Jahr', type: 'money' }], rows: rows.map((r) => [r.label, ...r.months.map((v) => (r.kind === 'days' && v !== null ? v * 100 : v)), r.kind === 'days' ? r.total * 100 : r.total]), bold: rows.flatMap((r, i) => (r.kind === 'sum' ? [i] : [])) }
  }), {
    name: 'Sozialversicherung', title: [`Sozialversicherung ${year}`, client.name], columns: [{ label: 'Personalnummer', type: 'number', width: 15 }, { label: 'Name', width: 28 }, { label: 'Von', width: 12 }, { label: 'Bis', width: 12 }, { label: 'Personengruppe', width: 15 }, { label: 'Beitragsgruppe', width: 15 }, { label: 'Krankenkasse', width: 28 }, { label: 'Zusatzbeitrag', width: 14 }, { label: 'U1', width: 9 }, { label: 'U2', width: 9 }, { label: 'Pflegeversicherung', width: 26 }, { label: 'Besonderes', width: 44 }],
    rows: people.flatMap((e) => insuredTimes(client, [...slips.get(e.id)!.values()]).map((t) => [e.number, fullName(e), formatDate(t.from), formatDate(t.to), t.personGroup, t.contributionGroup, t.insurer, rateText(t.supplement), rateText(t.u1), rateText(t.u2), t.children, t.marks])),
  }, {
    name: 'Fehlzeiten', title: [`Fehlzeiten ${year}`, client.name], columns: [{ label: 'Personalnummer', type: 'number', width: 15 }, { label: 'Name', width: 28 }, { label: 'Fehlzeit', width: 34 }, { label: 'Von', width: 12 }, { label: 'Bis', width: 12 }, { label: 'Ohne Entgelt', width: 18 }],
    rows: people.flatMap((e) => details.get(e.id)!.away.map((a) => [e.number, fullName(e), a.label, formatDate(a.from), formatDate(a.to), a.unpaid])),
  }])
}

// ── Beitragsnachweis, Meldungen ────────────────────────────────────────────────────────────────────────────────────

const entryNote = 'Zum Eingeben im SV-Meldeportal (sv-meldeportal.de). Dieses Blatt ist keine Übermittlung.'
export function statementsPdf(db: Db, client: Client, month: string): Promise<Uint8Array> {
  const list = statements(db, client, month)
  const dates = statementDates(month)
  const { companyNumber, payerNumber } = payrollSettings(client)
  if (!list.length) throw new AppError('In diesem Monat gibt es keine Beiträge.')
  return reportPdf(db, client, {
    title: 'Beitragsnachweis', subtitle: `${formatMonth(month)}, liegt am ${formatDate(dates.arrives)} vor, fällig ${formatDate(dates.pay)}`,
    content: [
      { text: entryNote, style: 'muted', margin: [0, 0, 0, 6] },
      ...list.map((s): Content => ({
        unbreakable: true,
        stack: [
          { text: s.name, style: 'h2' },
          { text: [`Betriebsnummer der Kasse ${insurerOf(s.insurer)}`, s.payer ? `Zahlstellennummer ${payerNumber || 'fehlt'}, liegt am ${formatDate(s.dates.arrives)} vor, fällig ${formatDate(s.dates.pay)}` : `Betriebsnummer des Arbeitgebers ${companyNumber || 'fehlt'}`, s.estimated ? 'Schätzung' : 'Endgültige Werte', s.submittedAt && `abgegeben am ${formatDate(s.submittedAt)}`].filter(Boolean).join('  ·  '), style: 'muted', margin: [0, 0, 0, 4] },
          { table: { headerRows: 1, widths: [50, '*', 90], body: [[th('Gruppe'), th('Beitrag'), th('Betrag', true)], ...s.groups.map((g): TableCell[] => [g.code, g.label, moneyCell(g.amount)]), [{ text: 'Gesamt', colSpan: 2, bold: true }, '', moneyCell(s.total, { bold: true })]] }, layout: plainTable },
          ...(s.carried ? [{ text: `Darin ${formatEuro(s.carried)} aus dem Vormonat: Unterschied zwischen geschätzten und endgültigen Beiträgen.`, style: 'muted', margin: [0, 3, 0, 0] } as Content] : []),
        ],
      })),
    ],
  })
}

export const noticesPdf = (db: Db, client: Client, ids: number[]): Promise<Uint8Array> =>
  noticeSheets(db, client, 'Meldungen zur Sozialversicherung', listNotices(db, client).filter((n) => ids.includes(n.id)).map((n) => ({ ...n, until: `Abgeben bis ${formatDate(n.due)}` })))
export function noticeSheets(db: Db, client: Client, title: string, list: { name: string; title: string; submittedAt: string | null; ticket: string | null; until: string; fields: [string, string][]; gaps: string[] }[]): Promise<Uint8Array> {
  if (!list.length) throw new AppError('Bitte Meldungen auswählen.')
  return reportPdf(db, client, {
    title, subtitle: `Stand ${formatDate(today())}`,
    content: [
      { text: entryNote, style: 'muted', margin: [0, 0, 0, 6] },
      ...list.map((n): Content => ({
        unbreakable: true,
        stack: [
          { text: `${n.name}: ${n.title}`, style: 'h2' },
          { text: n.submittedAt ? `Abgegeben am ${formatDate(n.submittedAt)}${n.ticket ? `, Ticket ${n.ticket}` : ''}` : n.until, style: 'muted', margin: [0, 0, 0, 4] },
          { table: { widths: [190, '*'], body: n.fields.map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v]) }, layout: plainTable },
          ...(n.gaps.length ? [{ text: `Es fehlt noch: ${n.gaps.join(', ')}`, color: '#a23b2a', margin: [0, 3, 0, 0] } as Content] : []),
        ],
      })),
    ],
  })
}

// ── Lohnsteuerbescheinigung ────────────────────────────────────────────────────────────────────────────────────────

const offices = new Map(finanzaemter.offices.map((f) => [f.nr, f.name]))
export function certificatePdf(db: Db, client: Client, year: number, employeeId: number | null): Promise<Uint8Array> {
  const list = certificates(db, client, year, employeeId)
  if (!list.length) throw new AppError('Für dieses Jahr gibt es nichts zu bescheinigen.')
  return renderPdf({
    info: { title: `Lohnsteuerbescheinigung ${year}` },
    content: list.map((c, i): Content => {
      const e = employee(db, client.id, c.employeeId, c.to)
      const left: [string, string][] = [
        ['Identifikationsnummer', e.taxIdNumber ?? ''], ['Personalnummer', String(c.number)], ['Geburtsdatum', formatDate(e.birthDate)], ['Steuerklasse/Faktor', `${e.taxClass ?? ''}${e.factor ? ` / ${String(e.factor).replace('.', ',')}` : ''}`],
        ['Zahl der Kinderfreibeträge', String(e.childAllowance).replace('.', ',')], ['Steuerfreier Jahresbetrag', e.allowance ? formatCents(e.allowance * 12) : ''], ['Jahreshinzurechnungsbetrag', e.addition ? formatCents(e.addition * 12) : ''],
        ['Kirchensteuermerkmale', [e.church, e.spouseChurch].filter(Boolean).join(' ')], ['Beiträge zur privaten Kranken- und Pflege-Pflichtversicherung (Monat)', e.privateHealth ? formatCents(e.privateHealth + e.privateCare) : ''],
      ]
      return {
        ...(i ? { pageBreak: 'before' as const } : {}),
        stack: [
          { text: `Lohnsteuerbescheinigung für ${year}`, style: 'title' },
          { text: c.complete ? 'Werte aus dem Lohnkonto. Gilt erst als Bescheinigung, wenn die Daten an die Finanzverwaltung übermittelt sind.' : 'Vorläufig: Das Jahr ist noch nicht vollständig abgerechnet.', style: 'muted', margin: [0, 2, 0, 14] },
          {
            columnGap: 18,
            columns: [
              {
                width: 175,
                stack: [
                  { text: fullName(e), fontSize: 10 }, { text: e.street ?? '' }, { text: [e.zip, e.city].filter(Boolean).join(' '), margin: [0, 0, 0, 14] },
                  ...left.filter(([, v]) => v).map(([k, v]): Content => ({ stack: [{ text: k, style: 'muted', fontSize: 7 }, { text: v }], margin: [0, 0, 0, 5] })),
                  { text: 'Anschrift und Steuernummer des Arbeitgebers', style: 'muted', fontSize: 7, margin: [0, 10, 0, 0] },
                  { text: client.name }, { text: client.street ?? '' }, { text: [client.zip, client.city].filter(Boolean).join(' ') }, { text: client.taxNumber ?? '' },
                  { text: 'Finanzamt, an das die Lohnsteuer abgeführt wurde', style: 'muted', fontSize: 7, margin: [0, 10, 0, 0] }, { text: [client.taxOffice && offices.get(client.taxOffice), client.taxOffice].filter(Boolean).join(', ') },
                ],
              },
              {
                width: '*',
                table: {
                  widths: [28, '*', 62],
                  body: [
                    ['1.', 'Bescheinigungszeitraum', { text: `${formatDate(c.from).slice(0, 6)} - ${formatDate(c.to).slice(0, 6)}`, alignment: 'right' }],
                    ['2.', 'Zeiträume ohne Anspruch auf Arbeitslohn (Anzahl „U“)', { text: String(c.gaps || ''), alignment: 'right' }],
                    ['', 'Großbuchstaben (S, M, F, FR)', { text: c.letters.join(' '), alignment: 'right' }],
                    ...certificateLines.map(([nr, text]): TableCell[] => [/^\d/.test(nr) ? `${nr}.` : '', { text, color: c.lines[nr] ? ink.text : ink.muted }, moneyCell(c.lines[nr] || null)]),
                    ...certificatePensionRows(c.pensions).map((r): TableCell[] => [`${r.nr}.`, r.text, typeof r.value === 'number' ? moneyCell(r.value) : { text: r.value, alignment: 'right' }]),
                  ],
                },
                // The lines for pensions still have to fit on one page.
                layout: plainTable, fontSize: c.pensions.length ? 7.2 : 8,
              },
            ],
          },
        ],
      }
    }),
  })
}

// ── Certificates for employees ─────────────────────────────────────────────────────────────────────────────────────

/** Income statement for a landlord, a bank or a public office: the last months at a glance. */
export function incomePdf(db: Db, client: Client, employeeId: number, purpose: string): Promise<Uint8Array> {
  const e = employee(db, client.id, employeeId)
  const all = [...(effective(db, client.id, '0000-01', '9999-12', employeeId).get(employeeId)?.values() ?? [])].sort((a, b) => a.month.localeCompare(b.month))
  const last = all.slice(-12)
  if (!last.length) throw new AppError('Für diesen Mitarbeiter gibt es noch keine festgeschriebene Abrechnung.')
  const row = (label: string, list: Slip[], bold = false): TableCell[] => {
    const sum = (pick: (s: Slip) => number) => moneyCell(list.reduce((n, s) => n + pick(s), 0), { bold })
    return [{ text: label, bold }, sum((s) => s.gross), sum((s) => s.sv.once.total), sum(slipTax), sum((s) => s.sv.employee), sum((s) => s.net)]
  }
  return letterPdf(db, {
    from: { name: client.name, street: client.street, zip: client.zip, city: client.city, email: client.email, phone: client.phone },
    to: { name: fullName(e), street: e.street, zip: e.zip, city: e.city, country: e.country },
    subject: `Verdienstbescheinigung${purpose ? ` ${purpose}` : ''}`, facts: [['Personalnummer', String(e.number)]],
    content: [
      { text: `${fullName(e)}, geboren am ${formatDate(e.birthDate)}, ist seit dem ${formatDate(e.start)} bei uns ${e.jobTitle ? `als ${e.jobTitle} ` : ''}beschäftigt, ${weekHours(e).toLocaleString('de-DE')} Stunden in der Woche.${e.end ? ` Das Arbeitsverhältnis endet am ${formatDate(e.end)}.` : ' Das Arbeitsverhältnis ist ungekündigt.'}${e.limitedUntil ? ` Es ist befristet bis ${formatDate(e.limitedUntil)}.` : ''}`, margin: [0, 0, 0, 10] },
      { table: { headerRows: 1, widths: ['*', 66, 66, 66, 66, 66], body: [[th('Monat'), th('Brutto', true), th('davon einmalig', true), th('Steuern', true), th('Sozialvers.', true), th('Netto', true)], ...last.map((s) => row(formatMonth(s.month), [s])), row('Summe', last, true)] }, layout: plainTable },
      { text: `${client.city ?? ''}, ${formatDate(today())}`, margin: [0, 24, 0, 30] }, { text: 'Unterschrift und Stempel des Arbeitgebers', style: 'muted' },
    ],
  })
}

/** Data for the Arbeitsbescheinigung (§ 312 SGB III), which goes to the Bundesagentur through the portal. */
export function employerPdf(db: Db, client: Client, employeeId: number): Promise<Uint8Array> {
  const e = employee(db, client.id, employeeId, '9999-12-31')
  const all = [...(effective(db, client.id, '0000-01', '9999-12', employeeId).get(employeeId)?.values() ?? [])].sort((a, b) => a.month.localeCompare(b.month))
  if (!all.length) throw new AppError('Für diesen Mitarbeiter gibt es noch keine festgeschriebene Abrechnung.')
  const facts: [string, string][] = [
    ['Betriebsnummer', payrollSettings(client).companyNumber], ['Versicherungsnummer', e.svNumber ?? ''], ['Name', fullName(e)], ['Geburtsdatum', formatDate(e.birthDate)], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
    ['Beschäftigt', `${formatDate(e.start)} bis ${e.end ? formatDate(e.end) : 'laufend'}`], ['Tätigkeit', e.jobTitle ?? ''], ['Tätigkeitsschlüssel', e.activityKey ?? ''], ['Personengruppe, Beitragsgruppe', `${e.personGroup}, ${e.contributionGroup}`], ['Wochenstunden', weekHours(e).toLocaleString('de-DE')],
    ['Kündigungsfrist', e.notice ?? ''], ['Befristet bis', formatDate(e.limitedUntil)], ['Grund des Endes', e.endReason ? endReasons[e.endReason] : ''],
  ]
  return reportPdf(db, client, {
    title: 'Angaben zur Arbeitsbescheinigung', subtitle: `${fullName(e)}, § 312 SGB III`,
    content: [
      { text: 'Die Arbeitsbescheinigung geht elektronisch an die Bundesagentur für Arbeit (BEA), von Hand im SV-Meldeportal. Dieses Blatt enthält die Angaben aus der Abrechnung. Vollständig, mit Gründen und Fristen, erstellen Sie sie unter Meldungen, Bescheinigungen.', style: 'muted', margin: [0, 0, 0, 8] },
      { table: { widths: [170, '*'], body: facts.filter(([, v]) => v).map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v]) }, layout: plainTable },
      { text: 'Entgelt der letzten zwölf Monate', style: 'h2' },
      { table: { headerRows: 1, widths: ['*', 60, 90, 90], body: [[th('Monat'), th('SV-Tage', true), th('Laufend, beitragspflichtig', true), th('Einmalig', true)], ...all.slice(-12).map((s): TableCell[] => [formatMonth(s.month), { text: String(s.days.sv), alignment: 'right' }, moneyCell(s.sv.regular), moneyCell(s.sv.once.total)])] }, layout: plainTable },
    ],
  })
}
