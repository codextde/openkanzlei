import type { IsoDate } from '../../../core/dates.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { PayLine, Slip } from '../../../core/payroll/slip.ts'
import { type FundRates, fundRates, funds } from '../../../core/payroll/tariffData.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { checkJson, jsonText } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { changeEmployee, type Employee, employees } from './service.ts'
import { payrollSettings, type PayrollSettings, type PensionFund } from './settings.ts'

/** Pension funds of the public service a client belongs to. A person is insured with one of them at a time. */

type Funds = Pick<PayrollSettings['publicPay'], 'funds'>
export const fundTitle = (f: PensionFund): string => (f.kind === 'own' ? f.name || 'Zusatzversorgungskasse' : funds[f.kind].name)
/** The fund somebody is insured with. */
export const fundFor = (s: Funds, place: EmployeeRecord['tariff'] | undefined): PensionFund | null =>
  (place?.fund ? (place.fund === true ? s.funds[0] : s.funds.find((f) => f.id === place.fund)) : null) ?? null
export const inTime = (f: PensionFund, from: IsoDate, until: IsoDate = from): boolean => (!f.from || f.from <= from) && (!f.until || f.until >= until)
export function ratesIn(f: PensionFund, month: string): { rates: FundRates; restructuring: number } | null {
  if (f.kind !== 'own') {
    const rates = fundRates(f.kind, month)
    return rates && { rates, restructuring: 0 }
  }
  const rate = [...f.rates].sort((a, b) => a.from.localeCompare(b.from)).findLast((r) => r.from <= month)
  return rate ? { rates: { ...rate, flatMonth: f.flatMonth }, restructuring: rate.restructuring } : null
}

/** Money for a pension fund, not for the Seemannskasse or a fund for sick pay. */
const toFund = (l: PayLine): boolean => Boolean(l.payee?.pooled) && !['8016', '5170', '5180'].includes(l.nr)
/** What a slip owes one fund. Before there could be several, everything went to the first one. */
export const linesTo = (s: Slip, fund: string, usual: string | undefined): PayLine[] => (s.person.kind === 'official' ? [] : s.lines.filter((l) => toFund(l) && (l.payee!.fund?.key ?? usual) === fund))

/** What binds a client to a fund: closed months with it, and the people who are insured there. */
export function fundUse(db: Db, c: Client): Map<string, { paid: boolean; people: number }> {
  const list = payrollSettings(c).publicPay.funds
  const use = new Map(list.map((f) => [f.id, { paid: false, people: 0 }]))
  for (const e of employees(db, c.id)) { const fund = fundFor({ funds: list }, e.tariff); if (fund) use.get(fund.id)!.people += 1 }
  checkJson(db, 'Lohnabrechnung', 'payslips', 'data', 'clientId = $clientId', { clientId: c.id })
  const paid = db.all<{ key: string | null }>(`SELECT DISTINCT json_extract(l.value, '$.payee.fund.key') AS key FROM payslips s, json_each(${jsonText('s.data')}, '$.lines') l WHERE s.clientId = ? AND json_extract(l.value, '$.nr') IN ('1460','5100','5101','5130','5140','5141','5142') AND json_extract(l.value, '$.payee.pooled') = 1`, [c.id])
  for (const { key } of paid) { const fund = use.get(key ?? list[0]?.id ?? ''); if (fund) fund.paid = true }
  return use
}
const store = (db: Db, c: Client, list: PensionFund[]) => {
  const s = payrollSettings(c)
  saveClientSetting(db, c.id, 'payroll', { ...s, publicPay: { ...s.publicPay, funds: list } })
}

