import type { Content, TableCell } from 'pdfmake/interfaces'
import { endOfMonth, formatDate, makeDate, year as yearOf } from '../../../core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '../../../core/money.ts'
import states from '../../../core/tax/deductions/states.json'
import { beneficialOwners, fictionReasons } from '../../../core/tax/reliefs/beneficialOwners.ts'
import { activities, type CbcrCountry, reportingRoles } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6Party, dutyRoles, hallmarks, reasons, userGrounds } from '../../../core/tax/reliefs/dac6.ts'
import { foreignEvents, foreignKinds, foreignState } from '../../../core/tax/reliefs/foreignHoldings.ts'
import { matrixDue, methods, subjects } from '../../../core/tax/reliefs/matrix.ts'
import { type HeadParty, headReasons, minorActivity, safeHarbour } from '../../../core/tax/reliefs/minimumTax.ts'
import { platformActivities, type PlatformDeal, propertyKinds, reportable, sellerHead, sellerName } from '../../../core/tax/reliefs/platform.ts'
import type { Db } from '../../db.ts'
import { blockName, blockSteps, type GlobeStep, groupSteps } from '../../../core/tax/reliefs/globeText.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { placeOf } from '../practice/plan.ts'
import { csv } from '../system/csv.ts'
import { fiscalYearOf, loadReport, minimumTaxOf, type Report } from './dutyReports.ts'
import { formPdf, type FormSection, section } from './form.ts'

const names: Record<string, string> = { DE: 'Deutschland', ...states }
const stateName = (code: string) => names[code] ?? code
const head = (text: string, right = false): TableCell => ({ text, bold: true, fillColor: ink.soft, alignment: right ? 'right' : 'left' })
const year = (r: Report) => `Wirtschaftsjahr ${r.year}`
const harbourTests = { small: 'De-minimis-Test', rate: 'Effektivsteuersatz-Test', routine: 'Routinegewinn-Test' } as const

const matrixHead = ['Lfd. Nr.', 'Gegenstand und Art', 'Leistungserbringer', 'Leistungsempfänger', 'Volumen (Euro)', 'Entgelt (Euro)', 'Vertragliche Grundlage', 'Verrechnungspreismethode', 'Steuerhoheitsgebiet des Partners', 'Abweichung von der Regelbesteuerung']
const matrixRows = (c: Client, r: Report<'matrix'>) => r.data.rows.map((x, n) => {
  const other = x.partner
  return [n + 1, [subjects[x.subject], x.detail].filter(Boolean).join(': '), x.side === 'renders' ? c.name : other, x.side === 'renders' ? other : c.name, x.volume ?? x.price, x.price, x.contract, x.method ? methods[x.method] : '', stateName(x.state), x.special ? `Ja${x.specialNote ? `, ${x.specialNote}` : ''}` : 'Nein'] as const
})
export const matrixCsv = (db: Db, c: Client, y: number): string => csv(matrixHead, matrixRows(c, loadReport(db, c, 'matrix', y)).map((r) => r.map((v, i) => (i === 4 || i === 5 ? formatCents(v as number) : v))))

const partyText = (p: Dac6Party) => [[p.first, p.name].filter(Boolean).join(' '), p.tin && `Nummer ${p.tin}`, p.street, [p.zip, p.city].filter(Boolean).join(' '), stateName(p.country)].filter(Boolean).join(', ')
const headText = (title: string, p: HeadParty) => section(title, ['Name', p.name], ['Straße', p.street], ['Ort', [p.zip, p.city].filter(Boolean).join(' ')], ['Staat', p.country && stateName(p.country)], ['Steuernummer', p.taxNumber], ['Wirtschafts-ID oder ausländische Nummer', p.otherNumber])

