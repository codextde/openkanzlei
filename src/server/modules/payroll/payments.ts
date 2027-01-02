import { formatMonth, localDay, today } from '../../../core/dates.ts'
import { ibanProblem } from '../../../core/bank/iban.ts'
import { insurerOf, statementName } from '../../../core/payroll/pension.ts'
import { payrollAccounts } from '../../../core/payroll/posting.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { payeeKey, type PayLine, type Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { addPayments, type PaymentInput } from '../bank/service.ts'
import { statements, wageTaxReturnOf } from './authorities.ts'
import { isPublic } from '../public/base.ts'
import { payAccount } from './booking.ts'
import { atCashOffice, orderPayments } from './cashOffice.ts'
import { fundPayments } from './construction.ts'
import { getRun, nextMonth, payDate, type Result, type RunRow, storedRun } from './run.ts'
import { payrollSettings } from './settings.ts'

export interface PlannedPayment {
  group: 'net' | 'plan' | 'claim' | 'social' | 'tax'
  name: string
  iban: string | null
  amount: number
  text: string
  date: string
  ref: string
  /** Why it does not go into the payment list. */
  problem: string | null
  /** Paid another way: cash, or collected by the receiver. */
  other: string | null
  /** Already in the payment list, or paid without it. */
  done: boolean
  /** Paid without the payment list, on this day. */
  paidOn: string | null
  /** Handed to the cash office of a municipality. */
  cash?: 'waiting' | 'paid'
  /** Account the money was put on when it is not the usual one (VWL). */
  account?: string
  /** One sum for all people: where the single amounts go. */
  payee?: string
}

type Plan = Omit<PlannedPayment, 'done' | 'paidOn' | 'cash'>

/** Civil servants are paid in advance (§ 3 Abs. 4 BBesG and the laws of the states): on the last bank day before the month, or at once when the run comes later. */
function inAdvance(run: RunRow): string {
  const early = payDate(nextMonth(run.month, -1), 0)
  const done = localDay(run.lockedAt) ?? today()
  return early >= done ? early : done < run.payDate ? done : run.payDate
}
/** Net pay and everything kept back for others, corrections included. */
function people(db: Db, results: Result[], run: RunRow, client: Client): Plan[] {
  const label = formatMonth(run.month)
  const list: Plan[] = []
  const byPerson = new Map<number, Result[]>()
  const pooled = new Map<string, Plan>()
  const settings = payrollSettings(client)
  for (const r of results) byPerson.set(r.employeeId, [...(byPerson.get(r.employeeId) ?? []), r])
  for (const [employeeId, rows] of byPerson) {
    const now = rows.at(-1)!.slip.person
    const name = now.accountHolder || fullName(now)
    const net = rows.reduce((n, r) => n + Math.max(0, r.slip.payout) - Math.max(0, r.before?.payout ?? 0), 0)
    if (net !== 0) {
      list.push({
        group: 'net', name, iban: now.iban, amount: net, text: `${now.kind === 'official' ? 'Bezüge' : 'Lohn/Gehalt'} ${label}`, date: now.kind === 'official' ? inAdvance(run) : run.payDate, ref: `payroll:${run.id}:net:${employeeId}`,
        other: now.payBy === 'cash' ? 'Barauszahlung' : net < 0 ? 'Überzahlung, bitte mit dem Mitarbeiter klären' : null, problem: now.payBy === 'cash' || net < 0 ? null : ibanProblem(now.iban),
      })
    }
    const lines = new Map<string, { line: PayLine; amount: number }>()
    const add = (s: Slip, sign: 1 | -1) => {
      for (const l of s.lines) {
        if (!l.payee) continue
        const known = lines.get(payeeKey(l.payee))
        if (known) known.amount += sign * l.amount
        else lines.set(payeeKey(l.payee), { line: l, amount: sign * l.amount })
      }
    }
    for (const r of rows) {
      add(r.slip, 1)
      if (r.before) add(r.before, -1)
    }
    // What comes back is counted apart: the places of the payments stay as they were.
    let [n, back] = [0, 0]
    for (const { line, amount } of lines.values()) {
      if (amount === 0 && !line.payee!.pooled) continue
      const claim = line.claimId !== undefined
      const { name: payee, iban, reference } = line.payee!
      if (line.payee!.pooled) {
        const key = payeeKey(line.payee!)
        const sea = line.nr === '8016' || line.nr === '5170'
        const to = iban ?? (sea ? settings.insurers['98094032']?.iban || null : null)
        const known = pooled.get(key) ?? { group: 'plan', name: payee, payee: key, iban: to, amount: 0, account: payAccount(db, client, payrollAccounts[client.chart].claims), text: [reference, sea ? `Betriebsnummer ${settings.companyNumber} Seemannskasse` : line.nr === '5160' ? 'Versorgungsumlage' : line.nr === '5180' ? 'Umlagen U1 und U2' : 'Zusatzversorgung', label].filter(Boolean).join(' '), date: run.payDate, ref: `payroll:${run.id}:fund:${pooled.size + 1}`, other: null, problem: ibanProblem(to) }
        pooled.set(key, { ...known, amount: known.amount + amount })
        continue
      }
      list.push({ group: claim ? 'claim' : 'plan', name: payee, iban, amount, account: payAccount(db, client, line.kind === 'employer' ? payrollAccounts[client.chart].claims : line.accounts[client.chart]), text: [reference, claim ? `Pfändung ${now.lastName}` : fullName(now), label].filter(Boolean).join(' '), date: run.payDate, ref: `payroll:${run.id}:to:${employeeId}:${amount < 0 ? `back${++back}` : ++n}`, other: null, problem: ibanProblem(iban) })
    }
  }
  return [...list, ...[...pooled.values()].filter((p) => p.amount !== 0)].map((p) => (p.amount > 0 || p.other ? p : { ...p, other: 'Guthaben, bitte zurückfordern oder mit der nächsten Zahlung verrechnen', problem: null }))
}

