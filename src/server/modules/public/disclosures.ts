import { z } from 'zod'
import { addDays, addMonths, formatDate, today } from '../../../core/dates.ts'
import { type DisclosureResult, disclosureResults, earliestAppointment, type EntryReason, entryDue, entryReasons, askAgain, mayEnter, payDays, usual } from '../../../core/public/measures.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { body, type Books, nextNumber, requireOfficer, stored } from './base.ts'
import { bailiffLetter, entryLetter, recordPdf, summonsLetter } from './disclosureLetters.ts'
import { charge, fileLetter, forAct, lawFor, requireCase, ruleOf } from './enforcement.ts'
import { cancelItem } from './items.ts'

export const zOffice = z.object({ name: z.string().trim().min(3, 'Bitte nennen Sie das Gericht oder die Stelle.').max(120), street: z.string().trim().max(100).default(''), zip: z.string().trim().max(10).default(''), city: z.string().trim().min(2, 'Der Ort fehlt.').max(80) })
export type Office = z.output<typeof zOffice>
export interface Disclosure {
  id: number
  nr: number
  reference: string
  partnerId: number
  date: string
  /** Bailiff of the court who takes the disclosure for us; null: we do it ourselves. */
  office: Office | null
  /** Day we asked the central court for an older list of assets. */
  checkedOn: string | null
  /** Why the debtor has to disclose again within two years. */
  again: string | null
  day: string | null
  time: string | null
  place: string | null
  amount: number
  fee: number
  feeItemId: number | null
  servedOn: string | null
  result: DisclosureResult | null
  heldOn: string | null
  assets: string | null
  depositedOn: string | null
  entryReason: EntryReason | null
  entryOn: string | null
  entryServedOn: string | null
  entrySentOn: string | null
  entryEndedOn: string | null
  documentId: number | null
  recordId: number | null
  entryId: number | null
  /** Who the debtor is, as the central court wants to know it. */
  identity: string | null
}
const read = (r: Disclosure): Disclosure => ({ ...r, office: stored(zOffice.nullable(), r.office, null) })
export const disclosureRule = (b: Books) => ruleOf(b)?.disclosure ?? usual.disclosure
export function requireDisclosure(b: Books, id: number): Disclosure {
  const row = b.db.one<Disclosure>('SELECT * FROM publicDisclosures WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Vermögensauskunft gibt es nicht.')
  return read(row)
}
/** Last disclosure of a person that still protects from another one. */
const lastGiven = (b: Books, partnerId: number, day: string): string | null => {
  const heldOn = b.db.value<string>("SELECT MAX(heldOn) FROM publicDisclosures WHERE clientId = ? AND partnerId = ? AND result = 'given'", [b.clientId, partnerId])
  return heldOn && askAgain(heldOn) > day ? heldOn : null
}

