import { formatDate } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import type { GroupRule } from '../../../core/public/groupDuty.ts'
import { type BodyView, groupYear, ruleOf } from './bodies.ts'
import type { Books } from './base.ts'
import type { GroupAccounts } from './groupAccounts.ts'
import { adjustmentsOf } from './groupBooks.ts'

export interface TextBlock {
  id: string
  title: string
  text: string
  /** Changed by somebody. */
  own: boolean
  /** Still has a gap in square brackets. */
  gap: boolean
}
type Draft = [id: string, title: string, text: string | (string | false | null | undefined)[]]

const euro = (cents: number) => `${formatCents(cents)} €`
export const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`)
export const hasGap = (text: string): boolean => /\[[^\]]+\]/.test(text)
/** Texts of the program, with what somebody has written instead. */
export function blocks(own: Record<string, string>, drafts: Draft[]): TextBlock[] {
  return drafts.map(([id, title, draft]) => {
    const text = own[id] ?? (typeof draft === 'string' ? draft : draft.filter(Boolean).join('\n\n'))
    return { id, title, text, own: id in own, gap: hasGap(text) }
  })
}
const trend = (now: number, before: number | undefined) => (before === undefined ? '' : now === before ? ', unverändert zum Vorjahr' : `, ${euro(Math.abs(now - before))} ${now > before ? 'mehr' : 'weniger'} als im Vorjahr`)

/** The rows that explain most of a side, with their change. */
function mainRows(r: GroupAccounts, side: 'a' | 'p' | 'r', skip: string[] = []): string {
  const rows = r.rows.filter((x) => x.side === side && !skip.includes(x.key) && !r.layout.lines.some((l) => l.parent === x.key) && r.layout.lines.find((l) => l.key === x.key)?.kind !== 'sum' && x.group !== 0)
  return rows.toSorted((x, y) => Math.abs(y.group) - Math.abs(x.group)).slice(0, 6).map((x) => `${x.label}: ${euro(x.group)}${r.previousEnd ? trend(x.group, x.previous) : ''}.`).join('\n')
}

function circle(r: GroupAccounts, views: BodyView[]): (string | false)[] {
  const by = (method: string) => views.filter((v) => v.method === method && v.member && v.member.acquired <= r.end).map((v) => `${v.name} (${percent(v.part)})`)
  const [full, joint, equity, cost] = ['full', 'proportional', 'equity', 'cost'].map(by) as [string[], string[], string[], string[]]
  const left = views.filter((v) => v.outside || !v.bodyId)
  const reasons = views.filter((v) => v.method && v.member?.reason).map((v) => `${v.name}: ${v.member!.reason}`)
  const joined = views.filter((v) => v.method && v.member && v.member.acquired.slice(0, 4) === String(r.year)).map((v) => v.name)
  return [
    `Neben ${r.b.client.name} gehören ${full.length ? `als voll einbezogene Aufgabenträger ${list(full)}` : 'keine voll einbezogenen Aufgabenträger'} zum Konsolidierungskreis.`,
    joint.length > 0 && `Quotal einbezogen: ${list(joint)}.`, equity.length > 0 && `Mit dem fortgeschriebenen anteiligen Eigenkapital (at equity) angesetzt: ${list(equity)}.`, cost.length > 0 && `Mit den Anschaffungskosten angesetzt, weil die Kommune keinen maßgeblichen Einfluss hat oder die Beteiligung für die Lage von untergeordneter Bedeutung ist: ${list(cost)}.`,
    left.length > 0 && `Nicht einbezogen: ${left.map((v) => `${v.name} (${percent(v.part)})${v.outside ? `, ${v.outside}` : ''}`).join('; ')}.`,
    joined.length > 0 && `Im Berichtsjahr neu einbezogen: ${list(joined)}. Die Zahlen des Vorjahres sind deshalb nur eingeschränkt vergleichbar.`, reasons.length > 0 && reasons.join('\n'),
  ]
}
function methodsText(r: GroupAccounts, rule: GroupRule): (string | false)[] {
  const { capital, associates, interim } = r.now
  const goodwill = sum(capital.map((c) => c.goodwill))
  const years = [...new Set(r.now.companies.flatMap((c) => (c.member && c.member.goodwillYears ? [c.member.goodwillYears] : [])))]
  const negative = r.figures['p:x.negative'] ?? 0
  return [
    'Die Kapitalkonsolidierung folgt der Erwerbsmethode (§ 301 HGB). Zum Zeitpunkt der ersten Einbeziehung ist der Wert der Anteile mit dem anteiligen neu bewerteten Eigenkapital verrechnet. Aufgedeckte stille Reserven werden über ihre Restnutzungsdauer abgeschrieben.',
    goodwill > 0 && (rule.goodwill ? `Danach verbleibende aktive Unterschiedsbeträge von zusammen ${euro(goodwill)} stehen als Geschäfts- oder Firmenwert im immateriellen Vermögen${years.length ? ` und werden über ${years.map((n) => n.toLocaleString('de-DE')).join(' bis ')} Jahre abgeschrieben` : ''}.` : `Danach verbleibende aktive Unterschiedsbeträge von zusammen ${euro(goodwill)} stehen als Geschäfts- oder Firmenwert im immateriellen Vermögen und werden nach dem Landesrecht nicht planmäßig abgeschrieben.`),
    negative > 0 && `Passive Unterschiedsbeträge von ${euro(negative)} stehen in einem eigenen Posten hinter dem Eigenkapital.`,
    `Anteile anderer Gesellschafter am Eigenkapital (${euro(r.figures[r.layout.minority]!)}) und am Ergebnis (${euro(r.figures['r:x.minority']!)}) sind gesondert ausgewiesen.`,
    associates.length > 0 && `Assoziierte Aufgabenträger stehen mit dem anteiligen Eigenkapital in der Gesamtbilanz (§ 312 HGB): ${associates.map((a) => a.name).join(', ')}.`,
    'Forderungen und Verbindlichkeiten sowie Aufwendungen und Erträge zwischen der Kommune und den voll einbezogenen Aufgabenträgern sind verrechnet (§§ 303, 305 HGB).',
    interim !== 0 ? `Zwischenergebnisse aus Lieferungen untereinander sind herausgerechnet (§ 304 HGB), zusammen ${euro(interim)}.` : 'Wesentliche Zwischenergebnisse aus Lieferungen untereinander gab es nicht.',
  ]
}
function valuationText(r: GroupAccounts): (string | false)[] {
  const names = new Map(r.now.companies.map((c) => [c.id, c.name]))
  const label = (key: string) => r.layout.lines.find((l) => l.key === key)?.label ?? key
  const made = adjustmentsOf(r.b, r.group.id).filter((v) => v.day <= r.end)
  const moved = r.bodies.filter((b) => Object.keys(b.rows).length).map((b) => b.name)
  return [
    `Die Abschlüsse der voll einbezogenen Aufgabenträger sind in die Posten nach ${r.b.profile.law} übergeleitet und nach den Regeln der Kommune angesetzt und bewertet.`,
    made.length > 0 ? `Dafür angepasst:\n${made.map((v) => `${names.get(v.bodyId) ?? ''}: ${v.text}, ${euro(v.amount)} (${label(v.debit)} an ${label(v.credit)})${v.years ? `, über ${v.years.toLocaleString('de-DE')} Jahre fortgeschrieben` : ''}.`).join('\n')}` : 'Wesentliche Abweichungen, die anzupassen gewesen wären, gab es nicht.',
    moved.length > 0 && `Abweichend von der üblichen Zuordnung ausgewiesene Posten gibt es bei ${list(moved)}.`,
  ]
}

/** Notes to the group accounts. */
export function notesOf(r: GroupAccounts, views: BodyView[]): TextBlock[] {
  const rule = ruleOf(r.b)
  const cash = (id: string) => r.cash.find((x) => x.id === id)!.amount
  const guarantees = views.filter((v) => v.year.guarantee)
  const long = r.debts.find((d) => d.level === 0)?.more ?? 0
  return blocks(groupYear(r.b, r.year).texts, [
    ['notes.base', 'Grundlagen', [`${r.b.client.name} stellt den ${rule.name} zum ${formatDate(r.end)} nach ${rule.law || '[Rechtsgrundlage]'} auf. Er fasst den Jahresabschluss der Kommune mit denen ihrer Aufgabenträger so zusammen, als wären sie eine Einheit.`, r.now.companies.some((c) => c.fy && c.fy.end !== r.end) && `Abweichende Stichtage: ${r.now.companies.filter((c) => c.fy && c.fy.end !== r.end).map((c) => `${c.name} (${formatDate(c.fy!.end)})`).join(', ')}.`, 'Alle Beträge sind in Euro angegeben.']],
    ['notes.circle', 'Konsolidierungskreis', circle(r, views)],
    ['notes.methods', 'Konsolidierungsmethoden', methodsText(r, rule)],
    ['notes.values', 'Bilanzierung und Bewertung', valuationText(r)],
    ['notes.sheet', 'Erläuterungen zur Gesamtbilanz', [`Vermögen:\n${mainRows(r, 'a')}`, `Kapital und Schulden:\n${mainRows(r, 'p')}`, long > 0 && `Verbindlichkeiten von ${euro(long)} haben eine Restlaufzeit von mehr als fünf Jahren.`]],
    ['notes.result', 'Erläuterungen zur Gesamtergebnisrechnung', mainRows(r, 'r', ['r:x.town'])],
    ['notes.cash', 'Kapitalflussrechnung', `Die Kapitalflussrechnung folgt dem Deutschen Rechnungslegungsstandard Nr. 21, der Zahlungsstrom aus laufender Geschäftstätigkeit ist indirekt ermittelt. Der Finanzmittelfonds umfasst die liquiden Mittel und jederzeit fällige Kontokorrentkredite. Er hat sich von ${euro(cash('opening'))} auf ${euro(cash('closing'))} verändert.`],
    ['notes.guarantees', 'Bürgschaften und Haftungsverhältnisse', guarantees.length ? guarantees.map((v) => `${v.name}: ${euro(v.year.guarantee)}${v.year.texts.guarantee ? `, ${v.year.texts.guarantee}` : ''}.`).join('\n') : 'Bürgschaften für Aufgabenträger bestehen nach den Angaben zu den Aufgabenträgern nicht.'],
    ['notes.other', 'Weitere Angaben', '[Vorgänge von besonderer Bedeutung nach dem Stichtag, Mitglieder der Verwaltungsleitung und des Rates mit den Angaben, die das Landesrecht verlangt]'],
  ])
}

/** Report on the situation of the town with its bodies. */
export function reportOf(r: GroupAccounts, views: BodyView[]): TextBlock[] {
  const { figures: f, layout } = r
  const p = r.previousEnd ? r.previous : null
  const total = (x: Record<string, number>) => sum(layout.lines.filter((l) => l.side === 'a' && !l.parent).map((l) => x[l.key]!))
  const debts = `p:${r.b.profile.places.debts}`
  const cash = (id: string) => r.cash.find((x) => x.id === id)!.amount
  const quota = (x: Record<string, number>) => (total(x) ? (x[layout.equity]! / total(x)) * 100 : 0)
  return blocks(groupYear(r.b, r.year).texts, [
    ['report.task', 'Überblick', [`${r.b.client.name} erfüllt ihre Aufgaben selbst und mit ${views.length} ${views.length === 1 ? 'Aufgabenträger' : 'Aufgabenträgern'}.`, ...views.filter((v) => v.texts.purpose).map((v) => `${v.name}: ${v.texts.purpose}`)]],
    ['report.assets', 'Vermögens- und Schuldenlage', [`Die Gesamtbilanz schließt mit ${euro(total(f))}${p ? trend(total(f), total(p)) : ''}. Das Eigenkapital beträgt ${euro(f[layout.equity]!)}${p ? trend(f[layout.equity]!, p[layout.equity]) : ''}, das sind ${percent(quota(f))} der Bilanzsumme${p ? ` nach ${percent(quota(p))} im Vorjahr` : ''}.`, `Die Verbindlichkeiten betragen ${euro(f[debts]!)}${p ? trend(f[debts]!, p[debts]) : ''}.`]],
    ['report.result', 'Ertragslage', [`Das Gesamtergebnis beträgt ${euro(f[layout.total]!)}${p ? trend(f[layout.total]!, p[layout.total]) : ''}. Davon entfallen ${euro(f['r:x.minority']!)} auf andere Gesellschafter.`, `Beiträge zum Ergebnis vor der Verrechnung untereinander:\n${r.now.companies.map((c, i) => `${c.name}: ${euro(r.rows.find((x) => x.key === layout.total)?.companies[i] ?? 0)}.`).join('\n')}`]],
    ['report.cash', 'Finanzlage', `Aus laufender Geschäftstätigkeit flossen ${euro(cash('operating'))} zu, die Investitionstätigkeit ergab ${euro(cash('investing'))} und die Finanzierungstätigkeit ${euro(cash('financing'))}. Der Finanzmittelfonds beträgt am Jahresende ${euro(cash('closing'))}.`],
    ['report.events', 'Vorgänge nach dem Stichtag', '[Vorgänge von besonderer Bedeutung, die nach dem Stichtag eingetreten sind, oder die Aussage, dass es keine gab]'],
    ['report.outlook', 'Chancen, Risiken und Ausblick', [...views.filter((v) => v.year.texts.outlook).map((v) => `${v.name}: ${v.year.texts.outlook}`), '[Einschätzung der Verwaltungsleitung: wesentliche Chancen und Risiken der künftigen Entwicklung mit den zugrunde liegenden Annahmen]']],
  ])
}

/** Opening chapters of the report on holdings. */
export function holdingsTexts(b: Books, year: number, end: string, views: BodyView[], changes: string[]): TextBlock[] {
  const rule = ruleOf(b)
  return blocks(groupYear(b, year).texts, [
    ['holdings.allowed', 'Wirtschaftliche Betätigung der Kommune', `Eine Kommune darf Unternehmen gründen, übernehmen oder sich an ihnen beteiligen, wenn die Gemeindeordnung es zulässt: Es braucht einen öffentlichen Zweck, die Betätigung muss nach Art und Umfang zur Leistungsfähigkeit der Kommune passen, und der Einfluss der Kommune muss gesichert sein. Dieser Bericht zeigt für jede Beteiligung, welchen Zweck sie erfüllt und wie sie wirtschaftlich steht.`],
    ['holdings.base', 'Grundlage und Inhalt des Berichts', [`${b.client.name} legt diesen Bericht nach ${rule.holdings.law || '[Rechtsgrundlage]'} vor. Er beruht auf den Jahresabschlüssen der Aufgabenträger zum ${formatDate(end)}.`, `Er umfasst ${views.length} ${views.length === 1 ? 'Beteiligung' : 'Beteiligungen'}${rule.holdings.from ? ` ab ${rule.holdings.from} % der Anteile` : ''}.`]],
    ['holdings.changes', `Änderungen im Jahr ${year}`, changes.length ? changes.join('\n') : `Im Jahr ${year} gab es keine Änderungen bei den Beteiligungen der Kommune.`],
  ])
}

/** What still keeps the group accounts from being final. */
export function openPoints(r: GroupAccounts, texts: TextBlock[]): string[] {
  return [...r.checks.filter((c) => !c.ok && c.hard).map((c) => c.label), ...texts.filter((t) => t.gap).map((t) => t.title)]
}
