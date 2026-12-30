import type { Facts } from '../../../core/closing/conditions.ts'
import type { Part } from '../../../core/closing/notes.ts'
import { decisiveQuestions, fillGroupText, gapLabel, type GroupBlock, type GroupPaper, groupPapers, groupQuestions, ownTables, pickGroupBlocks } from '../../../core/costing/groupNotes.ts'
import { methods, quotaOf } from '../../../core/costing/methods.ts'
import { addDays, formatDate, monthsBetween } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { employeeAverage, sizeInput } from '../closing/service.ts'
import type { Section } from '../reports/render.ts'
import { hgbStatement, type StatementNode } from '../reports/service.ts'
import type { Associate } from './associates.ts'
import type { Company } from './consolidation.ts'
import type { GroupReport } from './groupReport.ts'
import { assetTotal, type GroupAsset } from './groupSchedules.ts'
import { segmentGaps } from './groupSegments.ts'
import { reportData } from './groupStore.ts'
import type { Member } from './members.ts'
import { figuresIn } from './stakes.ts'

export interface GroupNoteItem {
  id: string
  section: string
  title: string
  law: string | null
  /** With gaps, as edited. */
  text: string
  parts: Part[]
  missing: string[]
  source: 'library' | 'edited' | 'own'
  included: boolean
  hint: string | null
}
export interface GroupNotes {
  title: string
  sections: { id: string; title: string; items: GroupNoteItem[] }[]
  questions: { key: string; text: string; value: boolean | null }[]
  values: { name: string; label: string; computed: string | null; own: string | null }[]
  tables: Record<string, Section>
  ownTables: { name: string; title: string; columns: string[]; rows: string[][] }[]
  missing: string[]
}

const number = (n: number, digits = 1) => n.toLocaleString('de-DE', { maximumFractionDigits: digits })
const share = (part: number, whole: number) => (whole ? number((part / whole) * 100) : '0')

