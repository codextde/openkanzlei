import { strToU8, zipSync } from 'fflate'
import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type LegalForm } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { xlsx } from '../../xlsx.ts'
import { type DisabilityYear, disabilityYear } from './disabilityNotice.ts'
import type { Group } from '../../../core/payroll/disabilityNotice.ts'
import { employee } from './service.ts'
import { payrollSettings } from './settings.ts'

/** Files a, b, c, d and g of the Schnittstellenbeschreibung IW-Elan 2026 (01.09.2026, iw-elan.de): UTF-8, semicolons, CR LF, no quotes. */
export interface IwElanPerson {
  no: number
  sex: 'm' | 'w' | 'd' | 'x'
  number: string
  lastName: string
  firstName: string
  city: string
  birthDate: string
  /** 000, or 999 for people who speak for the employer. */
  activity: string
  time: number
  start: string
  end: string | null
  group: Group
  office: string
  place: string
  reference: string
  from: string
  until: string | null
  trainingStart: string | null
  trainingEnd: string | null
}
export interface IwElanInput {
  employer: { number: string; id: string; art: string; names: [string, string, string]; form: string; street: string; zip: string; city: string }
  contact: { reference: string; name: string; phone: string; mail: string } | null
  iban: string | null
  months: { month: string; all: number; training: number; except: number }[]
  people: IwElanPerson[]
}

