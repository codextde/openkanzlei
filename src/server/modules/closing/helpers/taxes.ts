import { z } from 'zod'
import { boardLimit, deferredRate, distributable, legalReserve } from '../../../../core/closing/appropriation.ts'
import { entityOf, hasSizes, phrase } from '../../../../core/closing/entity.ts'
import { year } from '../../../../core/dates.ts'
import { type Cents, formatEuro, percentOf, sum } from '../../../../core/money.ts'
import { corporateTaxRate } from '../../../../core/tax/kst.ts'
import { corporations, type LegalForm, zCents, zDate } from '../../../module.ts'
import { balances } from '../../ledger/service.ts'
import { accountOf, legalGroup } from '../../reports/data.ts'
import { distributionTax, taxesOfFiscalYear } from '../../taxes/service.ts'
import { publicityDuty } from '../publicity.ts'
import { sizeView } from '../size.ts'
import { closingAccount } from './accounts.ts'
import { balanceWithout, type Draft, type Helper, type HelperScope, type Step, yearBalances } from './frame.ts'

/** Tax accounts whose amounts are credited against the corporation tax. */
const withheldOn = (s: HelperScope, name: RegExp) =>
  sum([...balances(s.db, s.client.id, s.fy).values()].filter((b) => name.test(accountOf(s.chart, b.account).name)).map((b) => b.balance))

/** Corporation tax, surcharge and trade tax of the year. Both are added back in their own base, so one pass is exact. */
export const taxProvision: Helper<Record<string, never>> = {
  title: 'Steuerrückstellungen', law: '§ 249 Abs. 1, § 275 Abs. 2 Nr. 14 HGB', applies: (c) => c.profitMethod === 'bilanz' && c.legalForm !== 'freiberufler' && c.legalForm !== 'partg', input: z.object({}),
  plan(s) {
    const a = (key: Parameters<typeof closingAccount>[2]) => closingAccount(s.client, s.chart, key)
    const steps: Step[] = []
    const notes: string[] = []
    const drafts: Draft[] = []
    /** Tax of the year minus what the books show as paid: provision, or claim when too much was paid. */
    const settle = (key: string, name: string, tax: Cents, expense: string, provision: string, claim: string) => {
      const paid = balanceWithout(s, 'taxes', expense)
      const rest = tax - paid
      steps.push({ label: name, amount: tax }, { label: 'schon gebucht', amount: -paid }, { label: rest < 0 ? 'Erstattung' : 'Rückstellung', amount: Math.abs(rest), strong: true })
      drafts.push(rest < 0 ? { key, debit: claim, credit: expense, amount: -rest, text: `${name} ${s.fy.name}, Erstattung` } : { key, debit: expense, credit: provision, amount: rest, text: `${name} ${s.fy.name}, Rückstellung` })
    }
    const { gewst: trade, kst: corporate } = taxesOfFiscalYear(s.db, s.client.id, s.fy)
    if (trade) {
      steps.push({ label: 'Gewerbeertrag', amount: trade.taxableIncome })
      settle('gewst', 'Gewerbesteuer', trade.tax, a('tradeTax'), a('tradeTaxProvision'), a('tradeTaxClaim'))
      notes.push(...trade.warnings)
    } else if (s.client.tradeTaxRate === null) notes.push('Ohne Hebesatz in den Stammdaten lässt sich die Gewerbesteuer nicht rechnen.')
    if (corporate) {
      const [capitalTax, capitalSoli] = [withheldOn(s, /^Kapitalertragsteuer/), withheldOn(s, /^Anrechenbarer Solidarität/)]
      steps.push({ label: 'Zu versteuerndes Einkommen', amount: corporate.taxableIncome })
      if (capitalTax) steps.push({ label: 'Einbehaltene Kapitalertragsteuer wird angerechnet', amount: capitalTax })
      settle('kst', 'Körperschaftsteuer', corporate.corporateTax - capitalTax, a('corporateTax'), a('corporateTaxProvision'), a('corporateTaxClaim'))
      settle('soli', 'Solidaritätszuschlag', corporate.soli - capitalSoli, a('soli'), a('corporateTaxProvision'), a('corporateTaxClaim'))
      notes.push(...corporate.warnings)
    }
    return { steps, drafts, notes }
  },
}