function computedValues(db: Db, r: GroupReport): Record<string, string> {
  const { now: y, figures: f, before: b, group } = r
  const parent = getClient(db, group.parentId)
  const { capital, interim } = y.now
  const companies = standing(r)
  const members = companies.filter((c) => c.member)
  const joint = members.filter((c) => c.member!.method === 'proportional')
  const full = companies.filter((c) => !joint.includes(c))
  // Wages without anybody in the payroll: then the number is missing, not zero.
  const staffOf = (list: Company[]) => sum(list.map((c) => (c.fy ? (sizeInput(db, c.fy).employees ?? employeeAverage(db, c.fy).average) * shareOfYear(c) : 0)))
  const [staff, jointStaff] = [staffOf(y.now.companies.filter((c) => !joint.includes(c))), staffOf(joint)]
  const { associates } = y.now
  const suspended = sum(associates.map((a) => a.suspended))
  const reasons = (list: { name: string; reason: string }[]) => list.filter((m) => m.reason).map((m) => `${m.name}, ${m.reason}`).join('; ')
  const included = [[full.length - 1, 'ein Tochterunternehmen', 'Tochterunternehmen'], [joint.length, 'ein Gemeinschaftsunternehmen', 'Gemeinschaftsunternehmen']] as const
  const secured = sum(r.debts.rows.map((d) => d.secured))
  const cash = (id: string, of = y) => formatCents(of.cash.find((x) => x.id === id)?.amount ?? 0)
  const money = (name: string, id: string) => ({ [name]: formatCents(f[id] ?? 0), [`${name}_vj`]: formatCents(b[id] ?? 0) })
  const values: Record<string, string | number | null | undefined | false> = {
    mutter: parent.name, sitz: parent.city, registergericht: parent.registerCourt && (/gericht/i.test(parent.registerCourt) ? parent.registerCourt : `Amtsgericht ${parent.registerCourt}`), registernummer: parent.registerNumber,
    stichtag: formatDate(y.end), steuersatz: number(group.taxRate, 2), umfang_konzern: included.filter(([n]) => n > 0).map(([n, one, many]) => (n === 1 ? one : `${n} ${many}`)).join(' und '),
    grund_beherrschung: reasons(full.flatMap((c) => (c.member && c.member.share <= 50 ? [c.member] : []))), untergeordnet: reasons(y.now.others.filter((m) => m.influence === 'significant' || m.influence === 'joint')), equity_verlust: suspended > 0 && formatCents(suspended), mitarbeiter_quote: jointStaff > 0 && number(jointStaff),
    neue_toechter: y.acquired.map((a) => a.name).join(', '), kaufpreise: formatCents(sum(y.acquired.map((a) => a.price))), erworbene_mittel: formatCents(sum(y.acquired.map((a) => a.cash))),
    firmenwert_jahre: [...new Set(members.filter((m) => (capital.find((k) => k.clientId === m.id)?.goodwill ?? 0) > 0).map((m) => m.member!.goodwillYears))].sort((x, z) => x - z).map((n) => number(n)).join(' bis '),
    unterschiedsbetrag: formatCents(f['passiva.UB'] ?? 0), zwischengewinn: interim > 0 && formatCents(interim), reserven: formatCents(sum(capital.map((k) => k.reserves))),
    ...changeValues(r),
    offene_unterschiede: (() => { const open = sum(r.sheet.checks.map((c) => Math.abs(c.difference))); return open > 0 && formatCents(open) })(),
    minderheiten: formatCents(f['passiva.A.NB'] ?? 0), minderheiten_ergebnis: formatCents(f['guv.nb'] ?? 0),
    andere_stichtage: companies.filter((c) => c.fy && c.fy.end !== y.end).map((c) => `${c.name} (${formatDate(c.fy!.end)})`).join(', '),
    kurse: members.filter((c) => c.foreign).map((c) => `1 Euro gleich ${number(c.foreign!.closing, 4)} ${c.member!.currency} am Stichtag und ${number(c.foreign!.average, 4)} ${c.member!.currency} im Durchschnitt`).join('; '),
    verb_ueber_5j: formatCents(sum(r.debts.rows.map((d) => d.over5))), verb_gesichert: secured > 0 && formatCents(secured), sicherheiten: r.debts.securities.join(', '),
    loehne: formatCents(f['guv.6a'] ?? 0), soziales: formatCents(f['guv.6b'] ?? 0), altersversorgung: formatCents(sum(companies.map((c) => c.parts['guv.6b.av'] ?? 0))),
    mitarbeiter: (staff > 0 || !f['guv.6']) && number(staff),
    ergebnis_mutter: formatCents(-sum(Object.entries(companies.find((c) => !c.member)?.positions ?? {}).filter(([id]) => id.startsWith('guv.')).map(([, v]) => v)) || 0),
    ...money('umsatz', 'guv.1'), ...money('bilanzsumme', 'aktiva'), bilanzsumme: formatCents(r.sheet.balance.aktiva), bilanzsumme_vj: formatCents(sum(r.sheet.rows.filter((x) => x.part === 'aktiva' && x.level === 0).map((x) => x.previous))),
    umsatz_veraenderung: b['guv.1'] ? `${(f['guv.1'] ?? 0) >= b['guv.1'] ? '+' : ''}${number((((f['guv.1'] ?? 0) - b['guv.1']) / b['guv.1']) * 100)} %` : 'kein Vorjahr',
    ergebnis_art: (f['guv.17'] ?? 0) < 0 ? 'Konzernjahresfehlbetrag' : 'Konzernjahresüberschuss', ergebnis: formatCents(Math.abs(f['guv.17'] ?? 0)), ergebnis_vj: formatCents(b['guv.17'] ?? 0),
    materialquote: share(f['guv.5'] ?? 0, f['guv.1'] ?? 0), materialquote_vj: share(b['guv.5'] ?? 0, b['guv.1'] ?? 0), personalquote: share(f['guv.6'] ?? 0, f['guv.1'] ?? 0), personalquote_vj: share(b['guv.6'] ?? 0, b['guv.1'] ?? 0),
    abschreibungen: formatCents(f['guv.7'] ?? 0), firmenwert_abschreibung: formatCents(sum(y.now.companies.flatMap((c) => c.spans.map((s) => s.goodwill)))), ergebnis_vor_steuern: formatCents((f['guv.17'] ?? 0) + (f['guv.14'] ?? 0)),
    cf_betrieb: cash('operating'), cf_betrieb_vj: r.last && cash('operating', r.last), cf_invest: cash('investing'), cf_finanz: cash('financing'), fonds: cash('closing'), fonds_vj: cash('opening'),
    anlagevermoegen: formatCents(f['aktiva.A'] ?? 0), ...money('eigenkapital', 'passiva.A'),
  }
  const total = (key: 'group' | 'previous') => sum(r.sheet.rows.filter((x) => x.part === 'aktiva' && x.level === 0).map((x) => x[key]))
  Object.assign(values, { ek_quote: share(f['passiva.A'] ?? 0, total('group')), ek_quote_vj: share(b['passiva.A'] ?? 0, total('previous')) })
  return Object.fromEntries(Object.entries(values).flatMap(([name, value]) => (value === '' || value === null || value === undefined || value === false ? [] : [[name, String(value)]])))
}

