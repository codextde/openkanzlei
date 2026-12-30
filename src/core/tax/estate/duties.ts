import data from '../../../data/steuer/erbschaft.json'
import { addMonths, formatDate, type IsoDate } from '../../dates.ts'
import { allocate, type Cents, formatEuro, percentOf } from '../../money.ts'
import rules from '../../../data/beratung/erbst.json'
import { claimInterest, dayAfterDue } from '../charges.ts'
import { nextWorkday, type Place } from '../deadlines.ts'
import type { EstateResult } from './assess.ts'
import { reviewOf } from './later.ts'
import type { Acquirer, Estate, Later } from './types.ts'

export interface Duty {
  /** Stable, used as the key of the deadline. */
  key: string
  kind: 'notice' | 'return' | 'keep' | 'prior'
  title: string
  law: string
  due: IsoDate | null
  done: IsoDate | null
  text: string
}
const names = (a: { name: string }, n = 0) => a.name || `Erwerber ${n + 1}`

/** § 30 Abs. 1, 3 ErbStG, R E 30: must this person report the acquisition? */
export function mustReport(e: Estate, pieces: EstateResult['acquirers'][number]['pieces']): { needed: boolean; reason: string } {
  if (e.periodic) return { needed: true, reason: 'Die Stiftung muss die Steuer selbst anzeigen und erklären (R E 1.2 Abs. 1 ErbStR).' }
  if (e.kind === 'gift') return e.official ? { needed: false, reason: 'Entfällt, weil die Schenkung von einem deutschen Gericht oder Notar beurkundet ist (§ 30 Abs. 3 Satz 2 ErbStG).' } : { needed: true, reason: 'Auch der Schenker muss anzeigen (§ 30 Abs. 2 ErbStG).' }
  if (!e.official || e.will === 'none') return { needed: true, reason: '' }
  const assets = pieces.map((p) => e.assets.find((a) => a.id === p.asset)).filter((a) => a !== undefined)
  const special = assets.some((a) => ['land', 'farm', 'business', 'shares'].includes(a.kind) || a.place !== 'domestic')
  return special
    ? { needed: true, reason: 'Trotz eröffnetem Testament nötig, weil Grundbesitz, Betriebsvermögen, nicht notierte Anteile oder Auslandsvermögen dazugehören (§ 30 Abs. 3 Satz 1 ErbStG).' }
    : { needed: false, reason: 'Entfällt, weil ein deutsches Gericht, ein Notar oder ein Konsul das Testament oder den Erbvertrag eröffnet hat (§ 30 Abs. 3 Satz 1 ErbStG).' }
}