const zSummons = {
  reference: z.string(), date: zDate, office: zOffice.nullable().default(null), checkedOn: zDate.nullable().default(null), again: z.string().trim().max(300).nullable().default(null),
  day: zDate.nullable().default(null), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Bitte die Uhrzeit angeben.').nullable().default(null), place: z.string().trim().max(200).nullable().default(null), fee: zCents.min(0).default(0),
}
/** Asks for payment within two weeks and summons the debtor to disclose what he owns, or has the bailiff do it. */
export async function summon(b: Books, i: z.output<z.ZodObject<typeof zSummons>>): Promise<Disclosure> {
  const rule = disclosureRule(b)
  if (b.db.value('SELECT 1 FROM publicDisclosures WHERE clientId = ? AND reference = ? AND result IS NULL', [b.clientId, i.reference])) throw new AppError(`Zu ${formatReference(i.reference)} läuft schon eine Vermögensauskunft.`)
  const { partnerId, sums } = forAct(b, i.reference, i.date, 'disclose')
  if (!i.checkedOn || i.checkedOn > i.date) throw new AppError('Bitte fragen Sie zuerst beim zentralen Vollstreckungsgericht ab, ob es aus den letzten zwei Jahren ein Vermögensverzeichnis gibt, und tragen Sie den Tag ein.', 'checkedOn')
  const given = lastGiven(b, partnerId, i.date)
  if (given && (i.again ?? '').length < 10) throw new AppError(`Die letzte Auskunft ist vom ${formatDate(given)}. Vor dem ${formatDate(askAgain(given))} ist eine neue nur möglich, wenn sich die Verhältnisse wesentlich geändert haben. Bitte begründen Sie das.`, 'again')
  if (!i.office) {
    const first = earliestAppointment(rule, i.date)
    if (!i.day || !i.time || !i.place) throw new AppError('Bitte legen Sie Tag, Uhrzeit und Ort des Termins fest.', 'day')
    if (i.day < first) throw new AppError(`Der Termin liegt frühestens am ${formatDate(first)}. Rechnen Sie die Zeit für die Zustellung dazu.`, 'day')
  }
  const id = b.db.insert('publicDisclosures', { clientId: b.clientId, nr: nextNumber(b, 'publicDisclosures'), reference: i.reference, partnerId, date: i.date, office: i.office && JSON.stringify(i.office), checkedOn: i.checkedOn, again: i.again, day: i.office ? null : i.day, time: i.office ? null : i.time, place: i.office ? null : i.place, amount: sums.total, fee: i.office ? 0 : i.fee, createdBy: b.userId })
  const d = requireDisclosure(b, id)
  const title = d.office ? `Auftrag zur Vermögensauskunft ${d.nr}` : `Ladung zur Vermögensauskunft ${d.nr}`
  b.db.update('publicDisclosures', id, { documentId: fileLetter(b, await (d.office ? bailiffLetter(b, d) : summonsLetter(b, d)), { name: title, title, reference: d.reference, date: d.date, partnerId, amount: d.amount }) })
  return d
}
/** The fee arises when the summons reaches the debtor; less may be due when the appointment does not take place. */
function setFee(b: Books, d: Disclosure, fee: number, date: string): { fee: number; feeItemId: number | null } {
  if (fee === d.fee && d.feeItemId) return { fee, feeItemId: d.feeItemId }
  if (d.feeItemId) cancelItem(b, d.feeItemId, date)
  return { fee, feeItemId: charge(b, d.reference, `${d.office ? 'Kosten' : 'Gebühr'} Vermögensauskunft ${d.nr}`, fee, date) }
}
export function summonsServed(b: Books, id: number, servedOn: string): void {
  const d = requireDisclosure(b, id)
  if (d.office) throw new AppError('Diese Auskunft nimmt der Gerichtsvollzieher ab. Er lädt auch.')
  if (d.servedOn) throw new AppError('Die Zustellung ist schon eingetragen.')
  if (servedOn < d.date || servedOn > today()) throw new AppError(`Die Zustellung liegt zwischen dem ${formatDate(d.date)} und heute.`, 'servedOn')
  b.db.update('publicDisclosures', id, { servedOn, ...setFee(b, d, d.fee, servedOn) })
}
/** The central court takes the order once the time after its service is over. */
export function requireEntryDue(b: Books, d: Disclosure, day: string): void {
  if (!d.entryServedOn) throw new AppError('Bitte tragen Sie zuerst ein, wann die Anordnung zugestellt wurde.')
  const from = entryDue(disclosureRule(b), d.entryServedOn)
  if (day < from) throw new AppError(`Übermitteln dürfen Sie die Anordnung ab dem ${formatDate(from)}${lawFor(b, 'enter') ? ` (${lawFor(b, 'enter')})` : ''}.`, 'date')
}
export function stepEntry(b: Books, id: number, step: 'served' | 'sent' | 'ended', date: string): void {
  const d = requireDisclosure(b, id)
  if (!d.entryOn || d.entryEndedOn) throw new AppError('Hier ist keine Eintragung angeordnet.')
  if (date < d.entryOn || date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(d.entryOn)} und heute.`, 'date')
  if (step === 'sent') requireEntryDue(b, d, date)
  b.db.update('publicDisclosures', id, step === 'served' ? { entryServedOn: date } : step === 'sent' ? { entrySentOn: date } : { entryEndedOn: date })
}
const zFinish = { id: zId, result: z.enum(Object.keys(disclosureResults) as [DisclosureResult]), date: zDate, assets: z.string().trim().max(8000).default(''), fee: zCents.min(0) }
/** What the appointment brought. */
export async function finishDisclosure(b: Books, i: z.output<z.ZodObject<typeof zFinish>>): Promise<void> {
  const d = requireDisclosure(b, i.id)
  if (d.result) throw new AppError('Das Ergebnis steht schon fest.')
  const held = i.result === 'given' || i.result === 'absent' || i.result === 'refused'
  if (!d.office && held && !d.servedOn) throw new AppError('Bitte tragen Sie zuerst ein, wann die Ladung zugestellt wurde.')
  if (i.date < (d.servedOn ?? d.date) || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(d.servedOn ?? d.date)} und heute.`, 'date')
  if (i.result === 'absent' && d.day && i.date < d.day) throw new AppError(`Der Termin ist erst am ${formatDate(d.day)}.`, 'date')
  if (i.result === 'given' && i.assets.length < 5) throw new AppError('Bitte tragen Sie ein, was die Person angegeben hat.', 'assets')
  b.db.tx(() => b.db.update('publicDisclosures', i.id, { result: i.result, heldOn: i.date, assets: i.assets || null, ...(d.servedOn || d.office ? setFee(b, d, i.fee, i.date) : { fee: 0 }) }))
  if (!d.office && held) {
    const done = requireDisclosure(b, i.id)
    const title = `Niederschrift zur Vermögensauskunft ${d.nr}`
    b.db.update('publicDisclosures', i.id, { recordId: fileLetter(b, await recordPdf(b, done), { name: title, title, reference: d.reference, date: i.date, partnerId: d.partnerId }) })
  }
}