/** Companies that are in the sums at the end. */
const standing = (r: GroupReport): Company[] => r.now.now.companies.filter((c) => c.until === r.end)
/** A company that came or left counts for the months it was in the sums. */
const shareOfYear = (c: Company) => (c.member ? Math.min(1, sum(c.spans.map((s) => monthsBetween(s.from, addDays(s.to, 1)))) / 12) : 1)

/** What purchases and sales of the year ask for in the notes. */
function changeValues(r: GroupReport): Record<string, string | false> {
  const y = r.now
  const { associates, stories } = y.now
  const names = (list: { story: { member: Member } }[]) => [...new Set(list.map((g) => g.story.member.name))].join(', ')
  const stepped = y.events.filter(({ event: e }) => e.before && !e.sale && e.stake && e.before.method !== e.stake.method && (e.stake.method === 'full' || e.stake.method === 'proportional'))
  const open = sum(associates.map((a) => a.interimOpen))
  return {
    bestandteile: `Konzernbilanz, Konzern-Gewinn- und Verlustrechnung, Konzernanhang, ${r.segments ? 'Kapitalflussrechnung, Eigenkapitalspiegel und Segmentberichterstattung' : 'Kapitalflussrechnung und Eigenkapitalspiegel'}`,
    schrittweise: stories.length > 0 && names(stepped), anteile_namen: names(amongOwners(y)), abgegangene_mittel: formatCents(sum(y.left.map((l) => l.cash))), equity_zwischen: open > 0 && formatCents(open),
  }
}
/** Shares in subsidiaries that changed hands while control stayed. */
const amongOwners = (y: GroupReport['now']) => y.events.filter(({ event: e }) => e.before?.method === 'full' && e.stake?.method === 'full')

/** Sales by market, as far as the accounts tell: sales inside the group are domestic trade that has been taken out. */
function markets(db: Db, r: GroupReport): string[][] {
  let [eu, world] = [0, 0]
  const read = (node: StatementNode, rate: number) => {
    for (const a of node.accounts) {
      if (/innergemeinschaftlich|EU-Land|EG-Land|OSS/i.test(a.name)) eu += a.amount / rate
      else if (/Drittland|Ausfuhr|§ 4 Nr\. 1a/i.test(a.name)) world += a.amount / rate
    }
    node.children.forEach((c) => read(c, rate))
  }
  for (const c of standing(r)) if (c.fy) hgbStatement(db, c.id, c.fy, { to: r.end, size: 'gross' }).guv.filter((n) => n.id === 'guv.1').forEach((n) => read(n, (c.foreign?.average ?? 1) / quotaOf(c.member)))
  const [other, far] = [Math.round(eu), Math.round(world)]
  return [['Inland', formatCents((r.figures['guv.1'] ?? 0) - other - far)], ...(other ? [['Übrige Europäische Union', formatCents(other)]] : []), ...(far ? [['Drittländer', formatCents(far)]] : [])]
}

const moneyColumns = (labels: string[]) => labels.map((label) => ({ label, type: 'money' as const }))
export function assetTable(assets: GroupAsset[]): Section {
  const total = assetTotal(assets)
  const all: [keyof GroupAsset, string, boolean][] = [
    ['costOpening', 'AK/HK Beginn', true], ['scope', assets.some((a) => a.scope < 0 && a.position !== 'aktiva.A.III.1') ? 'Kreis' : 'Neu einbezogen', false], ['additions', 'Zugänge', true], ['disposals', 'Abgänge', true], ['transfers', 'Umbuchung', false], ['costCurrency', 'Währung', false], ['atEquity', 'Ergebnis at equity', false], ['costClosing', 'AK/HK Ende', true],
    ['writtenOpening', 'Abschr. Beginn', true], ['writtenScope', 'Kreis', false], ['written', 'des Jahres', true], ['writeUps', 'Zuschreibung', false], ['writtenDisposals', 'auf Abgänge', true], ['writtenTransfers', 'Umbuchung', false], ['writtenCurrency', 'Währung', false], ['writtenClosing', 'Abschr. Ende', true], ['bookValue', 'Buchwert', true], ['previous', 'Vorjahr', true],
  ]
  const used = all.filter(([key, , always]) => always || assets.some((a) => a[key] !== 0))
  const cells = (a: GroupAsset) => [a.label, ...used.map(([key]) => a[key] as number)]
  return { columns: [{ label: 'Posten', width: '*' }, ...moneyColumns(used.map(([, label]) => label))], rows: [...assets.map((a) => ({ cells: cells(a) })), { cells: cells(total), look: 'sum' }] }
}

