import { statementFigures } from '../../../core/costing/consolidation.ts'
import { equityColumns } from '../../../core/costing/groupEquity.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { type Consolidation, consolidate, groupSheet } from './consolidation.ts'
import { type Group, yearEarlier } from './members.ts'
import { assetTotal, type GroupAsset, groupAssets, type GroupDebt, groupDebts } from './groupSchedules.ts'
import { roundingOf, type YearStatements, yearStatements } from './groupStatements.ts'
import type { SegmentPlan } from '../../../core/costing/segments.ts'
import { segmentPlan, segmentsOf, type SegmentYear } from './groupSegments.ts'
import { reportData } from './groupStore.ts'

export interface GroupCheck {
  id: string
  label: string
  ok: boolean
  /** What it means, and what to do when it is not right. */
  detail: string
}
export interface GroupReport {
  group: Group
  end: string
  /** The year before, if it is kept here in full. */
  previousEnd: string | null
  sheet: ReturnType<typeof groupSheet>
  now: YearStatements
  last: YearStatements | null
  figures: Record<string, number>
  before: Record<string, number>
  assets: GroupAsset[]
  debts: { rows: GroupDebt[]; securities: string[] }
  /** Null when the group has no segment report. */
  segments: { plan: SegmentPlan; now: SegmentYear; last: SegmentYear | null } | null
  checks: GroupCheck[]
}

const euro = (cents: number) => `${formatCents(cents)} €`
const same = (id: string, label: string, a: number, b: number, right: string, wrong: string, cents = 0): GroupCheck => ({ id, label, ok: Math.abs(a - b) <= cents, detail: Math.abs(a - b) <= cents ? right : `${euro(a)} gegen ${euro(b)}. ${wrong}` })

function checksOf(r: Omit<GroupReport, 'checks'>): GroupCheck[] {
  const { now, figures: f, before, sheet } = r
  const cash = (id: string) => now.cash.find((x) => x.id === id)!.amount
  const equity = (row: string, column: string) => now.equity.rows.find((x) => x.id === row)!.values[column]!
  const total = assetTotal(r.assets)
  const depreciation = (f['guv.7a'] ?? 0) + (f['guv.12'] ?? 0)
  const unbooked = total.written - sum(Object.values(now.details.written))
  const cents = roundingOf(now.now)
  const open = sheet.checks.filter((c) => Math.abs(c.difference) > cents)
  const unexplained = Object.values(now.equity.unexplained).filter((v) => v !== 0)
  return [
    same('balance', 'Aktiva und Passiva', sheet.balance.aktiva, sheet.balance.passiva, `Beide Seiten ergeben ${euro(sheet.balance.aktiva)}.`, 'Meist fehlt in einem Einzelabschluss eine Buchung.'),
    same('fund', 'Kapitalflussrechnung und Bank', cash('closing'), now.fund.bank + now.fund.overdraft, `Der Finanzmittelfonds von ${euro(cash('closing'))} stimmt mit der Konzernbilanz überein.`, 'Der Finanzmittelfonds stimmt nicht mit der Konzernbilanz überein.'),
    same('equity', 'Eigenkapitalspiegel und Bilanz', equity('closing', 'group'), f['passiva.A'] ?? 0, `Das Eigenkapital von ${euro(f['passiva.A'] ?? 0)} stimmt überein.`, 'Der Eigenkapitalspiegel stimmt nicht mit der Konzernbilanz überein.'),
    same('equityBefore', 'Eigenkapital des Vorjahres', equity('opening', 'group'), before['passiva.A'] ?? 0, `Der Anfangsstand von ${euro(before['passiva.A'] ?? 0)} ist der Endstand des Vorjahres.`, 'Der Anfangsstand weicht vom Vorjahr ab.'),
    same('result', 'Jahresergebnis', cash('result'), f['guv.17'] ?? 0, `Gewinn- und Verlustrechnung, Kapitalflussrechnung und Eigenkapitalspiegel zeigen ${euro(f['guv.17'] ?? 0)}.`, 'Das Ergebnis der Kapitalflussrechnung weicht von der Gewinn- und Verlustrechnung ab.'),
    same('assets', 'Anlagenspiegel und Bilanz', total.bookValue, f['aktiva.A'] ?? 0, `Die Buchwerte von ${euro(total.bookValue)} stimmen überein.`, unbooked > 0 && unbooked === (f['aktiva.A'] ?? 0) - total.bookValue ? `Im Anlagenverzeichnis stehen Abschreibungen von ${euro(unbooked)}, die noch nicht gebucht sind.` : 'Prüfen Sie das Anlagenverzeichnis der Unternehmen und Anpassungen des Vorjahres.', cents),
    same('depreciation', 'Abschreibungen', cash('depreciation'), depreciation, `Kapitalflussrechnung und Gewinn- und Verlustrechnung zeigen ${euro(depreciation)}.`, 'Das ist richtig, wenn es Zuschreibungen gab oder Wertpapiere abgeschrieben wurden.',
      cents),
    ...now.now.problems.map((p) => ({ id: 'method', label: `Einbeziehung von ${p.name}`, ok: false, detail: `${p.text} Ändern Sie Einfluss oder Methode unter „Unternehmen“.` })),
    ...now.now.stories.filter((s) => s.unknown.length).map((s) => ({ id: 'figures', label: `Zahlen von ${s.member.name}`, ok: false, detail: `Für den ${formatDate(s.unknown.at(-1)!)} fehlen Eigenkapital und Ergebnis. Tragen Sie beides unter „Unternehmen“ ein.` })),
    { id: 'mutual', label: 'Abstimmung im Konzern', ok: open.length === 0, detail: open.length ? `${open.length === 1 ? 'Ein Unterschied ist' : `${open.length} Unterschiede sind`} offen, zusammen ${euro(sum(open.map((c) => Math.abs(c.difference))))}. Sie stehen unter „Abstimmung“.` : 'Ansprüche und Schulden der Unternehmen untereinander stimmen überein.' },
    ...(unexplained.length ? [{ id: 'other', label: 'Sonstige Veränderungen im Eigenkapital', ok: false, detail: `${euro(sum(unexplained))} sind aus den Buchungen nicht erklärt. Ordnen Sie den Betrag im Eigenkapitalspiegel einer Zeile zu, wenn Sie den Grund kennen.` }] : []),
    ...(r.segments ? segmentChecks(r.segments.now) : []),
    ...now.acquired.filter((a) => Math.abs(a.booked - a.entered) > 1).map((a) => ({ id: `purchase${a.id}`, label: `Erwerb von ${a.name}`, ok: false, detail: `Die Bücher zeigen am Tag des Erwerbs ein Eigenkapital von ${euro(a.booked)}, eingetragen sind ${euro(a.entered)}. Prüfen Sie den Wert unter „Unternehmen“.` })),
    ...now.cash.filter((x) => !x.sum && /^invest/.test(x.id) && x.amount > cents).map((x) => ({ id: x.id, label: x.label, ok: false, detail: `Die Zeile zeigt eine Einzahlung von ${euro(x.amount)}. Meist ist ein Abgang oder eine Umbuchung nicht als solche gebucht. Sie können den Betrag umgliedern.` })),
  ]
}