/** Adds a fund or changes one. What a closed month was paid to stays the fund it was. */
export function savePensionFund(db: Db, c: Client, fund: PensionFund): void {
  const list = payrollSettings(c).publicPay.funds
  const before = list.find((f) => f.id === fund.id)
  if (before && before.kind !== fund.kind && fundUse(db, c).get(fund.id)!.paid) throw new AppError(`Mit „${fundTitle(before)}“ sind schon Monate festgeschrieben. Legen Sie die andere Kasse dazu an und stellen Sie die Mitarbeiter von einem Tag an um.`, 'kind')
  if (fund.kind === 'own' && !fund.name) throw new AppError('Bitte die Kasse benennen.', 'name')
  if (fund.from && fund.until && fund.from > fund.until) throw new AppError('Das Ende liegt vor dem Beginn.', 'until')
  if (new Set(fund.rates.map((r) => r.from)).size !== fund.rates.length) throw new AppError('Zwei Sätze gelten ab demselben Monat.', 'rates')
  const same = list.find((f) => f.id !== fund.id && fundTitle(f) === fundTitle(fund) && f.member.replace(/\s/g, '') === fund.member.replace(/\s/g, ''))
  if (same) throw new AppError('Diese Kasse gibt es mit derselben Nummer schon. Zwei Konten einer Kasse unterscheiden sich in der Mitglieds- oder Kontonummer.', 'member')
  store(db, c, before ? list.map((f) => (f.id === fund.id ? fund : f)) : [...list, fund])
}

/** The next free id; ids are never used twice as long as something points to them. */
export function newFundId(c: Client): string {
  const used = payrollSettings(c).publicPay.funds.map((f) => Number(f.id.slice(1)) || 0)
  return `k${Math.max(0, ...used) + 1}`
}

export function removePensionFund(db: Db, c: Client, id: string): void {
  const list = payrollSettings(c).publicPay.funds
  const fund = list.find((f) => f.id === id)
  if (!fund) throw new AppError('Diese Zusatzversorgungskasse gibt es bei diesem Mandanten nicht.', undefined, 404)
  if (fundUse(db, c).get(id)!.paid) throw new AppError(`Mit „${fundTitle(fund)}“ sind schon Monate festgeschrieben. Tragen Sie unter „Gilt bis“ den letzten Tag ein.`)
  // With a single fund „insured“ stands for it, and for the next one that is entered.
  const chosen = db.value("SELECT 1 FROM employeeChanges WHERE clientId = $clientId AND (json_extract(patch, '$.tariff.fund') = $id OR ($usual AND json_type(patch, '$.tariff.fund') = 'true')) LIMIT 1", { clientId: c.id, id, usual: list.length > 1 && list[0] === fund ? 1 : 0 })
  if (chosen) throw new AppError(`Bei „${fundTitle(fund)}“ sind oder waren Mitarbeiter versichert. Bitte zuerst dort eine andere Kasse wählen.`)
  store(db, c, list.filter((f) => f !== fund))
}

/** Everybody who is insured with a fund on a day belongs to another one from this day on. */
export function moveToFund(db: Db, c: Client, o: { from: string; to: string; day: IsoDate; userId: number | null }): Employee[] {
  const { publicPay } = payrollSettings(c)
  const target = publicPay.funds.find((f) => f.id === o.to)
  if (!target || o.from === o.to) throw new AppError('Bitte die neue Kasse wählen.', 'to')
  if (!inTime(target, o.day)) throw new AppError(`„${fundTitle(target)}“ gilt an diesem Tag nicht.`, 'day')
  const people = employees(db, c.id, { who: 'active', date: o.day }).filter((e) => (!e.end || e.end >= o.day) && fundFor(publicPay, e.tariff)?.id === o.from)
  db.tx(() => {
    for (const e of people) {
      changeEmployee(db, c.id, e.id, { tariff: { ...e.tariff!, fund: o.to } }, { validFrom: e.start > o.day ? e.start : o.day, note: `Zusatzversorgung: ${fundTitle(target)}`, userId: o.userId })
      // Later changes of the place carry the fund with them.
      for (const row of db.all<{ id: number; patch: string }>("SELECT id, patch FROM employeeChanges WHERE employeeId = ? AND validFrom > ? AND json_type(patch, '$.tariff') = 'object'", [e.id, o.day])) {
        const patch = JSON.parse(row.patch) as Partial<EmployeeRecord>
        if (fundFor(publicPay, patch.tariff)?.id === o.from) db.update('employeeChanges', row.id, { patch: JSON.stringify({ ...patch, tariff: { ...patch.tariff!, fund: o.to } }) })
      }
    }
  })
  return people
}