/** Contributions of a month for each insurer; they fall due before the wages are final. */
function social(db: Db, client: Client, month: string): Plan[] {
  const settings = payrollSettings(client)
  return statements(db, client, month).filter((s) => s.total > 0).map((s) => {
    const account = settings.insurers[insurerOf(s.insurer)]
    return {
      group: 'social', name: statementName(s.insurer), iban: account?.iban || null, amount: s.total, text: `${s.payer ? `Zahlstellennummer ${settings.payerNumber}` : `Betriebsnummer ${settings.companyNumber}`} Beiträge ${formatMonth(month)}`, date: s.dates.pay, ref: `payroll:${client.id}:sv:${month}:${s.insurer}`,
      other: account?.debit ? 'Zieht die Krankenkasse per Lastschrift ein' : null, problem: account?.debit ? null : ibanProblem(account?.iban),
    }
  })
}
const withState = (db: Db, client: Client, list: Plan[]): PlannedPayment[] => {
  const known = new Set(db.all<{ ref: string }>("SELECT ref FROM bankPayments WHERE clientId = ? AND ref LIKE 'payroll:%'", [client.id]).map((r) => r.ref))
  const paid = new Map(db.all<{ ref: string; date: string }>('SELECT ref, date FROM payPaid WHERE clientId = ?', [client.id]).map((r) => [r.ref, r.date]))
  const cash = atCashOffice(db, client)
  return list.map((p) => ({ ...p, done: known.has(p.ref) || paid.has(p.ref) || cash.has(p.ref), paidOn: paid.get(p.ref) ?? null, cash: cash.get(p.ref) }))
}
export const socialPayments = (db: Db, client: Client, month: string): PlannedPayment[] => withState(db, client, social(db, client, month))

/** All payments a locked run leads to. Contributions and wage tax belong to the month, whatever run they come from. */
export function plannedPayments(db: Db, client: Client, runId: number): PlannedPayment[] {
  const run = getRun(db, client.id, runId)
  if (run.status !== 'locked') return []
  const settings = payrollSettings(client)
  const results = storedRun(db, run)
  const list = people(db, results, run, client)
  list.push(...social(db, client, run.month))
  list.push(...fundPayments(db, client, run, results).map((p): Plan => ({ ...p, group: 'plan', account: payAccount(db, client, payrollAccounts[client.chart].fund), problem: p.other ? null : ibanProblem(p.iban) })))
  const tax = wageTaxReturnOf(db, client, run.month)
  if (tax.complete && tax.total > 0) {
    list.push({
      group: 'tax', name: 'Finanzamt', iban: settings.taxAccount.iban || null, amount: tax.total, text: `Steuernummer ${client.taxNumber ?? ''} Lohnsteuer ${tax.label}`.replace('  ', ' '), date: tax.due, ref: `payroll:${client.id}:lst:${tax.period}`,
      other: settings.taxAccount.debit ? 'Zieht das Finanzamt per Lastschrift ein' : null, problem: settings.taxAccount.debit ? null : ibanProblem(settings.taxAccount.iban),
    })
  }
  return withState(db, client, list)
}

const purposes = { net: 'salary', plan: 'other', claim: 'other', social: 'social', tax: 'tax' } as const satisfies Record<PlannedPayment['group'], PaymentInput['purpose']>

/** Hands the payments to the client's payment list, or to the cash office of a municipality; there they are released and exported. */
export function handOver(db: Db, client: Client, runId: number | null, all: PlannedPayment[], refs: string[], userId: number | null): { added: number; total: number } {
  const wanted = new Set(refs)
  const list = all.filter((p) => wanted.has(p.ref) && !p.done && !p.other)
  const broken = list.find((p) => p.problem)
  if (broken) throw new AppError(`${broken.name}: ${broken.problem}`)
  if (list.length === 0) throw new AppError('Es ist nichts mehr zu übergeben.')
  const result = { added: list.length, total: list.reduce((n, p) => n + p.amount, 0) }
  if (isPublic(client)) {
    orderPayments(db, client, runId, list, userId)
    return result
  }
  // Insurers of pension plans and creditors are paid from the account the wage posting put the money on.
  addPayments(db, client.id, list.map((p): PaymentInput => ({ kind: 'transfer', purpose: purposes[p.group], name: p.name, iban: p.iban!, amount: p.amount, text: p.text.slice(0, 140), date: p.date, ref: p.ref, ...(purposes[p.group] === 'other' ? { account: p.account } : {}) })), userId)
  return result
}

/** The client pays in the own online banking: nothing of it goes into the payment list any more. */
export function markPaid(db: Db, client: Client, all: PlannedPayment[], refs: string[], date: string | null, userId: number | null): number {
  const list = all.filter((p) => refs.includes(p.ref) && (date ? !p.done : p.paidOn))
  if (list.length === 0) throw new AppError('Bei diesen Zahlungen gibt es nichts zu vermerken.')
  for (const p of list) {
    if (date) db.run('INSERT INTO payPaid (clientId, ref, date, userId) VALUES (?, ?, ?, ?)', [client.id, p.ref, date, userId])
    else db.run('DELETE FROM payPaid WHERE clientId = ? AND ref = ?', [client.id, p.ref])
  }
  return list.length
}
