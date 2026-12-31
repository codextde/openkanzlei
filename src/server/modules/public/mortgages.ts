import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { mortgageFee, mortgageProblem } from '../../../core/public/measures.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { body, type Books, nextNumber, requireOfficer, stored } from './base.ts'
import { type Office, zOffice } from './disclosures.ts'
import { charge, feeBase, fileLetter, forAct, requireCase, ruleOf } from './enforcement.ts'
import { clearLetter, mortgageCopy, mortgageRequest } from './mortgageLetters.ts'
import { noticeDates } from './seizureLetters.ts'

export const zPlot = z.object({ register: z.string().trim().min(2, 'Das Grundbuch fehlt.').max(100), sheet: z.string().trim().min(1, 'Das Blatt fehlt.').max(20), number: z.string().trim().max(20).default(''), parcel: z.string().trim().max(120).default(''), amount: zCents.min(1) })
export const zClaim = z.object({ text: z.string(), due: zDate, notice: zDate.nullable(), amount: zCents })
export interface Mortgage {
  id: number
  nr: number
  reference: string
  partnerId: number
  date: string
  office: Office
  plots: z.output<typeof zPlot>[]
  amount: number
  claims: z.output<typeof zClaim>[]
  /** Public charge on the plot itself: the mortgage only counts once its rank is lost. */
  burden: number
  fee: number
  enteredOn: string | null
  entry: string | null
  refusedOn: string | null
  note: string | null
  clearedOn: string | null
  documentId: number | null
  copyId: number | null
  clearedId: number | null
}
const read = (r: Mortgage): Mortgage => ({ ...r, office: stored(zOffice, r.office, { name: '', street: '', zip: '', city: '' }), plots: stored(z.array(zPlot), r.plots, []), claims: stored(z.array(zClaim), r.claims, []) })
function requireMortgage(b: Books, id: number): Mortgage {
  const row = b.db.one<Mortgage>('SELECT * FROM publicMortgages WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diesen Antrag gibt es nicht.')
  return read(row)
}

const zRequest = { reference: z.string(), date: zDate, office: zOffice, plots: z.array(zPlot).min(1, 'Bitte geben Sie das Grundstück an.').max(20), burden: z.boolean().default(false), confirmed: z.boolean().default(false), fee: zCents.min(0).default(0) }
/** Asks the land registry for a mortgage that secures the claim. The office confirms that it may enforce; the registry does not check that. */
export async function requestMortgage(b: Books, i: z.output<z.ZodObject<typeof zRequest>>): Promise<Mortgage> {
  const c = forAct(b, i.reference, i.date, 'land')
  if (!i.confirmed) throw new AppError('Bitte bestätigen Sie, dass die Forderung vollstreckbar ist. Das Grundbuchamt prüft es nicht.', 'confirmed')
  if (b.db.value('SELECT 1 FROM publicMortgages WHERE clientId = ? AND reference = ? AND refusedOn IS NULL AND clearedOn IS NULL', [b.clientId, i.reference])) throw new AppError('Zu diesem Kassenzeichen gibt es schon eine Sicherungshypothek oder einen Antrag.')
  const problem = mortgageProblem(i.plots.map((x) => x.amount), c.sums.total, c.sums.interest)
  if (problem) throw new AppError(problem, 'plots')
  const notices = noticeDates(b, c.items.map((x) => x.id))
  const claims: Mortgage['claims'] = c.items.map((x) => ({ text: x.text, due: x.originalDue, notice: notices.get(x.id) ?? null, amount: x.open }))
  const id = b.db.insert('publicMortgages', { clientId: b.clientId, nr: nextNumber(b, 'publicMortgages'), reference: i.reference, partnerId: c.partnerId, date: i.date, office: JSON.stringify(i.office), plots: JSON.stringify(i.plots), amount: c.sums.total, claims: JSON.stringify(claims), burden: i.burden ? 1 : 0, fee: i.fee, createdBy: b.userId })
  const m = requireMortgage(b, id)
  const file = async (what: string, pdf: Promise<Uint8Array>) => fileLetter(b, await pdf, { name: `${what} ${m.nr}`, title: `${what} ${m.nr}`, reference: m.reference, date: m.date, partnerId: m.partnerId, amount: m.amount })
  b.db.update('publicMortgages', id, { documentId: await file('Eintragungsersuchen', mortgageRequest(b, m)), copyId: await file('Mitteilung zur Sicherungshypothek', mortgageCopy(b, m)) })
  charge(b, m.reference, `Gebühr Sicherungshypothek ${m.nr}`, i.fee, i.date)
  return m
}