export const disclosuresApi = {
  disclosures: body('bank:read', { reference: z.string().optional(), day: zDate }, (c, i) => {
    const rule = disclosureRule(c)
    const rows = c.db.all<Disclosure & { name: string }>('SELECT d.*, p.name FROM publicDisclosures d JOIN partners p ON p.id = d.partnerId WHERE d.clientId = $c AND ($r IS NULL OR d.reference = $r) ORDER BY d.nr DESC LIMIT 1000', { c: c.clientId, r: i.reference })
    return rows.map((r) => {
      const d = read(r)
      const open = requireCase(c, d.reference).sums.total
      return {
        ...d, name: r.name, open,
        /** The summons came too late for the appointment. */
        tooEarly: d.day !== null && d.servedOn !== null && !d.result && d.day < earliestAppointment(rule, d.servedOn), firstDay: d.servedOn && earliestAppointment(rule, d.servedOn),
        reasons: d.office || d.entryOn || !open ? [] : (Object.keys(entryReasons) as EntryReason[]).filter((x) => mayEnter(x, d.result, d.heldOn, i.day)),
        payBy: d.result === 'given' && d.heldOn ? addMonths(d.heldOn, 1) : null, sendFrom: d.entryServedOn && entryDue(rule, d.entryServedOn),
      }
    })
  }),
  disclosureTerms: body('bank:read', { reference: z.string(), date: zDate }, (c, i) => {
    const rule = disclosureRule(c)
    const { partnerId } = requireCase(c, i.reference, i.date)
    const given = lastGiven(c, partnerId, i.date)
    return { first: earliestAppointment(rule, addDays(i.date, 4)), fee: rule.fee ?? c.config.disclosureFee, feeLaw: rule.feeLaw, officer: rule.officer !== null, limited: rule.limited ?? null, given, askAgain: given && askAgain(given), place: [c.client.name, c.client.street, [c.client.zip, c.client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') }
  }),
  summon: body('bank:write', zSummons, async (c, i) => {
    requireOfficer(c, 'cash')
    const d = await summon(c, i)
    c.audit('create', 'publicDisclosure', d.id, i)
    return { id: d.id, nr: d.nr }
  }),
  serveSummons: body('bank:write', { id: zId, servedOn: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    c.db.tx(() => summonsServed(c, i.id, i.servedOn))
    c.audit('serve', 'publicDisclosure', i.id, i)
    return { payBy: addDays(i.servedOn, payDays), first: earliestAppointment(disclosureRule(c), i.servedOn) }
  }),
  finishDisclosure: body('bank:write', zFinish, async (c, i) => {
    requireOfficer(c, 'cash')
    await finishDisclosure(c, i)
    c.audit('finish', 'publicDisclosure', i.id, { ...i, assets: undefined })
    return true
  }),
  /** The list of assets goes to the central court, which other creditors ask. */
  depositDisclosure: body('bank:write', { id: zId, date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const d = requireDisclosure(c, i.id)
    if (d.office || d.result !== 'given' || i.date < d.heldOn! || i.date > today()) throw new AppError('Hinterlegt wird eine Auskunft, die Sie selbst abgenommen haben, am Tag der Abgabe oder danach.', 'date')
    c.db.update('publicDisclosures', i.id, { depositedOn: i.date })
    c.audit('deposit', 'publicDisclosure', i.id, i)
    return true
  }),
  /** Orders the entry in the list of debtors (§ 284 Abs. 9 AO). */
  orderEntry: body('bank:write', { id: zId, reason: z.enum(Object.keys(entryReasons) as [EntryReason]), date: zDate }, async (c, i) => {
    requireOfficer(c, 'cash')
    const d = requireDisclosure(c, i.id)
    if (d.entryOn) throw new AppError('Die Eintragung ist schon angeordnet.')
    if (d.office) throw new AppError('Diese Auskunft hat der Gerichtsvollzieher abgenommen. Er ordnet auch die Eintragung an.')
    if (i.date > today()) throw new AppError('Die Anordnung bekommt kein Datum in der Zukunft.', 'date')
    if (!requireCase(c, d.reference, i.date).sums.total) throw new AppError('Die Forderung ist gezahlt. Eine Eintragung ist nicht mehr möglich.')
    if (!mayEnter(i.reason, d.result, d.heldOn, i.date)) throw new AppError(i.reason === 'unpaid' && d.result === 'given' ? `Bis zum ${formatDate(addMonths(d.heldOn!, 1))} kann die Person noch zahlen.` : 'Dieser Grund passt nicht zum Ergebnis des Termins.', 'reason')
    c.db.update('publicDisclosures', i.id, { entryReason: i.reason, entryOn: i.date })
    const title = `Eintragungsanordnung ${d.nr}`
    c.db.update('publicDisclosures', i.id, { entryId: fileLetter(c, await entryLetter(c, requireDisclosure(c, i.id)), { name: title, title, reference: d.reference, date: i.date, partnerId: d.partnerId }) })
    c.audit('order', 'publicDisclosure', i.id, i)
    return true
  }),
  /** Served, sent to the central court, or taken back. */
  followEntry: body('bank:write', { id: zId, step: z.enum(['served', 'sent', 'ended']), date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    stepEntry(c, i.id, i.step, i.date)
    c.audit(i.step, 'publicDisclosure', i.id, i)
    return true
  }),
}