function segmentChecks({ steps, open, group }: SegmentYear): GroupCheck[] {
  const gap = (['revenue', 'result', 'assets', 'debts'] as const).map((key) => sum(steps.slice(0, steps.findLastIndex((s) => s.sum && s.values.assets !== null)).map((s) => s.values[key] ?? 0)) - group[key])
  return [
    { id: 'segments', label: 'Segmente und Konzern', ok: gap.every((v) => v === 0), detail: gap.every((v) => v === 0) ? 'Umsatz, Ergebnis, Vermögen und Schulden der Segmente führen über die Überleitung zu den Zahlen des Konzerns.' : `Die Überleitung lässt ${euro(sum(gap.map(Math.abs)))} offen.` },
    ...(open.length ? [{ id: 'segmentOpen', label: 'Unternehmen ohne Segment', ok: false, detail: `${open.join(', ')}. Ordnen Sie jedes Unternehmen im Segmentbericht einem Segment zu.` }] : []),
  ]
}

export function groupReportOf(db: Db, group: Group, end: string): GroupReport {
  const previousEnd = yearEarlier(end)
  const now: Consolidation = consolidate(db, group, end)
  const before = consolidate(db, group, previousEnd)
  const moves = (year: string) => {
    const d = reportData(db, group.id, year)
    return { cash: d.cashMoves, equity: d.equityMoves }
  }
  const statements = yearStatements(db, group, end, moves(end), now, before)
  const hasLast = fiscalYearAt(db, group.parentId, previousEnd) !== null
  const links = new Set(db.all<{ clientId: number; account: string }>('SELECT clientId, account FROM groupLinks WHERE groupId = ?', [group.id]).map((l) => `${l.clientId}:${l.account}`))
  const last = hasLast ? yearStatements(db, group, previousEnd, moves(previousEnd), before) : null
  const plan = segmentPlan(db, group.id)
  const r: Omit<GroupReport, 'checks'> = {
    group, end, previousEnd: hasLast ? previousEnd : null, sheet: groupSheet(db, group, end, now, before), now: statements, last,
    segments: plan.on && plan.segments.length ? { plan, now: segmentsOf(db, statements, plan), last: last && segmentsOf(db, last, plan) } : null,
    figures: statementFigures(now.group), before: statementFigures(before.group), assets: groupAssets(db, statements), debts: groupDebts(db, statements, (id, account) => links.has(`${id}:${account}`)),
  }
  return { ...r, checks: checksOf(r) }
}

/** Rows of the cash flow statement with last year beside them; empty rows are left out. */
export function cashRows(r: GroupReport) {
  return r.now.cash.map((x) => ({ ...x, previous: r.last?.cash.find((y) => y.id === x.id)?.amount ?? 0 })).filter((x) => x.sum || x.amount || x.previous || ['result', 'opening'].includes(x.id))
}
/** Columns that say something, with the totals of both sides. */
export function equityTable(y: YearStatements) {
  const used = equityColumns.filter((c) => c.id === 'result' || y.equity.rows.some((r) => r.values[c.id] !== 0))
  const minority = used.filter((c) => c.side === 'minority')
  const columns: { id: string; label: string; side: 'parent' | 'minority' | 'total'; total?: boolean }[] = [
    ...used.filter((c) => c.side === 'parent').map(({ id, label, side }) => ({ id, label, side })), { id: 'parent', label: 'Summe', side: 'parent', total: true },
    ...(minority.length ? [...minority.map(({ id, label, side }) => ({ id, label, side })), { id: 'minorities', label: 'Summe', side: 'minority' as const, total: true }, { id: 'group', label: 'Eigenkapital des Konzerns', side: 'total' as const, total: true }] : []),
  ]
  const [before, after] = [`Stand am ${formatDate(y.before.end)}`, `Stand am ${formatDate(y.end)}`]
  const rows = y.equity.rows.filter((r) => ['opening', 'closing', 'result'].includes(r.id) || Object.values(r.values).some((v) => v !== 0)).map((r) => ({ ...r, label: r.id === 'opening' ? before : r.id === 'closing' ? after : r.label }))
  return { columns, rows }
}
