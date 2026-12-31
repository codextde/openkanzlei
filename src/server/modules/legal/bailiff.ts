import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import { AppError, type Ctx, zCents, zDate, zId } from '../../module.ts'
import { addOutlay } from './account.ts'
import { desk, matterOf, openMatter, partOf } from './base.ts'
import type { ClaimRow } from './claimData.ts'
import { afterFiling, type Booked, inputOf, laterFee, laterSteps, orderedLater, rowOf, titledClaims } from './enforcements.ts'
import { addNote } from './matters.ts'

const bookCost = (c: Ctx, claimId: number, i: { date: string; text: string; amount: Cents; enforcementId: number | null; step: Booked['step'] }) =>
  c.db.insert('legalClaimEntries', { claimId, kind: 'cost', costKind: 'enforcement', ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
function filedOrder(c: Ctx, id: number, date: string) {
  const row = rowOf(c, id)
  const input = inputOf(row)
  if (input.kind !== 'bailiff') throw new AppError('Das geht nur bei einem Auftrag an den Gerichtsvollzieher.')
  if (row.status !== 'filed') throw new AppError('Dieser Auftrag ist noch nicht verschickt.')
  if (date < row.filedOn!) throw new AppError('Der Tag liegt vor dem Auftrag.', 'date')
  return { row, input }
}

export const bailiffApi = {
  /** The own fee for a step that waited for the seizure to fail, or for the information of others. */
  bookLaterFee: desk('write', { id: zId, step: z.enum(['disclosure', 'inquiry']), date: zDate }, (c, i) => {
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    const { row, input } = filedOrder(c, i.id, i.date)
    const matter = openMatter(c, row.matterId)
    if (!orderedLater(input).includes(i.step)) throw new AppError('Das war nicht beauftragt.')
    if (!afterFiling(c.db, matter, row, input).later.some((x) => x.step === i.step)) throw new AppError('Diese Gebühr ist schon gebucht.')
    const amount = laterFee(c.db, matter, input, i.date)
    if (!amount) throw new AppError('An diesem Tag war nichts mehr offen.', 'date')
    c.db.tx(() => {
      bookCost(c, input.claimIds[0]!, { date: i.date, text: `Anwaltskosten ${laterSteps[i.step]}, Nr. 3309 VV RVG`, amount, enforcementId: row.id, step: i.step })
      addNote(c.db, matter.id, 'note', i.step === 'disclosure' ? 'Pfändung erfolglos, der Gerichtsvollzieher nimmt die Vermögensauskunft ab (§ 807 ZPO).' : 'Der Gerichtsvollzieher holt Auskünfte Dritter ein (§ 802l ZPO).', c.user.id)
      c.audit('book', 'legalEnforcement', row.id, { ...i, amount })
    })
    return { amount }
  }),
  /** The bill of the bailiff, with the order it belongs to or without one. */
  bookBailiffBill: desk('write', { claimId: zId, enforcementId: zId.nullable(), date: zDate, number: z.string().trim().max(40), amount: zCents.positive('Betrag fehlt'), paid: z.boolean(), party: z.string().trim().max(160) }, (c, i) => {
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    const claim = partOf<ClaimRow>(c, 'legalClaims', i.claimId, 'Diese Forderung')
    const matter = matterOf(c, claim.matterId)
    titledClaims(c.db, matter, [claim.id])
    if (i.enforcementId && !filedOrder(c, i.enforcementId, i.date).input.claimIds.includes(claim.id)) throw new AppError('Dieser Auftrag gehört zu einer anderen Forderung.')
    const text = `Gerichtsvollzieher${i.number && `, ${i.number}`}`
    if (c.db.value('SELECT 1 FROM legalClaimEntries WHERE claimId = ? AND date = ? AND text = ? AND amount = ?', [claim.id, i.date, text, i.amount])) throw new AppError('Diese Rechnung ist schon eingetragen.')
    return c.db.tx(() => {
      const id = bookCost(c, claim.id, { date: i.date, text, amount: i.amount, enforcementId: i.enforcementId, step: 'bailiff' })
      if (i.paid) addOutlay(c.db, matter, { date: i.date, direction: 'out', amount: i.amount, party: i.party || 'Gerichtsvollzieher', text }, c.user.id)
      addNote(c.db, matter.id, 'received', `Kostenrechnung ${text}, ${formatEuro(i.amount)}`, c.user.id)
      c.audit('book', 'legalClaim', claim.id, { id, ...i })
      return { id }
    })
  }),
}