const pdfs = {
  matrix: (db: Db, c: Client, r: Report<'matrix'>) => reportPdf(db, c, {
    title: 'Transaktionsmatrix', subtitle: `§ 90 Abs. 3 Satz 2 Nr. 1 AO, ${year(r)}`, landscape: true,
    content: [
      { text: `Aufbau nach dem Merkblatt des BMF vom 02.04.2025. Vorzulegen innerhalb von 30 Tagen nach Bekanntgabe der Prüfungsanordnung${r.data.ordered ? `, hier bis zum ${formatDate(matrixDue(r.data.ordered, placeOf(db, c.id)))}` : ''}.`, style: 'muted', margin: [0, 0, 0, 8] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: [22, '*', 76, 76, 56, 56, 76, 96, 78, 66], body: [matrixHead.map((h, i) => head(h, i === 4 || i === 5)), ...matrixRows(c, r).map((row) => row.map((v, i): TableCell => (i === 4 || i === 5 ? moneyCell(v as number) : String(v))))] } },
    ],
  }),
  cbcr: (db: Db, c: Client, r: Report<'cbcr'>) => {
    const d = r.data
    const money = (pick: (x: CbcrCountry) => number) => d.countries.map((x): TableCell => ({ text: formatWhole(pick(x)), alignment: 'right', noWrap: true }))
    const columns: [string, TableCell[]][] = [
      ['Erträge fremde Dritte', money((x) => x.unrelated)], ['Erträge Nahestehende', money((x) => x.related)], ['Erträge gesamt', money((x) => x.unrelated + x.related)], ['Ergebnis vor Ertragsteuern', money((x) => x.profit)], ['Gezahlte Ertragsteuern', money((x) => x.taxPaid)],
      ['Ertragsteuern des Jahres', money((x) => x.taxAccrued)], ['Eigenkapital', money((x) => x.capital)], ['Einbehaltener Gewinn', money((x) => x.earnings)], ['Beschäftigte', d.countries.map((x) => ({ text: x.employees.toLocaleString('de-DE'), alignment: 'right' }))], ['Materielle Werte', money((x) => x.assets)],
    ]
    const content: Content = [
      { text: `${d.group}. Berichtende Gesellschaft: ${d.entity.name}, ${reportingRoles[d.role]}. ${formatDate(d.start)} bis ${formatDate(d.end)}, Beträge in Euro.`, margin: [0, 0, 0, 8] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...columns.map(() => 'auto' as const)], body: [[head('Steuerhoheitsgebiet'), ...columns.map(([t]) => head(t, true))], ...d.countries.map((x, n) => [stateName(x.country), ...columns.map(([, cells]) => cells[n]!)])] } },
      { text: 'Geschäftseinheiten', bold: true, margin: [0, 14, 0, 4] },
      { layout: plainTable, fontSize: 7.5, table: { headerRows: 1, dontBreakRows: true, widths: [90, '*', 90, 90, 220], body: [['Steuerhoheitsgebiet', 'Gesellschaft', 'Steuernummer', 'Gegründet nach Recht von', 'Wichtigste Tätigkeiten'].map((t) => head(t)), ...d.countries.flatMap((x) => x.entities.map((e) => [stateName(x.country), e.name, e.tin || 'keine', stateName(e.incorporated || x.country), [...e.activities.map((a) => activities[a]), e.other].filter(Boolean).join('; ')]))] } },
      ...(d.info ? [{ text: 'Zusätzliche Angaben', bold: true, margin: [0, 14, 0, 4] as [number, number, number, number] }, d.info] : []),
    ]
    return reportPdf(db, c, { title: 'Länderbezogener Bericht', subtitle: `§ 138a AO, ${year(r)}`, landscape: true, content })
  },
  dac6: (db: Db, c: Client, r: Report<'dac6'>) => {
    const d = r.data
    return formPdf(db, c, {
      title: 'Grenzüberschreitende Steuergestaltung', subtitle: '§§ 138d bis 138k AO', prose: true, note: 'Zusammenfassung der Angaben in der Datei für das BZSt.',
      sections: [
        section('Meldung', ['Meldende Stelle', partyText(d.discloser)], ['Rolle', dutyRoles[d.role]], d.role === 'user' && ['Warum der Nutzer meldet', userGrounds[d.ground]], ['Arrangement-ID', d.arrangementId], ['Disclosure-ID', d.disclosureId]),
        section('Gestaltung', ['Bezeichnung', d.name], ['Art', d.marketable ? 'marktfähig' : 'maßgeschneidert'], ['Zusammenfassung', d.summary], ['Vorschriften', d.provisions], ['Erster Schritt der Umsetzung', d.implementedOn && formatDate(d.implementedOn)], ['Auslöser der Pflicht', reasons[d.reason]], ['Wert', d.amount === null ? 'unbekannt' : formatEuro(d.amount)], ['Betroffene Staaten', d.states.map(stateName).join(', ')]),
        section('Kennzeichen nach § 138e AO', ...d.hallmarks.map((h): [string, string] => [hallmarks[h].split(' ')[0]!, hallmarks[h].slice(hallmarks[h].indexOf(' ') + 1)]), ['Hauptvorteil', d.mainBenefit ? 'erfüllt' : 'nicht erfüllt'], ['Erläuterung', d.otherText]),
        section('Beteiligte', ...d.users.map((u, n): [string, string] => [`Nutzer ${n + 1}`, partyText(u.party)]), ...d.helpers.map((p, n): [string, string] => [`Weiterer Intermediär ${n + 1}`, partyText(p)])),
      ],
    })
  },
  mintax: (db: Db, c: Client, r: Report<'mintax'>) => {
    const d = r.data
    const begins = yearOf(fiscalYearOf(db, c.id, r.year).start)
    const minor = minorActivity(d.states)
    return formPdf(db, c, {
      title: 'Gruppenträgermeldung', subtitle: `§ 3 Abs. 4 MinStG, ${r.year}`, prose: true, note: 'Das BZSt nimmt die Meldung nur im BZSt online.portal entgegen. Eine Datei zum Hochladen gibt es nicht. Übertragen Sie die Angaben in das Formular.',
      sections: [
        section('Meldung', ['Grund', headReasons[d.reason]], ['Wer meldet', d.filer === 'self' ? 'Der Gruppenträger selbst' : 'Ein Bevollmächtigter'], ['Mindeststeuergruppe seit', formatDate(d.since)]),
        headText('Gruppenträger', d.head), headText('Oberste Muttergesellschaft', d.parent), section('Ansprechpartner', ['Name', d.contact.name], ['Telefon', d.contact.phone], ['E-Mail', d.contact.email]),
        section('Vereinfachung mit dem Länderbericht, § 84 MinStG', ...d.states.map((s): [string, string] => {
          const h = safeHarbour(s, begins)
          return [stateName(s.country), h.test ? `Steuererhöhungsbetrag 0 €: ${harbourTests[h.test]}` : `Kein Test erfüllt, volle Berechnung nötig${h.rate === null ? '' : `. Effektiver Satz ${h.rate.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %, nötig ${h.needed} %`}`]
        })),
        d.states.length > 0 ? section('Untergeordnete Auslandstätigkeit, § 83 MinStG', ['Ergebnis', `${minor.ok ? 'Voraussetzungen erfüllt' : 'Voraussetzungen nicht erfüllt'}: ${minor.count} Staaten, ${formatEuro(minor.outside)} Sachanlagen außerhalb von ${stateName(minor.home)}`]) : section(''),
      ],
    })
  },
}
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
/** What has no form of its own to upload: figures to type in, and what the sellers of a platform have to be told (§ 22 Abs. 2 PStTG). */
const sheets = {
  foreign: (r: Report<'foreign'>) => ({
    title: 'Mitteilung über das Ausland', subtitle: `§ 138 Abs. 2 AO, ${r.year}`, note: `Zum Eintragen in die Mitteilung, die mit der Steuererklärung elektronisch an das Finanzamt geht, spätestens bis zum ${formatDate(endOfMonth(makeDate(r.year + 2, 2, 1)))}. Wer nicht elektronisch abgeben muss, nimmt den Vordruck BZSt 2.`,
    sections: foreignState(r.data).filter((x) => x.report).map(({ item: x, why }) => section(`${foreignKinds[x.kind]}: ${x.name}`, ['Vorgang', foreignEvents[x.event]], ['Tag', x.date && formatDate(x.date)], ['Rechtsform', x.legalForm], ['Straße', x.street], ['Ort', [x.zip, x.city].filter(Boolean).join(' ')], ['Staat', stateName(x.country)],
      ['Steuernummer im Ausland', x.taxNumber], ['Art der wirtschaftlichen Tätigkeit', x.activity], x.kind !== 'business' && ['Beteiligung unmittelbar', percent(x.share)], x.indirect > 0 && ['Beteiligung mittelbar', percent(x.indirect)], x.event !== 'start' && ['Beteiligung vorher', percent(x.before)], ['Anschaffungskosten', x.cost || null], ['Grund der Mitteilung', why])),
  }),
  owners: (r: Report<'owners'>, c: Client) => ({
    title: 'Wirtschaftlich Berechtigte', subtitle: '§§ 19, 20 GwG', note: 'Zum Eintragen im Transparenzregister (transparenzregister.de). Die Eintragung nimmt nur das Register selbst entgegen, eine Datei zum Hochladen gibt es nicht. Jede Änderung ist unverzüglich nachzutragen.',
    sections: beneficialOwners(r.data, c.legalForm === 'stiftung').map(({ person: p, grounds, fictive }) => section([p.first, p.name].filter(Boolean).join(' '), ['Vorname', p.first], ['Nachname', p.name], ['Geburtsdatum', p.birthDate && formatDate(p.birthDate)], ['Geburtsort', p.birthPlace ?? ''], ['Wohnort', p.city], ['Wohnsitzstaat', p.country && stateName(p.country)],
      ['Staatsangehörigkeiten', p.nationalities.map(stateName).join(', ')], ['Art und Umfang des wirtschaftlichen Interesses', grounds.join('; ')], fictive && ['Warum der gesetzliche Vertreter', fictionReasons[r.data.why]])),
  }),
  platform: (r: Report<'platform'>) => {
    const four = (d: PlatformDeal, of: (q: PlatformDeal['quarters'][number]) => string) => d.quarters.map(of).join(' | ')
    const o = r.data.operator
    return {
      title: 'Meldung der Anbieter', subtitle: `§§ 13, 14 PStTG, ${r.year}`, note: `Jeder Anbieter bekommt bis zum 31.01.${r.year + 1} seinen Abschnitt mitgeteilt (§ 22 Abs. 2 PStTG). Beträge je Quartal: 1. | 2. | 3. | 4. Quartal.`,
      sections: [
        section('Plattformbetreiber', ['Name', o.name], ['Anschrift', [o.street, [o.zip, o.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Steuernummer', o.taxNumber], ['Plattform', o.names.join(', ')]),
        ...r.data.sellers.flatMap((s) => { const { deals } = reportable(s, r.data.agreement.states); return deals.length ? [section(`${sellerName(s)}, Nummer ${s.id}`, ['Anschrift', [s.street, [s.zip, s.city].filter(Boolean).join(' '), stateName(s.country)].filter(Boolean).join(', ')], ['Geburtsdatum', s.birthDate && formatDate(s.birthDate)], [s.kind === 'person' ? 'Steuer-ID' : 'Steuernummer', s.tin], ['Register', s.register], ['USt-IdNr.', s.vatId],
          ...deals.flatMap((d): [string, string][] => {
            const name = [platformActivities[d.activity], d.property && [d.property.street, d.property.city].filter(Boolean).join(', '), d.property?.kind && propertyKinds[d.property.kind]].filter(Boolean).join(', ')
            return [[name, ''], ['Vergütung', four(d, (q) => formatCents(q.pay))], ['Zahl der Geschäfte', four(d, (q) => String(q.deals))], ['Gebühren und Provisionen', four(d, (q) => formatCents(q.fees))], ['Einbehaltene Steuern', four(d, (q) => formatCents(q.taxes))], ['Vermietete Tage', d.property?.days ? String(d.property.days) : '']].map(([a, b], n) => [n ? a! : 'Tätigkeit', n ? b! : name])
          }))] : [] }),
      ],
    }
  },
}
/** Empty list with the columns a platform fills in. */
export const sellerTemplate = (): string => csv(sellerHead, [])

/** Calculation of the minimum tax: each state, the parts of each unit and the amounts for the Steueranmeldung. */
function globeSheet(db: Db, c: Client, y: number): Promise<Uint8Array> {
  const r = loadReport(db, c, 'mintax', y)
  const { result, globe } = minimumTaxOf(db, c, r)
  if (!globe.units.length) throw new AppError('Es ist noch keine Einheit eingetragen.', undefined, 404)
  const rows = (steps: GlobeStep[]) => steps.map((s): [string, string | number] => [`${s.label}, ${s.law} MinStG`, s.value || (s.value === 0 ? 0 : 'ja')])
  const share = (n: number) => `${(n * 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
  return formPdf(db, c, {
    title: 'Mindeststeuer', subtitle: `Berechnung nach dem MinStG, ${year(r)}`, note: 'Grundlage für den Mindeststeuer-Bericht (§ 75 MinStG) und die Steueranmeldung des Gruppenträgers (§ 95 MinStG). Beträge in Euro.',
    sections: [
      section('Mindeststeuer in Deutschland', ...rows(groupSteps(result))),
      ...result.blocks.map((b) => section([stateName(b.country), blockName(b)].filter(Boolean).join(', '), ...rows(blockSteps(b)), ...b.units.filter((u) => u.topUp > 0).map((u): [string, number] => [`davon ${u.unit.name}, § 54 Abs. 4 MinStG`, u.topUp]))),
      section('Verteilung auf Muttergesellschaften, §§ 9, 10 MinStG', ...result.charges.map((x): [string, number] => [`${x.parent.name} (${stateName(x.parent.country)}): ${share(x.share)} für ${x.unit.name}`, x.amount])),
      section('Steuer je Einheit in Deutschland', ...result.payable.map((p): [string, number] => [p.unit.name, p.national + p.primary + p.secondary])),
    ],
  })
}
export function dutySheet(db: Db, c: Client, kind: string, y: number, id: number | null): Promise<Uint8Array> {
  if (kind === 'globe') return globeSheet(db, c, y)
  if (kind in sheets && Number.isInteger(y)) {
    const k = kind as keyof typeof sheets
    const sheet = (sheets[k] as (r: Report, c: Client) => { title: string; subtitle: string; note: string; sections: FormSection[] })(loadReport(db, c, k, k === 'owners' ? 0 : y), c)
    if (!sheet.sections.some((s) => s.rows.length)) throw new AppError('Es gibt noch nichts einzutragen.', undefined, 404)
    return formPdf(db, c, { ...sheet, prose: true })
  }
  if (!(kind in pdfs) || !Number.isInteger(y) || (kind === 'dac6' && !id)) throw new AppError('Diese Übersicht gibt es nicht.', undefined, 404)
  const k = kind as keyof typeof pdfs
  return (pdfs[k] as (db: Db, c: Client, r: Report) => Promise<Uint8Array>)(db, c, loadReport(db, c, k, y, id))
}
