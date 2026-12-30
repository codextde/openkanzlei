import type { Content, TableCell } from 'pdfmake/interfaces'
import { daysInMonth, formatDate, makeDate, month as monthOf, monthNames, year as yearOf } from '../../../core/dates.ts'
import { allocate, type Cents, formatCents, sum } from '../../../core/money.ts'
import { researchLaw } from '../../../core/tax/reliefs/research.ts'
import type { Db } from '../../db.ts'
import { type Client, legalForms, partnerships } from '../../module.ts'
import { ink, plainTable, reportPdf } from '../../pdf.ts'
import { fullName, shareholders } from '../closing/service.ts'
import { type FormSection, section } from './form.ts'
import type { ResearchData, SheetData } from './research.ts'

const yesNo = (v: boolean) => (v ? 'Ja' : 'Nein')
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const modes = { own: 'Eigenbetriebliche Forschung', contract: 'Auftragsforschung', cooperation: 'Kooperation' } as const

/** What each partner gets, by the shares at the end of the fiscal year (§ 10 Abs. 2 FZulG). */
export function partnerShares(db: Db, owner: Client, end: string, allowance: Cents): { name: string; taxNumber: string | null; share: string; amount: Cents }[] {
  if (!partnerships.includes(owner.legalForm)) return []
  const people = shareholders(db, owner.id, end).filter((s) => s.numerator > 0)
  const parts = allocate(allowance, people.map((p) => p.numerator / p.denominator))
  return people.map((p, i) => ({ name: fullName(p), taxNumber: p.taxNumber, share: `${p.numerator}/${p.denominator}`, amount: parts[i]! }))
}