/** Development of the values at equity and the difference on the day of the purchase (§ 312 Abs. 1 Satz 2, Abs. 4 HGB). */
export function associateTables(list: Associate[]): { equity: Section; equity_unterschied: Section } {
  const used = ([['Beginn', (a) => a.opening, true], ['Zugang', (a) => a.added + a.other, false], ['Abgang', (a) => -a.removed, false], ['Anteil am Ergebnis', (a) => a.share, true], ['Abschreibung', (a) => -a.goodwillNow - a.reservesNow, true], ['Zwischengewinne', (a) => a.interim, false], ['Verluste über null', (a) => a.suspended, false], ['Ausschüttung', (a) => -a.dividends, true], ['Ende', (a) => a.value, true]] as [string, (a: Associate) => number, boolean][])
    .filter(([, of, always]) => always || list.some((a) => of(a) !== 0))
  return {
    equity: { columns: [{ label: 'Unternehmen', width: '*' }, ...moneyColumns(used.map(([label]) => label))], rows: list.map((a) => ({ cells: [a.name, ...used.map(([, of]) => of(a))] })) },
    equity_unterschied: { columns: [{ label: 'Unternehmen', width: '*' }, ...moneyColumns(['Buchwert beim Erwerb', 'Anteil am Eigenkapital', 'Unterschied', 'davon Firmenwert', 'Firmenwert heute'])], rows: list.flatMap((a) => (a.stake ? [{ cells: [a.name, a.stake.cost, a.stake.cost - a.difference, a.difference, a.goodwill, a.goodwillLeft] }] : [])) },
  }
}

/** Holdings as § 313 Abs. 2 HGB lists them, from what is entered for each company; a person may write rows of their own instead. */
function holdingRows(db: Db, r: GroupReport): Record<string, string[][]> {
  const { others } = r.now.now
  const associates = r.now.now.associates.filter((a) => a.stake)
  const row = (m: Member) => [m.name, getClient(db, m.clientId).city ?? '', number(m.share, 2)]
  const all = [...standing(r).flatMap((c) => (c.member ? [c.member] : [])), ...associates.map((a) => a.member), ...others]
  const minor = (m: Member) => m.influence !== 'control' && m.influence !== 'joint'
  return {
    nicht_einbezogen: all.filter((m) => m.influence === 'control' && m.method !== 'full').map((m) => [...row(m), m.reason]),
    gemeinschaft: all.filter((m) => m.influence === 'joint').map((m) => [...row(m), m.reason]),
    assoziierte: all.filter((m) => m.influence === 'significant').map((m) => [...row(m), m.method === 'equity' ? 'at equity' : 'Anschaffungskosten']),
    beteiligungen: others.filter((m) => minor(m) && m.influence !== 'significant').map((m) => {
      const f = figuresIn(db, m, r.end) ?? figuresIn(db, m, r.now.before.end)
      return [...row(m), f ? formatCents(f.equity) : '', f ? formatCents(f.result) : '']
    }),
  }
}