const zDeferred = z.object({
  /** Year in which most differences reverse; the tax rate of that year counts. */
  reversal: z.number().int().min(2020).max(2060).nullable().default(null),
  /** Losses expected to be used within five years (§ 274 Abs. 1 Satz 4 HGB). */
  lossCorporate: zCents.nonnegative().default(0), lossTrade: zCents.nonnegative().default(0),
  /** Show a surplus of deferred tax assets; that is a choice (§ 274 Abs. 1 Satz 2 HGB). */
  showAsset: z.boolean().default(false),
  /** Small companies are free of it (§ 274a Nr. 4 HGB) and may do it anyway. */
  voluntary: z.boolean().default(false),
})
export const deferredTax: Helper<z.output<typeof zDeferred>> = {
  title: 'Latente Steuern', law: '§ 274 HGB', applies: (c) => c.profitMethod === 'bilanz' && legalGroup(c) !== 'einzel', input: zDeferred,
  plan(s, i) {
    const corporation = corporations.includes(s.client.legalForm)
    const reversal = i.reversal ?? year(s.fy.end) + 1
    const rate = deferredRate(corporateTaxRate(reversal), s.client.tradeTaxRate ?? 0, corporation)
    const hgb = yearBalances(s, 'hgb')
    const tax = yearBalances(s, 'tax')
    const own = new Set((['deferredTaxAsset', 'deferredTaxLiability'] as const).map((k) => closingAccount(s.client, s.chart, k)))
    const steps: Step[] = []
    let difference = 0
    for (const nr of [...new Set([...hgb.keys(), ...tax.keys()])].sort()) {
      const account = accountOf(s.chart, nr)
      if (own.has(nr) || !account.hgb || account.hgb.startsWith('guv.') || account.hgb.startsWith('passiva.A.')) continue
      const delta = (hgb.get(nr)?.balance ?? 0) - (tax.get(nr)?.balance ?? 0)
      if (!delta) continue
      steps.push({ label: `${account.name}: Handelsbilanz über Steuerbilanz`, amount: delta })
      difference += delta
    }
    const losses = percentOf(i.lossCorporate, corporation ? corporateTaxRate(reversal) * 1.055 : 0) + percentOf(i.lossTrade, (s.client.tradeTaxRate ?? 0) * 0.035)
    // Positive: tax will be higher later, a liability.
    const net = percentOf(difference, rate) - losses
    steps.push({ label: `Steuersatz bei Umkehr ${reversal}: ${rate.toLocaleString('de-DE', { maximumFractionDigits: 3 })} %`, amount: percentOf(difference, rate) }, ...(losses ? [{ label: 'Nutzbare Verlustvorträge', amount: -losses }] : []), { label: net >= 0 ? 'Passive latente Steuern' : 'Aktive latente Steuern', amount: Math.abs(net), strong: true })
    const [asset, liability] = [closingAccount(s.client, s.chart, 'deferredTaxAsset'), closingAccount(s.client, s.chart, 'deferredTaxLiability')]
    // § 274 HGB binds those with a size class, and the small ones are free of it; § 5 Abs. 1 PublG adds the very large others.
    const sized = hasSizes(entityOf(s.client))
    const exempt = !i.voluntary && !publicityDuty(s.db, s.client, s.fy) && (!sized || ['kleinst', 'klein'].includes(sizeView(s.db, s.client, s.fy).size))
    const target = { asset: !exempt && net < 0 && i.showAsset ? -net : 0, liability: exempt ? 0 : Math.max(0, net) }
    return {
      steps,
      drafts: [
        { key: 'liability', debit: closingAccount(s.client, s.chart, 'deferredTaxExpense'), credit: liability, amount: target.liability + balanceWithout(s, 'deferredTax', liability), book: 'hgb', text: 'Passive latente Steuern' },
        { key: 'asset', debit: asset, credit: closingAccount(s.client, s.chart, 'deferredTaxIncome'), amount: target.asset - balanceWithout(s, 'deferredTax', asset), book: 'hgb', text: 'Aktive latente Steuern' },
      ],
      notes: exempt ? [`${sized ? 'In der kleinen Klasse entfällt die Abgrenzung (§ 274a Nr. 4 HGB).' : 'Für diese Rechtsform ist die Abgrenzung freiwillig (§ 274 HGB).'} Eine Rückstellung nach § 249 HGB kann trotzdem nötig sein.`] : net < 0 && !i.showAsset ? ['Der Aktivüberhang wird nicht ausgewiesen (Wahlrecht).'] : [],
    }
  },
}