/** The application in the order of the official overview (BMF, 27.10.2026): company, projects, de minimis, EU conditions, final figures. */
export function researchForm(db: Db, owner: Client, d: ResearchData): FormSection[] {
  const used = d.projects.filter((p) => d.result.projects.some((r) => r.id === p.id && (r.total > 0 || Object.values(r.funded).some(Boolean))))
  const wages = d.people.filter((p) => p.role === 'wages')
  const partners = partnerShares(db, owner, d.period.end, d.result.allowance)
  const own = d.result.projects.some((r) => r.costs.own > 0)
  return [
    section('1. Allgemeine Angaben',
      ['Name', owner.name], ['Steuernummer', owner.taxNumber], ['Rechtsform', legalForms[owner.legalForm]], ['Wirtschaftszweig', owner.industry], ['Anschrift', [owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Gesetzlicher Vertreter', owner.contact],
      ['Wirtschaftsjahr', `${formatDate(d.period.start)} bis ${formatDate(d.period.end)}`], ['Verbundene Unternehmen', yesNo(d.settings.affiliated)], ['Eigener Anteil am Höchstbetrag', d.settings.affiliated && d.settings.capShare],
      ['Lohnaufwendungen der Forschenden im Wirtschaftsjahr', sum(wages.map((p) => p.pay + p.social)) || null]),
    ...(partners.length ? [section('1.7 Beteiligte', ...partners.flatMap((p): [string, string][] => [[p.name, `Anteil ${p.share}${p.taxNumber ? `, Steuernummer ${p.taxNumber}` : ''}`]]))] : []),
    ...used.flatMap((p, n): FormSection[] => {
      const r = d.result.projects.find((x) => x.id === p.id)!
      const people = d.people.map((x, i) => ({ ...x, part: d.result.persons[i]!.parts.find((y) => y.project === p.id) })).filter((x) => x.part)
      const contracts = d.contracts.map((c, i) => ({ ...c, percent: d.result.contracts[i]!.percent })).filter((c) => c.projectId === p.id)
      const fundings = d.fundings.filter((f) => f.projectId === p.id)
      return [
        section(`2.${n + 1} Vorhaben „${p.title}“`,
          ['Vorhabens-ID', p.number ?? 'fehlt'], ['Durchführung', modes[p.mode]], ['Beginn', formatDate(p.start)], ['Ende', p.end && formatDate(p.end)], ['Bescheinigung der BSFZ vom', p.decidedOn ? formatDate(p.decidedOn) : 'fehlt'], ['Weitere staatliche Beihilfen für das Vorhaben', p.aid || null],
          ['Zahl der Forschenden', String(new Set(people.map((x) => x.name)).size)], ['Förderfähige Löhne', r.costs.wages + r.funded.wages || null],
          ...people.filter((x) => x.role === 'own').map((x): [string, string] => [`Eigenleistung ${x.name}`, `${number(x.part!.hours)} Stunden, ${formatCents(x.part!.amount)} €`]),
          ...people.filter((x) => x.role === 'partner').map((x): [string, string] => [`Tätigkeitsvergütung ${x.name}`, `${number(x.part!.hours)} Stunden, ${formatCents(x.part!.amount)} €`]),
          ['Wertminderung von Wirtschaftsgütern', r.costs.assets + r.funded.assets || null], ['Gemein- und Betriebskosten, 20 %', r.costs.overhead || null]),
        ...contracts.map((c) => section(`Auftragsforschung, ${c.name}`, ['Anschrift', c.address], ['Staat', c.country], ['Steuernummer', c.taxNumber], ['Beauftragt am', formatDate(c.ordered)], ['Entgelt im Wirtschaftsjahr', c.fee], ['Davon förderfähig', `${c.percent} %`])),
        ...fundings.map((f) => section(`Andere Förderung, ${f.name}`, ['Bewilligt am', formatDate(f.granted)], ['Höhe', f.amount], ['Geförderte Aufwendungen', f.costs], ['Betrifft', d.costKinds[f.covers]])),
      ]
    }),
    ...(own ? [section('3. De-minimis-Beihilfen', ['Erhalten in den letzten drei Jahren', d.settings.deMinimis], ['De-minimis-Anteil dieser Zulage', d.result.deMinimis.value - d.result.deMinimis.cut])] : []),
    section('4. Beihilferechtliche Voraussetzungen', ['Unternehmen in Schwierigkeiten', yesNo(d.settings.difficulty)], ['Offene Rückzahlung von EU-Beihilfen', yesNo(d.settings.recovery)], ['Kleines oder mittleres Unternehmen, erhöhter Satz beantragt', yesNo(d.settings.sme)]),
    section('Eigene Berechnung zum Vergleich mit dem Bescheid', ['Förderfähige Aufwendungen', d.result.costs], ['Bemessungsgrundlage', d.result.base], ['Forschungszulage', d.result.allowance]),
  ]
}
export const researchNote = `Reihenfolge wie im amtlichen Antrag, zum Übertragen in Mein ELSTER. Direkt senden geht nicht: Die amtlichen Feldnummern stehen nur registrierten Herstellern offen. Stand der Regeln ${formatDate(researchLaw.checked)}.`

/** Months down, days across, with a line for the monthly confirmation (BMF Rn. 122 to 126). */
export function sheetPdf(db: Db, owner: Client, s: SheetData): Promise<Uint8Array> {
  const hours = (minutes: number) => number(minutes / 60)
  const months: string[] = []
  for (let [y, m] = [yearOf(s.period.start), monthOf(s.period.start)]; makeDate(y, m, 1) <= s.period.end; [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1]) months.push(makeDate(y, m, 1).slice(0, 7))
  const small = { fontSize: 7, alignment: 'center' as const }
  const body: TableCell[][] = [
    [{ text: 'Monat', style: 'th' }, ...Array.from({ length: 31 }, (_, d): TableCell => ({ text: String(d + 1), style: 'th', ...small })), { text: 'Summe', style: 'th', alignment: 'right' }, { text: 'Bestätigt', style: 'th' }],
    ...months.map((key): TableCell[] => {
      const [y, m] = [Number(key.slice(0, 4)), Number(key.slice(5))]
      const days = Array.from({ length: 31 }, (_, d) => (d < daysInMonth(y, m) ? (s.days[makeDate(y, m, d + 1)] ?? 0) : null))
      return [{ text: `${monthNames[m - 1]!.slice(0, 3)} ${String(y).slice(2)}` }, ...days.map((v): TableCell => ({ text: v ? hours(v) : '', ...small, ...(v === null ? { fillColor: ink.soft } : {}) })), { text: hours(sum(days.map((v) => v ?? 0))), alignment: 'right' }, '']
    }),
    [{ text: 'Stunden im Vorhaben', colSpan: 32, style: 'sum' }, ...Array<TableCell>(31).fill(''), { text: hours(sum(Object.values(s.days))), alignment: 'right', style: 'sum' }, ''],
  ]
  const facts = section('', ['Vorhaben', s.project.title], ['Vorhabens-ID', s.project.number ?? 'noch nicht vergeben'], ['Wirtschaftsjahr', `${formatDate(s.period.start)} bis ${formatDate(s.period.end)}`], ['Name', s.person.name], ['Tätigkeit im Vorhaben', s.person.activity]).rows
  const content: Content = [
    { table: { widths: [120, '*'], body: facts.map((r) => [{ text: r.label, style: 'muted' }, { text: String(r.value) }]) }, layout: 'noBorders', margin: [0, 0, 0, 10] },
    { table: { headerRows: 1, widths: [38, ...Array<number>(31).fill(12.4), 34, '*'], body }, layout: { ...plainTable, paddingLeft: () => 1, paddingRight: () => 1, paddingTop: () => 4, paddingBottom: () => 4 } },
    { columns: [['Datum, Unterschrift der forschenden Person'], ['Datum, Unterschrift der Projektleitung']].map(([label]) => ({ stack: [{ text: ' ', margin: [0, 26, 0, 0] as [number, number, number, number] }, { canvas: [{ type: 'line' as const, x1: 0, y1: 0, x2: 260, y2: 0, lineWidth: 0.5, lineColor: ink.line }] }, { text: label!, style: 'muted', fontSize: 7.5, margin: [0, 3, 0, 0] as [number, number, number, number] }] })) },
  ]
  return reportPdf(db, owner, { title: 'Stundenzettel Forschungszulage', subtitle: `${s.person.name}, ${s.period.name}`, landscape: true, content })
}