function computedTables(db: Db, r: GroupReport): Record<string, Section> {
  const { now: y, figures: f, before: b } = r
  const tables: Record<string, Section> = {}
  const members = standing(r).filter((c) => c.member)
  const subsidiaries = members.filter((c) => c.member!.method === 'full')
  if (subsidiaries.length) tables.kreis = { columns: [{ label: 'Name', width: '*' }, { label: 'Sitz' }, { label: 'Anteil am Kapital in %', type: 'percent' }, { label: 'Einbezogen seit' }], rows: subsidiaries.map((c) => ({ cells: [c.name, getClient(db, c.id).city ?? '', c.member!.share, formatDate(c.spans.at(-1)!.stake.basis)] })) }
  if (y.left.length) tables.abgaenge = { columns: [{ label: 'Unternehmen', width: '*' }, { label: 'Tag' }, { label: 'Seitdem' }, ...moneyColumns(['Preis', 'Ergebnis'])], rows: y.left.map((l) => { const e = y.events.find((g) => g.story.member.clientId === l.id && g.event.step.day === l.day)!.event; return { cells: [l.name, formatDate(l.day), e.stake ? methods[e.stake.method] : 'verkauft', l.price, l.gain] } }) }
  const goodwill = y.now.capital.filter((k) => k.goodwill > 0)
  if (goodwill.length) tables.firmenwerte = { columns: [{ label: 'Unternehmen', width: '*' }, ...moneyColumns(['Firmenwert beim Erwerb', 'Abschreibung Vorjahre', 'Abschreibung des Jahres', 'Buchwert'])], rows: goodwill.map((k) => ({ cells: [k.name, k.goodwill, k.goodwillBefore, k.goodwillNow, k.goodwill - k.goodwillBefore - k.goodwillNow] })) }
  if (y.now.associates.length) Object.assign(tables, associateTables(y.now.associates))
  if (r.assets.length) tables.anlagen = assetTable(r.assets)
  if (r.debts.rows.length) {
    const cells = (d: { label: string; upTo1: number; from1To5: number; over5: number; total: number; previous: number; secured: number }) => [d.label, d.upTo1, d.from1To5, d.over5, d.total, d.previous, d.secured]
    const total = (key: 'upTo1' | 'from1To5' | 'over5' | 'total' | 'previous' | 'secured') => sum(r.debts.rows.map((d) => d[key]))
    tables.verbindlichkeiten = { columns: [{ label: 'Verbindlichkeiten', width: '*' }, ...moneyColumns(['bis 1 Jahr', '1 bis 5 Jahre', 'über 5 Jahre', 'Gesamt', 'Vorjahr', 'davon gesichert'])], rows: [...r.debts.rows.map((d) => ({ cells: cells(d) })), { cells: cells({ label: 'Summe', upTo1: total('upTo1'), from1To5: total('from1To5'), over5: total('over5'), total: total('total'), previous: total('previous'), secured: total('secured') }), look: 'sum' }] }
  }
  const taxes = [['aktiva.D', 'Aktive latente Steuern'], ['passiva.E', 'Passive latente Steuern']].filter(([id]) => f[id!] || b[id!])
  if (taxes.length) tables.steuern = { columns: [{ label: 'Saldo', width: '*' }, ...moneyColumns(['Beginn', 'Veränderung', 'Ende'])], rows: taxes.map(([id, label]) => ({ cells: [label, b[id!] ?? 0, (f[id!] ?? 0) - (b[id!] ?? 0), f[id!] ?? 0] })) }
  const { bank, overdraft, bankBefore, overdraftBefore } = y.fund
  tables.fonds = { columns: [{ label: 'Bestand', width: '*' }, ...moneyColumns([formatDate(y.end), formatDate(y.before.end)])], rows: [{ cells: ['Kasse und Guthaben bei Kreditinstituten', bank, bankBefore] }, ...(overdraft || overdraftBefore ? [{ cells: ['Jederzeit fällige Bankschulden', overdraft, overdraftBefore] }] : []), { cells: ['Finanzmittelfonds', bank + overdraft, bankBefore + overdraftBefore], look: 'sum' }] }
  return tables
}

/** Without a year before there is nothing to compare with. */
const withoutPrevious = (text: string) => text.replace(/ nach \{\{\w+_vj\}\} EUR im Vorjahr \(\{\{\w+\}\}\)/g, '').replace(/, im Vorjahr \{\{\w+_vj\}\} EUR/g, '').replace(/ \(Vorjahr \{\{\w+_vj\}\} (EUR|%)\)/g, '')

