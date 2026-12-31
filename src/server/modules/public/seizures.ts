import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { ibanProblem } from '../../../core/bank/iban.ts'
import { body, type Books, nextNumber, placeOfClient, requireOfficer, stored } from './base.ts'
import { charge, fileLetter, forAct, requireCase } from './enforcement.ts'
import { debtorLetter, holderLetter, liftLetter } from './seizureLetters.ts'

export const zHolder = z.object({ name: z.string().trim().min(2, 'Bitte nennen Sie Bank, Arbeitgeber oder wer sonst zahlen soll.').max(120), street: z.string().trim().min(2, 'Die Anschrift fehlt.').max(100), zip: z.string().trim().min(4, 'Die Postleitzahl fehlt.').max(10), city: z.string().trim().min(2, 'Der Ort fehlt.').max(80) })
export const zDeclaration = { date: zDate, accepted: z.boolean(), amount: zCents.min(0).nullable().default(null), note: z.string().trim().max(1000).default('') }
export interface SeizureRow {
  id: number
  nr: number
  reference: string
  partnerId: number
  kind: 'bank' | 'wage' | 'other'
  date: string
  holder: z.output<typeof zHolder>
  /** Account, personnel number, or the claim itself. */
  subject: string
  amount: number
  fee: number
  expense: number
  servedOn: string | null
  declaration: z.output<z.ZodObject<typeof zDeclaration>> | null
  liftedOn: string | null
  liftReason: string | null
  documentId: number | null
  copyId: number | null
  liftId: number | null
}
const read = (r: SeizureRow): SeizureRow => ({ ...r, holder: stored(zHolder, r.holder, { name: '', street: '', zip: '', city: '' }), declaration: stored(z.object(zDeclaration).nullable(), r.declaration, null) })
function requireSeizure(b: Books, id: number): SeizureRow {
  const row = b.db.one<SeizureRow>('SELECT * FROM publicSeizures WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Pfändung gibt es nicht.')
  if (row.liftedOn) throw new AppError('Diese Pfändung ist schon aufgehoben.')
  return read(row)
}
const answerBy = (b: Books, servedOn: string): string => nextWorkday(addDays(servedOn, 14), placeOfClient(b.client))

const zSeizure = { reference: z.string(), kind: z.enum(['bank', 'wage', 'other']), date: zDate, holder: zHolder, subject: z.string().trim().max(300).default(''), fee: zCents.min(0), expense: zCents.min(0).default(0) }
/** Seizes what somebody owes the debtor: the letter to the holder and the one to the debtor. */
export async function seize(b: Books, i: z.output<z.ZodObject<typeof zSeizure>>): Promise<SeizureRow> {
  if (i.kind === 'other' && i.subject.length < 5) throw new AppError('Bitte beschreiben Sie den Anspruch, den Sie pfänden.', 'subject')
  if (i.kind === 'bank' && i.subject && ibanProblem(i.subject)) throw new AppError('Diese IBAN stimmt nicht.', 'subject')
  const id = b.db.tx(() => {
    forAct(b, i.reference, i.date)
    const nr = nextNumber(b, 'publicSeizures')
    charge(b, i.reference, `Pfändungsgebühr Verfügung ${nr}`, i.fee, i.date)
    charge(b, i.reference, `Auslagen Verfügung ${nr}`, i.expense, i.date)
    const { partnerId, sums } = requireCase(b, i.reference, i.date)
    return b.db.insert('publicSeizures', { clientId: b.clientId, nr, reference: i.reference, partnerId, kind: i.kind, date: i.date, holder: JSON.stringify(i.holder), subject: i.subject, amount: sums.total, fee: i.fee, expense: i.expense, createdBy: b.userId })
  })
  const s = requireSeizure(b, id)
  const file = { reference: s.reference, date: s.date, partnerId: s.partnerId, amount: s.amount }
  b.db.update('publicSeizures', id, {
    documentId: fileLetter(b, await holderLetter(b, s), { ...file, name: `Pfändungsverfügung ${s.nr}`, title: `Pfändungs- und Einziehungsverfügung ${s.nr}, ${s.holder.name}` }),
    copyId: fileLetter(b, await debtorLetter(b, s), { ...file, name: `Pfändungsverfügung ${s.nr} Mitteilung`, title: `Mitteilung zur Pfändung ${s.nr}, ${formatReference(s.reference)}` }),
  })
  return s
}
export function seizureServed(b: Books, id: number, servedOn: string): void {
  const s = requireSeizure(b, id)
  if (servedOn < s.date || servedOn > today()) throw new AppError(`Die Zustellung liegt zwischen dem ${formatDate(s.date)} und heute.`, 'servedOn')
  b.db.update('publicSeizures', id, { servedOn })
}

export const seizuresApi = {
  seizures: body('bank:read', { reference: z.string().optional() }, (c, i) => {
    const rows = c.db.all<SeizureRow & { name: string }>('SELECT s.*, p.name FROM publicSeizures s JOIN partners p ON p.id = s.partnerId WHERE s.clientId = $c AND ($r IS NULL OR s.reference = $r) ORDER BY s.liftedOn IS NOT NULL, s.nr DESC LIMIT 1000', { c: c.clientId, r: i.reference })
    return rows.map((r) => ({ ...read(r), name: r.name, open: r.liftedOn ? 0 : requireCase(c, r.reference).sums.total, answerBy: r.servedOn && !r.declaration ? answerBy(c, r.servedOn) : null }))
  }),
  seize: body('bank:write', zSeizure, async (c, i) => {
    requireOfficer(c, 'cash')
    const s = await seize(c, i)
    c.audit('create', 'publicSeizure', s.id, i)
    return { id: s.id, nr: s.nr }
  }),
  /** The seizure works from the day the holder has it. */
  serveSeizure: body('bank:write', { id: zId, servedOn: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    seizureServed(c, i.id, i.servedOn)
    c.audit('serve', 'publicSeizure', i.id, i)
    return { answerBy: answerBy(c, i.servedOn) }
  }),
  declareSeizure: body('bank:write', { id: zId, ...zDeclaration }, (c, { id, ...i }) => {
    requireOfficer(c, 'cash')
    const s = requireSeizure(c, id)
    if (!s.servedOn || i.date < s.servedOn) throw new AppError('Die Erklärung kommt nach der Zustellung. Bitte tragen Sie zuerst ein, wann die Verfügung zugestellt wurde.', 'date')
    c.db.update('publicSeizures', id, { declaration: JSON.stringify(i) })
    c.audit('declare', 'publicSeizure', id, i)
    return true
  }),
  liftSeizure: body('bank:write', { id: zId, date: zDate, reason: z.string().trim().min(3, 'Bitte nennen Sie den Grund.').max(300) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const s = requireSeizure(c, i.id)
    if (i.date < s.date) throw new AppError('Die Aufhebung liegt vor der Pfändung.', 'date')
    const bytes = await liftLetter(c, { ...s, liftedOn: i.date })
    c.db.tx(() => c.db.update('publicSeizures', i.id, { liftedOn: i.date, liftReason: i.reason, liftId: fileLetter(c, bytes, { name: `Aufhebung Verfügung ${s.nr}`, title: `Aufhebung der Pfändung ${s.nr}`, reference: s.reference, date: i.date, partnerId: s.partnerId }) }))
    c.audit('lift', 'publicSeizure', i.id, i)
    return true
  }),
}
