import { addDays } from '../../../core/dates.ts'
import { servedWithoutProof } from '../../../core/public/service.ts'
import { actArrest, arrestActServed, orderArrest } from './arrests.ts'
import { placeOfClient } from './base.ts'
import { makeCourtFile } from './courtFiles.ts'
import { address, type Town } from './demoYear.ts'
import { finishDisclosure, summon } from './disclosures.ts'
import { ruleOf } from './enforcement.ts'
import { items } from './items.ts'
import { applyLand } from './landCases.ts'
import { proveService, sendService } from './services.ts'

const court = { name: 'Amtsgericht Hohenau', street: 'Gerichtsweg 3', zip: '59998', city: 'Hohenau' }
const documentOf = (t: Town, table: 'publicDisclosures' | 'publicArrests' | 'publicSeizures', id: number) => t.db.value<number>(`SELECT documentId FROM "${table}" WHERE id = ?`, [id])!

/** A summons and a seizure go out and the proofs come back. */
export async function serve(t: Town, seizure: { id: number; date: string; holder: ReturnType<typeof address> & { name: string } }): Promise<void> {
  const id = await sendService(t.by.cashA, { subjectId: documentOf(t, 'publicSeizures', seizure.id), receiver: seizure.holder, way: 'deed', date: seizure.date, reason: null, place: '', note: '' })
  proveService(t.by.cashA, id, addDays(seizure.date, 3))
}
/** The debtor of the neighbouring town has said what he owns; the list waits to go to the central court. */
export async function disclose(t: Town, reference: string): Promise<void> {
  const { cashA } = t.by
  const day = (d: string) => `${t.y}-${d}`
  const [asked, held] = [day('11-12'), day('12-18')]
  const served = servedWithoutProof('registered', asked, placeOfClient(cashA.client))!
  const fee = ruleOf(cashA)!.disclosure.fee!
  const d = await summon(cashA, { reference, date: asked, office: null, checkedOn: asked, again: null, day: held, time: '09:30', place: 'Rathaus Auenrode, Marktplatz 1, Zimmer 4', fee })
  const receiver = { name: 'Hauke Brinkmann', ...address('Am Anger 2') }
  const id = await sendService(cashA, { subjectId: documentOf(t, 'publicDisclosures', d.id), receiver, way: 'registered', date: asked, reason: null, place: '', note: 'RT 4711 0815 3DE' })
  if (served > t.end) return
  proveService(cashA, id, served)
  if (held > t.end) return
  await finishDisclosure(cashA, { id: d.id, result: 'given', date: held, fee, assets: 'Girokonto bei der Volksbank Auental eG, Guthaben 214 €\nWohnhaus Am Anger 2, Grundbuch von Auenrode, Blatt 0417, belastet mit 86.000 €\nLieferwagen, Baujahr 2014, Wert etwa 3.500 €\nKeine Verkäufe an nahestehende Personen, keine Schenkungen' })
  makeCourtFile(cashA, { id: d.id, kind: 'assets', change: null, number: '', identity: { person: true, firstName: 'Hauke', lastName: 'Brinkmann', birthName: '', birthDate: '1971-06-08', birthPlace: 'Hohenau', gender: 1, trade: '', street: 'Am Anger', house: '2', zip: receiver.zip, city: receiver.city, legalForm: '', seat: '', registerCourt: '', registerKind: '', registerNr: '', guarded: false } })
}
/** A business that is about to move abroad, and an auction somebody else runs. */
export async function secure(t: Town): Promise<void> {
  const { cashA } = t.by
  const day = (d: string) => `${t.y}-${d}`
  const [ordered, acted, claimed] = [day('11-24'), day('11-30'), day('12-07')]
  if (ordered <= t.end) {
    const person = { name: 'Partyservice Glanz GmbH', ...address('Gewerbering 9'), iban: null, email: null }
    const a = await orderArrest(cashA, {
      partnerId: null, person, reference: null, date: ordered, by: 'office', court: null, claims: [{ text: `Gewerbesteuer ${t.y - 1}, noch nicht festgesetzt`, due: null, amount: 740_000 }, { text: `Vergnügungssteuer Oktober ${t.y}`, due: day('12-15'), amount: 62_000 }], deposit: 850_000,
      reason: 'Die Gesellschaft hat ihre Halle zum Jahresende gekündigt, das Inventar verkauft und am 20. November ihren Sitz nach Dänemark verlegt. Der Geschäftsführer hat gegenüber dem Steueramt erklärt, dass er in Auenrode nichts mehr zahlen will.',
    })
    const id = await sendService(cashA, { subjectId: documentOf(t, 'publicArrests', a.id), receiver: { name: person.name, ...address('Gewerbering 9') }, way: 'person', date: ordered, reason: null, place: '', note: '' })
    if (day('11-26') <= t.end) proveService(cashA, id, day('11-26'))
    if (acted <= t.end) {
      const act = await actArrest(cashA, { id: a.id, kind: 'bank', date: acted, holder: { name: 'Sparkasse Hohenau', street: 'Rathausplatz 5', zip: '59998', city: 'Hohenau' }, subject: '', fee: 0 })
      if (addDays(acted, 2) <= t.end) arrestActServed(cashA, act.id, addDays(acted, 2))
    }
  }
  if (claimed > t.end) return
  const land = items(cashA, { direction: 'in', day: claimed }).find((i) => /^grundsteuer/i.test(i.text) && i.open > 0 && !i.hold && !i.enforcedOn)
  if (land) await applyLand(cashA, { reference: land.reference, date: claimed, kind: 'claim', joined: false, court, plots: [{ register: 'Auenrode', sheet: '0388', number: '1', parcel: 'Flur 4, Flurstück 61' }], tried: '', courtNr: `12 K 34/${String(t.y).slice(2)}`, seizedOn: day('10-05'), hearingOn: `${t.y + 1}-02-23`, confirmed: false, ranks: [], fee: 0 })
}