/** Notes or management report of the group: blocks that apply, filled from the consolidated figures, with edits and own texts. */
export function groupNotes(db: Db, r: GroupReport, paper: GroupPaper): GroupNotes {
  const data = reportData(db, r.group.id, r.end)
  const computed = computedValues(db, r)
  const own = Object.fromEntries(Object.entries(data.values).filter(([, v]) => v.trim() !== ''))
  const values = { ...computed, ...own }
  const companies = standing(r)
  const holdings = holdingRows(db, r)
  const included = companies.flatMap((c) => (c.member ? [c.member] : []))
  // What is entered for the companies answers the question; a "no" by hand cannot take it away.
  const known = Object.fromEntries(Object.entries({ ohne_mehrheit: included.some((m) => m.method === 'full' && m.share <= 50), nicht_einbezogen: holdings.nicht_einbezogen!.length > 0, assoziiert: holdings.assoziierte!.length > 0, gemeinschaft: holdings.gemeinschaft!.length > 0, beteiligungen: holdings.beteiligungen!.length > 0 }).filter(([, yes]) => yes))
  const flags: Record<string, boolean> = {
    ...data.flags, ...known, tochter: included.some((m) => m.method === 'full'), quotal: included.some((m) => m.method === 'proportional'), at_equity: r.now.now.associates.length > 0, neue_tochter: r.now.acquired.length > 0, abgang: r.now.left.length > 0, anteile_erwerb: amongOwners(r.now).length > 0 && r.group.shareView === 'purchase', anteile_kapital: amongOwners(r.now).length > 0 && r.group.shareView === 'capital', anderer_stichtag: companies.some((c) => c.fy !== null && c.fy.end !== r.end), segmente: r.segments !== null, fremdwaehrung: companies.some((c) => c.member !== null && c.member.currency !== 'EUR'),
  }
  const facts: Facts = { pos: (id) => Boolean(r.figures[id] || r.before[id]), value: (name) => values[name] !== undefined, flag: (name) => Boolean(flags[name]), legal: () => false, size: () => false }
  const { title, sections } = groupPapers[paper]
  const { blocks, questions, waiting } = pickGroupBlocks(paper, facts, decisiveQuestions.filter((q) => data.flags[q] === undefined))

  const proposals: Record<string, string[][]> = { maerkte: markets(db, r), ...holdings }
  const tables = computedTables(db, r)
  for (const [name, { columns }] of Object.entries(ownTables)) {
    const rows = data.tables[name]?.length ? data.tables[name] : (proposals[name] ?? [])
    if (rows.length) tables[name] = { columns: columns.map((label, i) => ({ label, width: i === 0 ? '*' : 'auto', ...(/EUR|%|Durchschnitt/.test(label) ? { type: 'number' as const } : {}) })), rows: rows.map((cells) => ({ cells })) }
  }

  const item = (b: Omit<GroupBlock, 'law'> & { law: string | null }, source: GroupNoteItem['source'], included: boolean): GroupNoteItem => ({ id: b.id, section: b.section, title: b.title, law: b.law, text: b.text, ...fillGroupText(b.text, values), source, included, hint: b.note ?? null })
  const result = Object.entries(sections).map(([id, name]) => ({
    id, title: name,
    items: [
      ...blocks.filter((b) => b.section === id).map((b) => {
        const edit = data.blocks[b.id]
        return item({ ...b, title: edit?.title || b.title, text: edit?.text ?? (r.previousEnd ? b.text : withoutPrevious(b.text)) }, edit?.text ? 'edited' : 'library', edit?.included ?? true)
      }),
      ...data.own.filter((o) => o.section === id).map((o) => item({ ...o, law: null }, 'own', true)),
    ],
  }))
  const shown = result.flatMap((s) => s.items.filter((i) => i.included))
  const tablesUsed = [...new Set(shown.flatMap((i) => i.parts.flatMap((p) => (p.kind === 'table' ? [p.name] : []))))]
  const names = [...new Set(result.flatMap((s) => s.items.flatMap((i) => [...i.text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!))))]
  return {
    title, sections: result.filter((s) => s.items.length > 0), tables,
    questions: questions.filter((key) => !(key in known)).map((key) => ({ key, text: groupQuestions[key]!, value: data.flags[key] ?? null })),
    values: names.map((name) => ({ name, label: gapLabel(name.replace(/_vj$/, '')) + (name.endsWith('_vj') ? ' (Vorjahr)' : ''), computed: computed[name] ?? null, own: own[name] ?? null })),
    ownTables: tablesUsed.filter((name) => name in ownTables).map((name) => ({ name, ...ownTables[name]!, rows: data.tables[name]?.length ? data.tables[name] : (proposals[name] ?? []) })),
    missing: [...(paper === 'anhang' && r.segments ? segmentGaps(r.segments.plan) : []), ...waiting.map((q) => `Antwort auf „${groupQuestions[q]}“`), ...[...new Set([...shown.flatMap((i) => i.missing), ...tablesUsed.filter((t) => !tables[t]).map((t) => `table.${t}`)])].map(gapLabel)],
  }
}
