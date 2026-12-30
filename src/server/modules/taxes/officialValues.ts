import { formatDate } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { exemptSteps, isUntaxed, type KstResult, ownShare } from '../../../core/tax/kst.ts'
import type { Db } from '../../db.ts'
import { type Client, legalForms } from '../../module.ts'
import { fullName, shareholders } from '../closing/service.ts'
import { fiscalYearsOf } from './books.ts'
import { gewstFigures, kstFigures } from './corporate.ts'
import type { Reader } from './forms/types.ts'
import { shown, type SheetValues } from './officialLines.ts'
import type { ReturnRow } from './store.ts'

const percent = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString('de-DE', { maximumFractionDigits: 4 })} %`
const minus = (amount: Cents): Cents => -amount || 0

function mainForm(db: Db, owner: Client, year: number) {
  const holders = shareholders(db, owner.id, `${year}-12-31`).filter((s) => s.numerator / s.denominator >= 0.01)
  return {
    'main.name': owner.name, 'main.management': owner.city, 'main.seat': owner.city, 'main.legalForm': legalForms[owner.legalForm],
    'main.year': fiscalYearsOf(db, owner.id, year).map((fy) => `${formatDate(fy.start)} bis ${formatDate(fy.end)}`),
    'main.holders': holders.map((s) => [fullName(s), percent(s.numerator, s.denominator), s.since && `seit ${formatDate(s.since)}`].filter(Boolean).join(', ')),
  }
}
/** Amount of a step of the calculation, 0 when it is not there. */
const stepOf = (result: Pick<KstResult, 'steps'>, label: string): Cents => sum(result.steps.filter((s) => s.label === label).map((s) => s.amount))

export function kstValues(db: Db, owner: Client, row: ReturnRow, r: Reader): SheetValues {
  const { input, result, interest: { own: interest, result: limit }, contribution } = kstFigures(db, owner, row.year, row)
  const v = (group: string, field: string) => r.one(group).money(field)
  const notes: string[] = []
  const { controlled, exempt } = input
  if (exempt && isUntaxed(input)) return { notes: ['Befreit, und die Geschäftsbetriebe bleiben unter der Grenze des § 64 Abs. 3 AO: Es genügen der Hauptvordruck KSt 1 und die Anlage Gem. Die Anlagen GK und ZVE entfallen.'], values: mainForm(db, owner, row.year) }
  if (exempt) notes.push('Die Anlage GK gilt nur für die steuerpflichtigen Geschäftsbetriebe. Gemeinnützige geben dazu die Anlage Gem ab.')
  else if (input.ideal !== undefined) notes.push('Mieten, Zinsen und andere Einkünfte außerhalb eines Geschäftsbetriebs gehören bei Vereinen und Stiftungen nicht in die Anlage GK, sondern zu ihrer eigenen Einkunftsart in der Anlage ZVE (§ 8 Abs. 2 KStG).')
  const shares = controlled ? [] : (input.participations ?? [])
  const taxFree = shares.filter((p) => exemptSteps(p).length)
  const of = (kind: string) => sum(taxFree.filter((p) => p.kind === kind).map((p) => p.amount))
  const five = (kind: string) => sum(taxFree.filter((p) => p.kind === kind).map((p) => exemptSteps(p)[1]?.amount ?? 0))
  for (const p of shares) if (!taxFree.includes(p) && p.amount) notes.push(`Dividende ${p.name ?? 'ohne bekannte Beteiligung'}: Unter 10 % ist sie steuerpflichtig. Sie steht schon im Jahresergebnis und bekommt keine eigene Zeile.`)
  if (controlled && input.participations?.length) notes.push('Dividenden und Gewinne aus Anteilen einer Organgesellschaft werden bei der Mutter steuerfrei gestellt, Anlage OT.')
  if (!limit && (interest.expenses || interest.income)) notes.push('Die Anlage Zinsschranke ist nicht nötig: Der Zinssaldo bleibt unter 3 Mio. €.')
  // The account for withheld tax holds both; the surcharge belongs to the line of the surcharge.
  const soli = v('withheld', 'capitalTax') + v('withheld', 'soli') === v('taxes', 'capitalTax') ? v('withheld', 'soli') : 0
  const loss = r.one('loss')
  const members = r.list('member')
  const all = (field: string) => sum(members.map((m) => m.money(field)))
  const used = minus(stepOf(result, 'Verlustvortrag'))
  const forward = v('loss', 'forward')
  const deducted = minus(stepOf(result, 'Abziehbare Zuwendungen'))
  const donated = v('donations', 'amount') + v('donations', 'forward')
  const share = controlled && !controlled.paidByParent ? ownShare(controlled.compensation) : 0
  /** Dividends and gains of a subsidiary are exempt only here (§ 15 Satz 1 Nr. 2 KStG). */
  const gross = (i: number) => sum((input.members?.[i]?.participations ?? []).flatMap(exemptSteps).map((s) => s.amount))
  const attributed = members.map((m, i) => m.money('income') - ownShare(m.money('compensation')) + gross(i))
  const paidOut = v('contribution', 'paidOut')
  const transfer = v('contribution', 'transfer')
  const account = [v('contribution', 'opening'), v('contribution', 'paidIn'), paidOut, transfer].some(Boolean)
  return {
    notes,
    values: {
      ...mainForm(db, owner, row.year),
      'gk.profit': shown(exempt ? exempt.profit : v('result', 'profit') - (input.ideal ?? 0) + v('result', 'taxAdjustments')),
      'gk.investment': v('exempt', 'investment'), 'gk.investmentBack': v('exempt', 'investmentBack'), 'gk.surcharge6b': v('exempt', 'reserveSurcharge'),
      'gk.hiddenDistributions': v('hidden', 'distributions'), 'gk.hiddenContributions': v('hidden', 'contributions'),
      'gk.corporateTax': v('taxes', 'corporateTax'), 'gk.soli': v('taxes', 'soli') + soli, 'gk.capitalTax': v('taxes', 'capitalTax') - soli, 'gk.tradeTax': v('taxes', 'tradeTax'), 'gk.penalties': v('taxes', 'surcharges'),
      'gk.supervisoryBoard': stepOf(result, 'Hälfte der Aufsichtsratsvergütungen'), 'gk.refused': stepOf(result, 'Bewirtung, nicht abziehbarer Teil (30 %)') + v('refused', 'gifts') + v('refused', 'fines') + v('refused', 'other'),
      'gk.donations': v('donations', 'amount'), 'gk.exempt': v('exempt', 'income'),
      'gk.dividends': of('dividend'), 'gk.dividendsFive': five('dividend'), 'gk.gains': of('saleGain'), 'gk.gainsFive': five('saleGain'), 'gk.shareLosses': of('loss'),
      'gk.received': v('receipts', 'received'), 'gk.covered': v('receipts', 'covered'), 'gk.memberCompensation': all('compensation'),
      ...(controlled && { 'gk.transferred': controlled.transferred, 'gk.absorbed': controlled.absorbed, 'gk.compensation': controlled.paidByParent ? 0 : controlled.compensation }),
      'gk.interest': limit && interest.expenses, 'gk.interestDeducted': limit && limit.deducted,
      'gk.income': shown(result.incomeBeforeDonations), 'zve.income': shown(result.incomeBeforeDonations),
      'zve.donations': deducted, 'zve.members': sum(attributed),
      'zve.total': shown(result.totalIncome), 'zve.loss': used, 'zve.back': minus(stepOf(result, 'Verlustrücktrag')), 'zve.allowance': minus(stepOf(result, 'Freibetrag')), 'zve.taxable': shown(result.taxableIncome),
      ...(donated && { 'z.forward': v('donations', 'forward'), 'z.amount': v('donations', 'amount'), 'z.deducted': shown(deducted), 'z.closing': shown(result.donationsForward), 'z.turnover': v('donations', 'turnoverAndWages') }),
      ...((forward || result.lossForward) && { 'v.forward': forward, 'v.lost': result.lossForfeited, 'v.current': controlled ? 0 : Math.max(0, minus(result.totalIncome)), 'v.used': used, 'v.closing': shown(result.lossForward) }),
      'v.bound': v('loss', 'bound'), 'v.boundClosing': result.lossBound, 'v.reserves': v('loss', 'boundReserves'), 'v.ended': loss.flag('boundEnded') ? 'Ja' : null,
      ...(loss.flag('acquired') && { 'v.changedOn': loss.has('changedOn') ? formatDate(loss.text('changedOn')) : null, 'v.percent': loss.has('percent') ? `${loss.number('percent').toLocaleString('de-DE')} %` : null, 'v.continued': loss.text('rescue') === 'continued' ? 'Ja' : null }),
      ...(limit && {
        'zs.forward': v('interestForward', 'interest'), 'zs.expenses': interest.expenses, 'zs.membersExpenses': all('interest'), 'zs.incomeOwn': interest.income, 'zs.membersIncome': all('interestIncome'),
        'zs.exception': r.one('interest').has('exception') ? r.one('interest').group.fields.find((f) => f.id === 'exception')!.options![r.one('interest').text('exception')] : null,
        'zs.deducted': shown(limit.deducted), 'zs.depreciation': interest.depreciation, 'zs.membersDepreciation': all('depreciation'),
        ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`zs.ebitda${n}`, v('interestForward', `ebitda${n}`)])),
      }),
      'wa.capitalTax': v('withheld', 'capitalTax'), 'wa.soli': v('withheld', 'soli'), 'aest.tax': v('withheld', 'foreignTax'),
      ...(controlled && {
        'og.parent': [r.one('control').text('parentName'), r.one('control').text('parentTaxNumber')].filter(Boolean).join(', '), 'og.since': r.one('control').has('since') ? formatDate(r.one('control').text('since')) : null,
        'og.income': shown(result.attributed! + share), 'og.compensation': share, 'og.parentCompensation': controlled.paidByParent ? controlled.compensation : 0, 'og.attributed': shown(result.attributed!),
        'og.interest': interest.expenses, 'og.interestIncome': interest.income, 'og.depreciation': interest.depreciation,
      }),
      'ot.sum': members.length ? shown(sum(attributed)) : null,
      ...(paidOut && { 'f.paidOut': paidOut, 'f.equity': v('contribution', 'equity'), 'f.nominal': v('contribution', 'nominal'), 'f.openingDeduction': v('contribution', 'opening'), 'f.distributable': shown(contribution.distributable) }),
      ...(account && { 'f.transferMore': Math.max(0, minus(transfer)), 'f.transferLess': Math.max(0, transfer), 'f.opening': shown(v('contribution', 'opening')), 'f.paidIn': v('contribution', 'paidIn'), 'f.closing': shown(contribution.closing) }),
    },
    each: {
      member: members.map((m, i) => ({
        title: m.name || 'Tochter',
        values: {
          'ot.member': [m.name, m.text('taxNumber')].filter(Boolean).join(', '), 'ot.income': shown(m.money('income') - ownShare(m.money('compensation'))),
          'ot.gross': gross(i),
          'ot.interest': m.money('interest'), 'ot.interestIncome': m.money('interestIncome'), 'ot.depreciation': m.money('depreciation'),
          'ot.withheld': [m.money('capitalTax'), m.money('soli')].filter(Boolean).map(shown),
        },
      })),
    },
  }
}

export function gewstValues(db: Db, owner: Client, row: ReturnRow, r: Reader): SheetValues {
  const { input } = gewstFigures(db, owner, row.year, row)
  const several = input.municipalities.length > 1
  const direct = ['financing', 'additions', 'reductions'].flatMap((group) => r.one(group).group.fields.map((f) => [`${group}.${f.id}`, f.type === 'number' ? (r.one(group).has(f.id) ? `${r.one(group).number(f.id)} %` : null) : r.one(group).money(f.id)] as const))
  return {
    notes: several ? [] : ['Eine Zerlegung ist nicht nötig: Es gibt nur eine Gemeinde.'],
    values: {
      ...Object.fromEntries(direct),
      'main.name': owner.name, 'main.place': several ? null : [owner.zip, owner.city].filter(Boolean).join(' '), 'main.several': several ? 'Ja' : null,
      profit: shown(input.profit), 'donations.amount': input.donations, 'donations.forward': input.donationsForward, 'donations.turnover': input.donations || input.donationsForward ? input.turnoverAndWages : 0,
      control: input.controlled ? 'Ja' : null, 'loss.forward': input.lossForward, 'loss.bound': r.one('loss').money('bound'),
    },
    each: {
      member: r.list('member').map((m) => ({ title: m.name || 'Tochter', values: { 'member.name': m.name, 'member.income': shown(m.money('income')) } })),
      municipality: several ? input.municipalities.map((m) => ({ title: m.name, values: { 'place.name': m.name, 'place.wages': m.wages, 'place.owners': m.owners ? 'Ja' : null } })) : [],
    },
  }
}