export function dutiesOf(e: Estate, r: EstateResult, place: Place, later: Later[] = []): Duty[] {
  const duties: Duty[] = []
  const day = (from: IsoDate, months: number) => addMonths(from, months)
  e.acquirers.forEach((a, n) => {
    const own = r.acquirers.find((x) => x.id === a.id)
    if (!own) return
    const who = names(a, n)
    const report = mustReport(e, own.pieces)
    const known = a.knownOn ?? e.date
    duties.push({
      key: `notice:${a.id}`, kind: 'notice', title: `Anzeige des Erwerbs, ${who}`, law: '§ 30 ErbStG', due: report.needed ? nextWorkday(day(known, 3), place) : null, done: a.noticeSent,
      text: [report.reason, report.needed && !a.knownOn ? `Gerechnet ab dem ${formatDate(e.date)}, weil der Tag der Kenntnis fehlt.` : ''].filter(Boolean).join(' '),
    })
    if (own.pieces.some((p) => p.exemptions.some((x) => /Nr\. 4[bc]/.test(x.law ?? '')))) duties.push({ key: `home:${a.id}`, kind: 'keep', title: `Familienheim selbst bewohnen, ${who}`, law: '§ 13 Abs. 1 Nr. 4b, 4c ErbStG', due: day(e.date, 120), done: null, text: 'Bei Auszug oder Verkauf vor diesem Tag fällt die Befreiung rückwirkend weg, außer aus zwingenden Gründen.' })
    own.pieces.filter((p) => p.business).forEach((p, i) => {
      const years = own.relief.keep[i]!
      if (!years) return
      const end = day(e.date, 12 * years)
      const input = p.business!.input
      const pay = input.employees > 5 && input.payroll > 0 ? payroll(input.employees, input.payroll, years) : 0
      if (input.familyPercent) duties.push({ key: `family:${a.id}:${p.asset}`, kind: 'keep', title: `Regeln der Familiengesellschaft beibehalten, ${p.name}, ${who}`, law: '§ 13a Abs. 9 ErbStG', due: day(e.date, 240), done: null, text: 'Ändern sich Entnahmegrenze, Verfügungsbeschränkung oder Abfindung vorher, fällt der Vorwegabschlag rückwirkend weg. Das ist innerhalb eines Monats anzuzeigen.' })
      duties.push({ key: `keep:${a.id}:${p.asset}`, kind: 'keep', title: `Behaltensfrist, ${p.name}, ${who}`, law: '§ 13a Abs. 6 ErbStG', due: end, done: null, text: 'Ein Verkauf, eine Aufgabe oder zu hohe Entnahmen vorher sind innerhalb eines Monats anzuzeigen (§ 13a Abs. 7 ErbStG).' })
      if (pay) duties.push({ key: `payroll:${a.id}:${p.asset}`, kind: 'keep', title: `Lohnsumme, ${p.name}, ${who}`, law: '§ 13a Abs. 3, 7 ErbStG', due: day(end, 6), done: null, text: `Bis ${formatDate(end)} müssen zusammen ${formatEuro(pay)} Löhne erreicht sein, sonst ist das bis zu diesem Tag anzuzeigen.` })
    })
    if (own.remission) duties.push({ key: `need:${a.id}`, kind: 'keep', title: `Weiteres Vermögen anzeigen, ${who}`, law: '§ 28a Abs. 4 Nr. 3, Abs. 5 ErbStG', due: day(e.date, 120), done: null, text: 'Kommt bis zu diesem Tag durch Schenkung oder Erbfall weiteres Vermögen dazu, ist das innerhalb eines Monats anzuzeigen. Der Erlass wird dann neu berechnet.' })
    if (a.foundation === 'family' || e.periodic) duties.push({ key: `periodic:${a.id}`, kind: 'keep', title: `Nächste Ersatzerbschaftsteuer, ${who}`, law: '§ 1 Abs. 1 Nr. 4, § 9 Abs. 1 Nr. 4 ErbStG', due: day(e.date, 360), done: null, text: 'Die Steuer entsteht alle 30 Jahre auf das Vermögen, das die Stiftung an diesem Tag hat.' })
    if (e.kind === 'gift' && !e.periodic) duties.push({ key: `ten:${a.id}`, kind: 'prior', title: `Freibetrag wieder voll, ${who}`, law: '§ 14 ErbStG', due: day(e.date, 120), done: null, text: 'Ab diesem Tag zählt diese Schenkung bei einer neuen nicht mehr mit.' })
  })
  for (const f of e.farms) if ((r.farms[f.id]?.liquidation ?? 0) > 0) duties.push({ key: `farm:${f.id}`, kind: 'keep', title: `${f.name || 'Betrieb'} fortführen`, law: '§ 162 Abs. 3 BewG', due: day(e.date, 180), done: null, text: 'Bei Verkauf oder Aufgabe vorher gilt rückwirkend der Liquidationswert.' })
  if (later.length) for (const l of reviewOf(e, later, place).events) if (l.due) duties.push({ key: `later:${l.id}`, kind: 'notice', title: `Anzeige: ${l.title}`, law: l.law, due: l.due, done: l.notified, text: l.effect || 'Auch dann anzuzeigen, wenn keine Steuer nachzuzahlen ist.' })
  const { asked, due, filed } = e.filing
  duties.unshift({
    key: 'return', kind: 'return', title: e.periodic ? 'Erklärung zur Ersatzerbschaftsteuer' : e.kind === 'death' ? 'Erbschaftsteuererklärung' : 'Schenkungsteuererklärung', law: '§ 31 ErbStG', due: due ? nextWorkday(due, place) : null, done: filed,
    text: !due ? 'Erst abzugeben, wenn das Finanzamt sie verlangt. Die Frist steht im Schreiben und beträgt mindestens einen Monat.' : asked && due < addMonths(asked, 1) ? 'Die gesetzte Frist ist kürzer als ein Monat. Das ist nicht zulässig (§ 31 Abs. 1 Satz 2 ErbStG).' : '',
  })
  return duties
}