/** The format knows no quotes: what would move the columns goes out. */
const clean = (value: string | number, max = 50) => String(value).replace(/"/g, '').replace(/\s+/g, ' ').replace(/;\s*/g, ', ').trim().slice(0, max).trim()
const ddmmyyyy = (d: string | null) => (d ? d.slice(8, 10) + d.slice(5, 7) + d.slice(0, 4) : '')
const lines = (header: string, rows: string[]) => [header, ...rows, ''].join('\r\n')

export function iwElanFiles(i: IwElanInput): Record<string, string> {
  const e = i.employer
  const nr = e.number
  const names = e.names.map((n) => clean(n, 30))
  const [id, street, city] = [clean(e.id, 20), clean(e.street, 30), clean(e.city, 30)]
  const files: Record<string, string> = {
    [`${nr}a.txt`]: lines('Betriebsnummer;Hauptbetriebsnummer;InterneID;Art;Name1;Name2;Name3;Rechtsform;Strasse;PLZ;Ort;AnzNebenbetriebe;', [[nr, nr, id, e.art, ...names, e.form, street, e.zip, city, '', ''].join(';')]),
    [`${nr}c.txt`]: lines('Betriebsnummer;Jahr;Monat;Spalte1;Spalte2;Spalte3', i.months.map((m) => [nr, ...m.month.split('-'), m.all, m.training, m.except].join(';'))),
  }
  if (i.contact) {
    const c = i.contact
    files[`${nr}b.txt`] = lines(
      'Betriebsnummer;Bank;BLZ;Konto;Integrationsamt;Aktenzeichen;ErstellFunktion;ErstellVorNachname;ErstellTel;ErstellFax;ErstellMail;VerantwortlichFunktion;VerantwortlichVorNachname;VerantwortlichTel;SBVertrAnrede;SBVertrName;SBVertrTel;BetriebsratAnrede;BetriebsratName;BetriebsratTel;AGBeauftrAnrede;AGBeauftrName;AGBeauftrTel;Arbeitsamt;GKZ;Guthaben-VK;Guthaben-NK;Guthabengrund;',
      [[nr, '', '', '', '', clean(c.reference, 30), 'A', clean(c.name, 30), c.phone.replace(/^\+49\s*/, '0').replace(/[^\d/-]/g, '').slice(0, 25), '', clean(c.mail, 50), ...Array.from({ length: 18 }, () => '')].join(';')],
    )
  }
  if (i.people.length) {
    files[`${nr}d.txt`] = lines(
      'PersonLfN;Betriebsnummer;Geschlecht;Personalnummer;Nachname;Vorname;Wohnort;GebDat;TaetSchl;TaetBez;Arbeitszeit;EintrDat;AustrDat;Personengruppe;Dienststelle;Sitz;Aktenzeichen;Gueltigab;Gueltigbis;WegfallDat;Ausbildungsbeginn;AusbildungsWfbMEnde;Name1;Name2;Name3;InterneID;Strasse;PLZ;Ort',
      i.people.map((p) =>
        [p.no, nr, { w: 1, m: 2, d: 3, x: 4 }[p.sex], clean(p.number, 20), clean(p.lastName), clean(p.firstName), clean(p.city, 30), ddmmyyyy(p.birthDate), p.activity, '', p.time, ddmmyyyy(p.start), ddmmyyyy(p.end), p.group, p.office, clean(p.place), clean(p.reference),
          ddmmyyyy(p.from), p.until ? ddmmyyyy(p.until) : '31129999', '', ddmmyyyy(p.trainingStart), ddmmyyyy(p.trainingEnd), ...names, id, street, e.zip, city].join(';')),
    )
  }
  if (i.iban) files[`${nr}g.txt`] = lines('Betriebsnummer;IBAN;BIC', [`${nr};${i.iban.replace(/\s/g, '')};`])
  return files
}

/** Three lines of 30 characters, broken between words. */
export function nameLines(name: string): [string, string, string] {
  const result = ['']
  for (const word of clean(name, 200).split(' ')) {
    const longer = `${result.at(-1)} ${word}`.trim()
    if (longer.length <= 30) result[result.length - 1] = longer
    else result.push(word)
  }
  return [result[0]!, result[1] ?? '', result.slice(2).join(' ')]
}
const forms: Record<LegalForm, string> = { einzelunternehmen: '21', freiberufler: '21', privat: '21', gbr: '04', ohg: '08', kg: '06', gmbh_co_kg: '03', partg: '12', gmbh: '02', ug: '27', ag: '01', eg: '05', verein: '09', stiftung: '36', kommune: '', bga: '' }

export function iwElanZip(db: Db, client: Client, year: number): Uint8Array {
  const y = disabilityYear(db, client, year)
  if (y.gaps.length) throw new AppError(`Es fehlt noch: ${y.gaps.join('; ')}.`)
  const s = payrollSettings(client)
  const people = y.people.flatMap((p) => p.records.map((r) => ({ p, r }))).map(({ p, r }, i): IwElanPerson => {
    const e = employee(db, client.id, p.id, `${year}-12-31`)
    const [training, ending] = [/^(SBA|GLA|MSBA|MGLA)\d$/.test(r.group), /^(SB|GL)(AF|WF)2$/.test(r.group)]
    return {
      no: i + 1, sex: e.sex, number: String(e.number), lastName: e.lastName, firstName: e.firstName, city: e.city ?? '', birthDate: e.birthDate!, activity: '000', time: r.time, start: r.start, end: r.end, group: r.group,
      office: p.proof.office!, place: p.proof.place ?? '', reference: p.proof.reference!, from: p.proof.from!, until: p.disability?.until ?? null,
      trainingStart: training ? (p.proof.trainingStart ?? e.start) : null, trainingEnd: training || ending ? p.proof.trainingEnd : null,
    }
  })
  const files = iwElanFiles({
    employer: { number: s.companyNumber, id: '', art: client.legalForm === 'kommune' ? '4' : '0', names: nameLines(client.name), form: forms[client.legalForm as LegalForm] ?? '36', street: client.street ?? '', zip: client.zip!, city: client.city ?? '' },
    contact: s.contact || y.reference ? { reference: y.reference ?? '', name: s.contact, phone: s.phone || client.phone || '', mail: client.email ?? '' } : null,
    iban: /^DE\d{20}$/.test((client.iban ?? '').replace(/\s/g, '')) ? client.iban : null,
    months: y.months.map((m) => ({ month: m.month, all: m.all!, training: m.training!, except: m.except! })), people,
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))
}

const number = (n: number | null) => (n === null ? '' : n.toLocaleString('de-DE'))
const listColumns = ['Nr.', 'Name', 'Geburtsdatum', 'Gruppe', 'Arbeitszeit', 'Eintritt', 'Austritt', 'Nachweis', 'Gültig', 'Ausbildung']
export const times = { 1: '18 Stunden und mehr', 2: 'unter 18, zugelassen', 3: 'unter 18, Altersteilzeit oder Teilzeitausbildung', 4: 'unter 18', 5: 'unter 18, Zulassung beantragt' } as const
const listRows = (db: Db, client: Client, y: DisabilityYear) =>
  y.people.flatMap((p) => p.records.map((r) => ({ p, r }))).map(({ p, r }) => {
    const e = employee(db, client.id, p.id, `${y.year}-12-31`)
    return [String(p.number), p.name, formatDate(e.birthDate), r.group, times[r.time], formatDate(r.start), formatDate(r.end), [p.proof.office, p.proof.place, p.proof.reference].filter(Boolean).join(', '), `${formatDate(p.proof.from)} bis ${p.disability?.until ? formatDate(p.disability.until) : 'unbefristet'}`, p.proof.trainingEnd ? `bis ${formatDate(p.proof.trainingEnd)}` : '']
  })

/** Steps 2 to 7 of the form, in its words and order. */
export function steps(y: DisabilityYear): [string, string][] {
  const l = y.levy
  if (!l) return []
  const n = y.months.filter((m) => m.jobs !== null).length
  const jobs = y.months.reduce((t, m) => t + (m.jobs ?? 0), 0)
  return [
    ['Jahressumme Spalte 4', number(jobs)], ['Monate mit Betrieb', String(n)], ['Arbeitsplätze im Jahresdurchschnitt', number(l.average)],
    ...(l.group === 0
      ? ([['Beschäftigungspflicht', 'keine, weniger als 20 Arbeitsplätze']] as [string, string][])
      : ([
          ['Pflichtarbeitsplätze im Jahr (Soll)', l.group === 3 ? `${number(jobs)} × 5 % = ${number(l.required)}` : `${n} × ${l.group} = ${number(l.required)}`], ['Besetzt im Jahr (Jahressumme Spalte 5)', number(l.filled)], ['Unbesetzt', number(l.missing)],
          l.group === 3 ? ['Beschäftigungsquote', `${number(l.rate)} %`] : ['Beschäftigt im Jahresdurchschnitt', number(l.averageFilled)], ['Abgabe je Platz und Monat', formatEuro(l.amount)], ['Ausgleichsabgabe', formatEuro(l.total)],
        ] as [string, string][])),
  ]
}

const columns = ['Monat', '1 Arbeitsplätze', '2 Ausbildung', '3 Ausnahmen', '4 zu berücksichtigen', '5 besetzt']
export function disabilityPdf(db: Db, client: Client, year: number): Promise<Uint8Array> {
  const y = disabilityYear(db, client, year)
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const right = (v: number | null, bold = false): TableCell => ({ text: number(v), alignment: 'right', bold })
  const sum = (pick: (m: DisabilityYear['months'][number]) => number | null) => y.months.reduce((n, m) => n + (pick(m) ?? 0), 0)
  const rows = listRows(db, client, y)
  return reportPdf(db, client, {
    title: `Anzeige schwerbehinderte Menschen ${year}`, subtitle: `§ 163 SGB IX, abzugeben bis ${formatDate(y.due)} über IW-Elan`, landscape: true,
    content: [
      ...(y.gaps.length ? [{ text: `Es fehlt noch: ${y.gaps.join('; ')}.`, color: '#a23b2a', margin: [0, 0, 0, 8] } as Content] : []),
      {
        columns: [
          { width: 456, table: { headerRows: 1, widths: ['*', 72, 60, 60, 92, 50], body: [columns.map((c, i) => th(c, i > 0)), ...y.months.map((m): TableCell[] => [`${formatMonth(m.month)}${m.typed ? ' *' : ''}`, right(m.all), right(m.training), right(m.except), right(m.jobs), right(m.filled)]), [{ text: 'Summe', bold: true }, right(sum((m) => m.all), true), right(sum((m) => m.training), true), right(sum((m) => m.except), true), right(sum((m) => m.jobs), true), right(sum((m) => m.filled), true)]] }, layout: plainTable },
          { width: '*', margin: [24, 0, 0, 0], table: { widths: ['*', 'auto'], body: steps(y).map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, { text: v, alignment: 'right' }]).concat(y.levy ? [] : [['', '']]) }, layout: plainTable },
        ],
      },
      ...(y.months.some((m) => m.typed) ? [{ text: '* von Hand eingetragen', style: 'muted', margin: [0, 4, 0, 0] } as Content] : []),
      { text: 'Verzeichnis der schwerbehinderten und gleichgestellten Menschen (§ 163 Abs. 1 SGB IX)', style: 'h2' },
      rows.length ? { fontSize: 8, table: { headerRows: 1, widths: [20, '*', 54, 40, 82, 50, 50, 120, 104, 62], body: [listColumns.map((c) => th(c)), ...rows] }, layout: plainTable } : { text: 'Im Verzeichnis steht niemand.' },
      { text: 'Gezählt nach den Erläuterungen der Bundesagentur für Arbeit zum Anzeigeverfahren 2026. Werkstattrechnungen (§ 223 SGB IX), ein Guthaben aus dem Vorjahr, Nebenbetriebe und Menschen aus Werkstätten oder Reha-Einrichtungen, die nicht im Lohn stehen, tragen Sie in IW-Elan ein.', style: 'muted', margin: [0, 10, 0, 0] },
    ],
  })
}

export function disabilitySheet(db: Db, client: Client, year: number): Uint8Array {
  const y = disabilityYear(db, client, year)
  const title = [`Anzeige schwerbehinderte Menschen ${year}`, client.name]
  return xlsx([
    { name: 'Arbeitsplätze', title, columns: columns.map((label, i) => ({ label, type: i ? 'number' : 'text', width: 20 })), rows: y.months.map((m) => [formatMonth(m.month), m.all, m.training, m.except, m.jobs, m.filled]) },
    { name: 'Berechnung', title, columns: [{ label: 'Schritt', width: 46 }, { label: 'Wert', width: 26 }], rows: steps(y).map(([k, v]) => [k, v.replace(' €', ' EUR')]) },
    { name: 'Verzeichnis', title, columns: listColumns.map((label) => ({ label, width: 20 })), rows: listRows(db, client, y) },
  ])
}
