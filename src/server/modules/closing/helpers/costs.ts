import { z } from 'zod'
import { privateCar } from '../../../../core/closing/privateUse.ts'
import { refusedEntertainment } from '../../../../core/closing/ebilanz/corrections.ts'
import { year } from '../../../../core/dates.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import { accruedInterest, loanPlan } from '../../../../core/assets/loan.ts'
import { corporations, zCents, zDate } from '../../../module.ts'
import { loadLoans } from '../../assets/loans.ts'
import { balances } from '../../ledger/service.ts'
import { accountOf, previousYear } from '../../reports/data.ts'
import { closingAccount } from './accounts.ts'
import { balanceWithout, bookedDrafts, type Draft, type Helper, type HelperScope, type Step } from './frame.ts'

const zCar = z.object({
  name: z.string().trim().min(2, 'Bezeichnung fehlt').max(80), acquired: zDate, listPrice: zCents.positive(), drive: z.enum(['normal', 'electric', 'hybrid']).default('normal'), months: z.number().int().min(1).max(12).default(12),
  commuteKm: z.number().min(0).max(500).default(0), commuteDays: z.number().int().min(0).max(31).nullable().default(null), method: z.enum(['percent', 'logbook']).default('percent'),
  kmTotal: z.number().min(0).default(0), kmPrivate: z.number().min(0).default(0), kmCommute: z.number().min(0).default(0), costs: zCents.nonnegative().default(0), depreciation: zCents.nonnegative().default(0), costsWithVat: zCents.nonnegative().default(0),
})
const zCars = z.object({ cars: z.array(zCar).max(20).default([]) })

/** Car costs in the books, as a help for the cost cap and the logbook. */
export const carCosts = (s: HelperScope) =>
  sum([...balances(s.db, s.client.id, s.fy).values()].filter((b) => ['kfz', 'kfzkosten'].includes(accountOf(s.chart, b.account).bwa ?? '')).map((b) => b.balance))

export const privateUse: Helper<z.output<typeof zCars>> = {
  title: 'Private Kfz-Nutzung', law: '§ 6 Abs. 1 Nr. 4 EStG', applies: (c) => !corporations.includes(c.legalForm) && c.legalForm !== 'privat', input: zCars,
  plan(s, { cars }) {
    const a = (key: Parameters<typeof closingAccount>[2]) => closingAccount(s.client, s.chart, key)
    const vatRate = s.client.vatMethod === 'none' ? 0 : 19
    const steps: Step[] = []
    const notes: string[] = []
    const results = cars.map((c) => {
      const r = privateCar({ ...c, km: { total: c.kmTotal, private: c.kmPrivate, commute: c.kmCommute }, costsWithVat: vatRate ? c.costsWithVat : 0, vatRate }, c.acquired, year(s.fy.end))
      steps.push(
        { label: c.name, strong: true },
        ...(c.method === 'percent' ? [{ label: 'Listenpreis, angesetzt', amount: r.basis }, { label: `1 % für ${c.months} Monate${r.capped ? ', begrenzt auf die Kosten' : ''}`, amount: r.withdrawal }] : [{ label: 'Privater Anteil laut Fahrtenbuch', amount: r.withdrawal }]),
        ...(r.vat ? [{ label: `Umsatzsteuer auf ${formatEuro(r.vatBase)}`, amount: r.vat }] : []),
        ...(r.commuteRefused ? [{ label: 'Fahrten zum Betrieb, nicht abziehbar', amount: r.commuteRefused }] : []),
      )
      notes.push(...r.notes.map((n) => `${c.name}: ${n}`))
      return r
    })
    const of = (f: (r: (typeof results)[number]) => number) => sum(results.map(f))
    const [base, vat, withdrawal, commute] = [of((r) => r.vatBase), of((r) => r.vat), of((r) => r.withdrawal), of((r) => r.commuteRefused)]
    // What was booked month by month counts already.
    const booked = { vat: -balanceWithout(s, 'privateUse', a('carVat')), free: -balanceWithout(s, 'privateUse', a('carFree')) }
    if (booked.vat || booked.free) steps.push({ label: 'Schon während des Jahres gebucht', amount: booked.vat + booked.free })
    const vatPart = base - booked.vat
    const drafts: Draft[] = cars.length
      ? [
          { key: 'vat', debit: a('privateUse'), credit: a('carVat'), amount: vatPart + (base ? Math.round((vat * vatPart) / base) : 0), vat: vatRate > 0, text: 'Private Kfz-Nutzung 19 % USt' },
          { key: 'free', debit: a('privateUse'), credit: a('carFree'), amount: withdrawal - base - booked.free, text: 'Private Kfz-Nutzung ohne USt' },
          { key: 'commute', debit: a('commuteRefused'), credit: a('commuteContra'), amount: commute - balanceWithout(s, 'privateUse', a('commuteRefused')), text: 'Fahrten Wohnung-Betrieb, nicht abziehbar' },
        ]
      : []
    return { steps, drafts, notes }
  },
}