function payroll(employees: number, base: Cents, years: number): Cents {
  const rule = years === 7 ? rules.business.payroll.full : rules.business.payroll.regular
  return percentOf(base, rule.sums.find(([to]) => to === null || employees <= to!)![1]!)
}

/** Who tells the tax office without the client, §§ 33, 34 ErbStG with the ErbStDV. */
export function reporters(e: Estate): { who: string; what: string; law: string }[] {
  const has = (...kinds: string[]) => e.assets.filter((a) => kinds.includes(a.kind))
  const list = [...new Set(has('bank', 'securities', 'building').map((a) => a.detail).filter(Boolean))].join(', ')
  const out: { who: string; what: string; law: string }[] = []
  if (e.kind === 'death') {
    out.push({ who: 'Standesamt', what: 'Sterbefall', law: '§ 34 Abs. 2 Nr. 1 ErbStG' })
    if (has('bank', 'securities', 'building').length) out.push({ who: list || 'Banken und Bausparkassen', what: 'Guthaben, Depots und Schließfächer über 5.000 €, innerhalb eines Monats', law: '§ 33 Abs. 1 ErbStG, § 1 ErbStDV' })
    if (has('insurance').length) out.push({ who: 'Versicherung', what: 'vor der Auszahlung an jemand anderen als den Versicherungsnehmer', law: '§ 33 Abs. 3 ErbStG' })
    out.push({ who: 'Nachlassgericht', what: e.will === 'none' ? 'Erbschein, falls beantragt' : 'eröffnetes Testament oder eröffneter Erbvertrag, Erbschein', law: '§ 34 Abs. 2 Nr. 2, 3 ErbStG' })
  } else if (e.official) out.push({ who: 'Notar', what: 'beurkundete Schenkung', law: '§ 34 Abs. 2 Nr. 3 ErbStG' })
  return out
}

export interface Instalment {
  due: IsoDate
  amount: Cents
  interest: Cents
}
/** § 28 Abs. 1 ErbStG: equal yearly amounts, the first a year after the assessment and free of interest, the others with 0.5 % for each full month from then on. */
export function deferralPlan(tax: Cents, a: Pick<Acquirer, 'assessedOn' | 'deferralYears'>, place: Place): { lines: Instalment[]; interest: Cents } | null {
  const years = Math.min(data.deferral.business, Math.floor(a.deferralYears))
  if (!a.assessedOn || years < 1 || tax <= 0) return null
  const dues = allocate(tax, Array<number>(years).fill(1)).map((amount, n) => ({ date: addMonths(a.assessedOn!, 12 * (n + 1)), amount }))
  const later = dues.slice(1)
  const claim = later.length ? claimInterest({ start: dayAfterDue(dues[0]!.date, place), instalments: later, place }) : null
  const lines = dues.map((d, n): Instalment => ({ due: nextWorkday(d.date, place), amount: d.amount, interest: n ? claim!.lines[n - 1]!.cents : 0 }))
  return { lines, interest: claim?.fixed ?? 0 }
}