/** Whose decision the result is; read on 29 December 2026. Clubs, foundations and businesses of a town have no owners who could be paid out. */
const appropriationLaw: Partial<Record<LegalForm, string>> = {
  gmbh: '§ 268 Abs. 1 HGB, §§ 29, 46 Nr. 1 GmbHG', ug: '§ 268 Abs. 1 HGB, §§ 5a, 29, 46 Nr. 1 GmbHG', ag: '§ 268 Abs. 1 HGB, §§ 58, 150, 174 AktG', eg: '§ 268 Abs. 1 HGB, §§ 7, 19, 20, 48 GenG',
}
const zAppropriation = z.object({
  /** Legal reserve of UG and AG when the accounts are prepared. */
  legalReserve: z.boolean().default(true),
  /** Into the legal reserve of a cooperative, as its articles say (§ 7 Nr. 2 GenG). */
  toLegal: zCents.nonnegative().default(0),
  /** Into other revenue reserves. */
  toReserve: zCents.nonnegative().default(0),
  distributions: z.array(z.object({ date: zDate, amount: zCents.positive(), kind: z.enum(['previous', 'advance']) })).max(12).default([]),
})
export const appropriation: Helper<z.output<typeof zAppropriation>> = {
  title: 'Ergebnisverwendung', law: (c) => appropriationLaw[c.legalForm] ?? 'nach der Satzung', applies: (c) => c.profitMethod === 'bilanz' && corporations.includes(c.legalForm), input: zAppropriation,
  plan(s, i) {
    const e = entityOf(s.client)
    const a = (key: Parameters<typeof closingAccount>[2]) => closingAccount(s.client, s.chart, key)
    const list = [...yearBalances(s)].map(([nr, b]) => ({ ...b, hgb: accountOf(s.chart, nr).hgb ?? '' }))
    const profit = -sum(list.filter((b) => b.hgb.startsWith('guv.') && !b.hgb.startsWith('guv.verwendung')).map((b) => b.balance))
    const planned = (e.owners ? i.distributions : []).map((d) => ({ ...d, ...distributionTax(s.db, s.client.id, d) }))
    // What the tax module has booked already is part of the carried profit.
    const previous = planned.filter((d) => d.kind === 'previous' && !d.booked)
    const carriedAll = -(balanceWithout(s, 'appropriation', a('profitCarried')) + balanceWithout(s, 'appropriation', a('lossCarried')))
    const carried = carriedAll - sum(previous.map((d) => d.amount))
    const capital = -sum(list.filter((b) => b.hgb === 'passiva.A.I').map((b) => b.balance))
    const reserves = -sum(list.filter((b) => ['passiva.A.III.1', 'passiva.A.II'].includes(b.hgb)).map((b) => b.opening))
    const basis = { legalForm: s.client.legalForm, profit, carried, shareCapital: capital, reserves }
    const reserve = e.form === 'eg' ? i.toLegal : i.legalReserve ? legalReserve(basis) : 0
    const most = distributable(basis) - (e.form === 'eg' ? reserve : 0)
    const steps: Step[] = [{ label: 'Jahresergebnis', amount: profit }, { label: carried < 0 ? 'Verlustvortrag' : 'Gewinnvortrag', amount: carried }]
    const notes: string[] = []
    if (legalReserve(basis)) steps.push({ label: s.client.legalForm === 'ug' ? 'Gesetzliche Rücklage, ein Viertel (§ 5a Abs. 3 GmbHG)' : 'Gesetzliche Rücklage (§ 150 Abs. 2 AktG)', amount: legalReserve(basis) })
    if (e.form === 'eg') {
      if (reserve) steps.push({ label: 'Gesetzliche Rücklage laut Satzung', amount: reserve })
      else if (profit > 0) notes.push('Wie viel in die gesetzliche Rücklage gehört, steht in der Satzung (§ 7 Nr. 2 GenG).')
    }
    steps.push({ label: e.owners ? 'Höchstens auszuschütten' : 'Verfügbares Ergebnis', amount: most, strong: true })
    const drafts: Draft[] = []
    planned.forEach((d, index) => {
      if (d.date < s.fy.start || d.date > s.fy.end) notes.push(`Der Beschluss vom ${d.date.split('-').reverse().join('.')} liegt nicht im Wirtschaftsjahr.`)
      const from = d.kind === 'previous' ? a('profitCarried') : a('paidOut')
      steps.push({ label: `${d.kind === 'previous' ? 'Ausschüttung' : 'Vorabausschüttung'} vom ${d.date.split('-').reverse().join('.')}`, amount: d.amount }, { label: 'Kapitalertragsteuer, Soli und Kirchensteuer', amount: d.tax }, { label: phrase(e, 'Auszahlung an {owners.akk}'), amount: d.net, text: d.booked ? 'schon gebucht' : undefined })
      if (d.booked) return
      const inYear = d.date >= s.fy.start && d.date <= s.fy.end ? d.date : s.fy.end
      drafts.push(
        { key: `pay:${index}`, debit: from, credit: a('payoutLiability'), amount: d.net, date: inYear, text: 'Ausschüttung laut Beschluss' },
        { key: `tax:${index}`, debit: from, credit: a('capitalTaxLiability'), amount: d.tax, date: inYear, text: 'Kapitalertragsteuer auf Ausschüttung' },
      )
    })
    const advance = sum(planned.filter((d) => d.kind === 'advance').map((d) => d.amount))
    drafts.push({ key: 'legal', debit: a('legalReserveIn'), credit: a('legalReserve'), amount: reserve, text: 'Einstellung in die gesetzliche Rücklage' }, { key: 'reserve', debit: a('reserveIn'), credit: a('reserve'), amount: i.toReserve, text: phrase(e, 'Einstellung in andere {reserves}') })
    if (reserve + i.toReserve + advance > 0) {
      if (carried > 0) drafts.push({ key: 'carried', debit: a('profitCarried'), credit: a('profitUsed'), amount: carried, text: 'Gewinnvortrag in die Ergebnisverwendung' })
      if (carried < 0) drafts.push({ key: 'carried', debit: a('lossUsed'), credit: a('lossCarried'), amount: -carried, text: 'Verlustvortrag in die Ergebnisverwendung' })
    }
    if (advance && e.form === 'ag') notes.push('Einen Abschlag gibt es erst nach dem Ende des Geschäftsjahrs und nur, wenn die Satzung ihn erlaubt (§ 59 AktG).')
    if (advance && e.form === 'eg') notes.push('Der Gewinn wird erst mit der Feststellung des Jahresabschlusses verteilt (§ 19 Abs. 1 GenG).')
    if (e.form === 'ag' && i.toReserve > boardLimit(basis)) notes.push(`Vorstand und Aufsichtsrat dürfen höchstens ${formatEuro(boardLimit(basis))} einstellen, wenn die Satzung nichts anderes sagt (§ 58 Abs. 2 AktG).`)
    const left = most - i.toReserve - advance
    if (left < 0) notes.push(`${e.owners ? 'Rücklagen und Ausschüttung' : 'Die Rücklagen'} übersteigen das verfügbare Ergebnis um ${formatEuro(-left)}.`)
    if (sum(previous.map((d) => d.amount)) > Math.max(0, carriedAll)) notes.push('Die Ausschüttung für das Vorjahr ist höher als der Gewinnvortrag.')
    if (planned.some((d) => !d.saved)) notes.push('Kirchensteuer ist enthalten, wenn sie bei der letzten Ausschüttung einbehalten wurde. Anmeldung und Bescheinigungen entstehen unter Steuern, Ausschüttungen.')
    return { steps, drafts, notes }
  },
}