export const entertainment: Helper<Record<string, never>> = {
  title: 'Nicht abzugsfähige Bewirtung', law: '§ 4 Abs. 5 Satz 1 Nr. 2 EStG', applies: () => true, input: z.object({}),
  plan(s) {
    const [full, refused] = [closingAccount(s.client, s.chart, 'entertainment'), closingAccount(s.client, s.chart, 'entertainmentRefused')]
    const [costs, moved] = [balanceWithout(s, 'entertainment', full), balanceWithout(s, 'entertainment', refused)]
    const target = refusedEntertainment([{ name: 'Bewirtungskosten', hgb: 'guv.8', amount: costs }, { name: 'Nicht abzugsfähige Bewirtungskosten', hgb: 'guv.8', amount: moved }])
    return {
      steps: costs + moved ? [{ label: 'Bewirtungskosten insgesamt', amount: costs + moved }, { label: 'davon 30 % nicht abzugsfähig', amount: target }, ...(moved ? [{ label: 'schon umgebucht', amount: moved }] : [])] : [],
      drafts: [{ key: 'share', debit: refused, credit: full, amount: target - moved, text: 'Bewirtung, nicht abzugsfähiger Teil 30 %' }], notes: [],
    }
  },
}

/** Interest up to the last day that is paid only next year; last year's accrual is taken back at the same time. */
export const interest: Helper<Record<string, never>> = {
  title: 'Zinsabgrenzung der Darlehen', law: '§ 252 Abs. 1 Nr. 5 HGB', applies: (c) => c.profitMethod === 'bilanz', input: z.object({}),
  plan(s) {
    const before = previousYear(s.db, s.fy)
    const booked = new Map(before ? bookedTotals(s, before.id) : [])
    const liability = closingAccount(s.client, s.chart, 'interestLiability')
    const steps: Step[] = []
    const drafts = loadLoans(s.db, s.client.id).map((l): Draft => {
      const accrued = accruedInterest(l.terms, loanPlan(l.terms), s.fy.end)
      const last = booked.get(String(l.id)) ?? 0
      if (accrued || last) steps.push({ label: `${l.name}: Zinsen bis zum Stichtag`, amount: accrued }, ...(last ? [{ label: `${l.name}: Abgrenzung des Vorjahres`, amount: -last }] : []))
      return { key: String(l.id), debit: l.interestAccount, credit: liability, amount: accrued - last, text: `Zinsabgrenzung ${l.name}` }
    })
    return { steps, drafts, notes: [] }
  },
}
/** Interest accrued at the end of a year: its own entry plus what that year took over. */
function bookedTotals(s: HelperScope, yearId: number): [string, number][] {
  const fy = { ...s.fy, id: yearId }
  const row = s.db.one<{ start: string; end: string }>('SELECT start, "end" FROM fiscalYears WHERE id = ?', [yearId])!
  const older = previousYear(s.db, { ...fy, ...row })
  const totals = new Map<string, number>(older ? bookedTotals(s, older.id) : [])
  for (const b of bookedDrafts(s.db, fy, 'interest')) totals.set(b.key, (totals.get(b.key) ?? 0) + b.amount)
  return [...totals]
}
