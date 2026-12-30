import { addDays } from '../../../core/dates.ts'
import { bankDay } from '../../../core/bank/target.ts'
import { mortgageFee, saleFee } from '../../../core/public/measures.ts'
import { demoIban } from '../../demo.ts'
import { disclose, secure, serve } from './demoCourt.ts'
import { address, bank, type Town } from './demoYear.ts'
import { summon } from './disclosures.ts'
import { caseCost, enforcement, feeBase, handOver, requireCase, ruleOf } from './enforcement.ts'
import { finishErrand, sendErrands } from './errands.ts'
import { finishSale, goodsOf, planSale } from './goods.ts'
import { requestMortgage } from './mortgages.ts'
import { personId } from './orders.ts'
import { receive } from './payments.ts'
import { requireRequest, takeRequests } from './requests.ts'
import { seize } from './seizures.ts'

/** One household is seized at its bank and has to say what it owns; a neighbouring town asks for help with people here. */
export async function enforce(t: Town): Promise<void> {
  const { cashA } = t.by
  const day = (d: string) => `${t.y}-${d}`
  const [handed, seized, asked, sent] = [day('10-20'), day('10-27'), day('11-04'), day('11-12')]
  const debtor = enforcement(cashA, handed)[0]
  if (debtor && seized <= t.end) {
    handOver(cashA, [debtor.reference], handed)
    const holder = { name: 'Volksbank Auental eG', ...address('Kirchplatz 2') }
    const { id } = await seize(cashA, { reference: debtor.reference, kind: 'bank', date: seized, holder, subject: '', fee: caseCost(cashA, debtor.reference, seized).seizure, expense: 411 })
    if (addDays(seized, 3) <= t.end) await serve(t, { id, date: seized, holder })
    // The bank has little: an appointment in the new year.
    if (day('12-02') <= t.end) await summon(cashA, { reference: debtor.reference, date: day('12-02'), office: null, checkedOn: day('12-01'), again: null, day: `${t.y + 1}-01-19`, time: '10:00', place: 'Rathaus Auenrode, Marktplatz 1, Zimmer 4', fee: ruleOf(cashA)!.disclosure.fee! })
  }
  if (sent > t.end) return
  const claim = { ...address('Lindenweg 4'), noticeDate: day('02-10'), due: day('03-15'), remindedOn: day('04-20') }
  const officeId = personId(cashA, null, { name: 'Stadt Hohenau, Stadtkasse', street: 'Rathausplatz 1', zip: '59998', city: 'Hohenau', iban: demoIban('41650001', 700990), email: null }, 'supplier')
  const ids = t.db.tx(() => takeRequests(cashA, { officeId, date: asked, product: '111', rows: [
    { ...claim, theirNr: 'V-208/3', name: 'Rolf Demuth', text: 'Hundesteuer', amount: 9_600, extra: 1_200 }, { ...claim, theirNr: 'V-211/3', name: 'Ines Vorlage', street: 'Am Anger 11', text: 'Abfallgebühren', amount: 21_450, extra: 1_900 },
    { ...claim, theirNr: 'V-214/3', name: 'Hauke Brinkmann', street: 'Am Anger 2', text: 'Gewerbesteuer', amount: 486_000, extra: 43_700 }, { ...claim, theirNr: 'V-215/3', name: 'Bernd Tausend', street: 'Feldstraße 6', text: 'Vergnügungssteuer', amount: 62_000, extra: 5_600 },
  ] }))
  const [visit, paid, land, goods] = ids.map((id) => requireRequest(cashA, id).reference) as [string, string, string, string]
  const [, second] = await sendErrands(cashA, { references: [visit, goods], officer: 'Olaf Demo', date: sent })
  receive(cashA, { date: bankDay(sent), account: bank, amount: 23_350, name: 'Ines Vorlage', text: `Kassenzeichen ${paid}` })
  await disclose(t, land)
  if (day('11-18') <= t.end) await mortgage(t, land, day('11-18'))
  if (day('11-19') <= t.end) await auction(t, second!, goods)
  await secure(t)
}

async function mortgage(t: Town, reference: string, date: string): Promise<void> {
  const { cashA } = t.by
  const { sums } = requireCase(cashA, reference, date)
  const m = await requestMortgage(cashA, { reference, date, office: { name: 'Amtsgericht Hohenau, Grundbuchamt', street: 'Gerichtsweg 3', zip: '59998', city: 'Hohenau' }, plots: [{ register: 'Auenrode', sheet: '0417', number: '2', parcel: 'Flur 5, Flurstück 88', amount: sums.total }], burden: false, confirmed: true, fee: mortgageFee(ruleOf(cashA), feeBase(cashA, sums)) ?? 0 })
  if (`${t.y}-12-09` <= t.end) t.db.update('publicMortgages', m.id, { enteredOn: `${t.y}-12-09`, entry: 'Nr. 4' })
}
/** Two gaming machines: one is sold on the spot, the other waits for the online auction. */
async function auction(t: Town, errandId: number, reference: string): Promise<void> {
  const { cashA } = t.by
  const day = (d: string) => `${t.y}-${d}`
  const officer = 'Olaf Demo'
  await finishErrand(cashA, { id: errandId, result: 'seized', date: day('11-19'), time: '10:20', place: '', present: 'Bernd Tausend', goods: 'Bargeld war nicht vorhanden.', permission: '', km: 2, paid: 0, account: '', fee: caseCost(cashA, reference, day('11-19')).visits.seized, travel: 325, things: [{ name: 'Flipperautomat', value: 90_000, metal: 0, taken: true }, { name: 'Billardtisch', value: 140_000, metal: 0, taken: false }] })
  const [first, second] = t.db.all<{ id: number }>('SELECT id FROM publicGoods WHERE clientId = ? AND reference = ? ORDER BY id', [cashA.clientId, reference]).map((g) => g.id) as [number, number]
  const sold = day('12-04')
  if (sold > t.end) return
  const base = { date: day('11-20'), officer }
  const sale = await planSale(cashA, { ...base, ids: [first], kind: 'onSite', day: sold, time: '14:00', place: 'Bauhof Auenrode, Feldweg 2', reason: null })
  const price = 48_000
  await finishSale(cashA, { id: sale.id, date: sold, prices: goodsOf(cashA, sale.id).map((g) => ({ id: g.id, price, buyer: 'Spielhaus Hohenau GmbH' })), fee: saleFee(ruleOf(cashA), 'onSite', [price], requireCase(cashA, reference, sold).sums.total) ?? 0, expense: 2_800, account: '1899', surplusTo: null })
  await planSale(cashA, { ...base, date: sold, ids: [second], kind: 'online', day: `${t.y + 1}-01-12`, time: '09:00', place: 'www.zoll-auktion.de', reason: null })
}