export const mortgagesApi = {
  mortgages: body('bank:read', { reference: z.string().optional() }, (c, i) =>
    c.db.all<Mortgage & { name: string }>('SELECT m.*, p.name FROM publicMortgages m JOIN partners p ON p.id = m.partnerId WHERE m.clientId = $c AND ($r IS NULL OR m.reference = $r) ORDER BY m.nr DESC LIMIT 1000', { c: c.clientId, r: i.reference })
      .map((r) => ({ ...read(r), name: r.name, open: requireCase(c, r.reference).sums.total }))),
  mortgageTerms: body('bank:read', { reference: z.string(), date: zDate }, (c, i) => {
    const { sums, items } = requireCase(c, i.reference, i.date)
    const rule = ruleOf(c)
    return { open: sums.total, interest: sums.interest, fee: mortgageFee(rule, feeBase(c, sums)), feeLaw: rule?.land.feeLaw ?? '', land: items.some((x) => /^grundsteuer/i.test(x.text)) }
  }),
  requestMortgage: body('bank:write', zRequest, async (c, i) => {
    requireOfficer(c, 'cash')
    const m = await requestMortgage(c, i)
    c.audit('create', 'publicMortgage', m.id, i)
    return { id: m.id, nr: m.nr }
  }),
  /** Answer of the land registry. */
  answerMortgage: body('bank:write', { id: zId, date: zDate, entered: z.boolean(), entry: z.string().trim().max(200).default('') }, (c, i) => {
    requireOfficer(c, 'cash')
    const m = requireMortgage(c, i.id)
    if (m.enteredOn || m.refusedOn) throw new AppError('Die Antwort des Grundbuchamts steht schon fest.')
    if (i.date < m.date || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(m.date)} und heute.`, 'date')
    if (i.entry.length < 1) throw new AppError(i.entered ? 'Unter welcher Nummer in Abteilung III steht die Hypothek?' : 'Bitte tragen Sie ein, warum das Grundbuchamt ablehnt.', 'entry')
    c.db.update('publicMortgages', i.id, i.entered ? { enteredOn: i.date, entry: i.entry } : { refusedOn: i.date, note: i.entry })
    c.audit(i.entered ? 'enter' : 'refuse', 'publicMortgage', i.id, i)
    return true
  }),
  /** Consent to delete the mortgage, once it is paid. */
  clearMortgage: body('bank:write', { id: zId, date: zDate }, async (c, i) => {
    requireOfficer(c, 'cash')
    const m = requireMortgage(c, i.id)
    if (!m.enteredOn) throw new AppError('Bewilligen lässt sich nur die Löschung einer eingetragenen Hypothek.')
    if (m.clearedOn) throw new AppError('Die Löschung ist schon bewilligt.')
    if (i.date < m.enteredOn || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(m.enteredOn)} und heute.`, 'date')
    const open = sum(requireCase(c, m.reference).items.map((x) => x.open))
    if (open) throw new AppError(`Es sind noch ${formatEuro(open)} offen. Die Löschung bewilligen Sie, wenn alles gezahlt ist.`)
    c.db.update('publicMortgages', i.id, { clearedOn: i.date })
    c.db.update('publicMortgages', i.id, { clearedId: fileLetter(c, await clearLetter(c, requireMortgage(c, i.id)), { name: `Löschungsbewilligung ${m.nr}`, title: `Löschungsbewilligung ${m.nr}`, reference: m.reference, date: i.date, partnerId: m.partnerId, amount: m.amount }) })
    c.audit('clear', 'publicMortgage', i.id, i)
    return true
  }),
}
