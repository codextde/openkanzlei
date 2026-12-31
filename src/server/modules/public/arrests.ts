import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { arrestDeadlines, type ArrestOffice, arrestOffices, type ArrestRule, usualArrest } from '../../../core/public/arrest.ts'
import { seizureFee } from '../../../core/public/enforcement.ts'
import { leastMortgage, mortgageFee } from '../../../core/public/measures.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { actCopy, actLetter, actLiftLetter, applicationLetter, collectCopy, collectLetter, liftedLetter, orderLetter } from './arrestLetters.ts'
import { body, type Books, nextNumber, placeOfClient, requireOfficer, requirePartner, stored } from './base.ts'
import { type Office, zOffice } from './disclosures.ts'
import { charge, fileLetter, forAct, requireCase, requireLaw, ruleOf } from './enforcement.ts'
import { items } from './items.ts'
import { personId, zPerson } from './orders.ts'

export const zClaim = z.object({ text: z.string().trim().min(3, 'Wofür ist die Forderung?').max(200), due: zDate.nullable().default(null), amount: zCents.positive('Eine Forderung hat keinen Betrag.') })
/** An officer needs no address, everybody else does. */
export const zTarget = z.object({ name: z.string().trim().min(2, 'Bitte nennen Sie, an wen das Schreiben geht.').max(120), street: z.string().trim().max(100).default(''), zip: z.string().trim().max(10).default(''), city: z.string().trim().max(80).default('') })
export const arrestKinds = { bank: 'Guthaben bei einer Bank', wage: 'Arbeitseinkommen', other: 'Eine andere Forderung', goods: 'Bewegliche Sachen', land: 'Grundstück' } as const
export type ArrestKind = keyof typeof arrestKinds
export interface Arrest {
  id: number
  nr: number
  partnerId: number
  /** Claims that already stand in the books. */
  reference: string | null
  date: string
  /** Court that is asked to order it; null: we order it ourselves. */
  court: Office | null
  claims: z.output<typeof zClaim>[]
  amount: number
  /** Whoever deposits this sum stops the arrest. */
  deposit: number
  reason: string
  signedOn: string | null
  receivedOn: string | null
  refusedOn: string | null
  note: string | null
  servedOn: string | null
  liftedOn: string | null
  liftReason: string | null
  /** The claims have become enforceable and the seizures went on as ordinary ones. */
  endedOn: string | null
  documentId: number | null
  liftId: number | null
}
export interface ArrestAct {
  id: number
  arrestId: number
  kind: ArrestKind
  date: string
  /** Bank, employer, whoever owes the debtor, the officer or the land registry. */
  holder: z.output<typeof zTarget>
  subject: string
  fee: number
  servedOn: string | null
  endedOn: string | null
  seizureId: number | null
  documentId: number | null
  copyId: number | null
  liftId: number | null
}
const read = (r: Arrest): Arrest => ({ ...r, court: stored(zOffice.nullable(), r.court, null), claims: stored(z.array(zClaim), r.claims, []) })
const readAct = (r: ArrestAct): ArrestAct => ({ ...r, holder: stored(zTarget, r.holder, { name: '', street: '', zip: '', city: '' }) })
const actsOf = (b: Books, id: number): ArrestAct[] => b.db.all<ArrestAct>('SELECT * FROM publicArrestActs WHERE arrestId = ? AND clientId = ? ORDER BY id', [id, b.clientId]).map(readAct)
function requireArrest(b: Books, id: number, running = true): Arrest {
  const row = b.db.one<Arrest>('SELECT * FROM publicArrests WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diesen Arrest gibt es nicht.')
  if (running && (row.liftedOn || row.endedOn || row.refusedOn)) throw new AppError('Dieser Arrest ist schon beendet.')
  return read(row)
}
export const arrestRule = (b: Books): ArrestRule => ruleOf(b)?.arrest ?? usualArrest
const deadlinesOf = (b: Books, a: Arrest, acts: ArrestAct[]) => arrestDeadlines(arrestRule(b), { ...a, actedOn: acts.map((x) => x.date).sort()[0] ?? null }, placeOfClient(b.client))
/** What securing one thing under the arrest costs. */
const actFee = (b: Books, a: Pick<Arrest, 'amount' | 'deposit'>, kind: ArrestKind): number => (kind === 'land' ? (mortgageFee(ruleOf(b), a.amount) ?? 0) : seizureFee(ruleOf(b), arrestRule(b).feeFromDeposit ? a.deposit : a.amount, b.config.seizureFee))
const between = (date: string, from: string, what: string) => { if (date < from || date > today()) throw new AppError(`${what} liegt zwischen dem ${formatDate(from)} und heute.`, 'date') }

const zOrder = {
  partnerId: zId.nullable().default(null), person: zPerson.nullable().default(null), reference: z.string().nullable().default(null), date: zDate, by: z.enum(Object.keys(arrestOffices) as [ArrestOffice]), court: zOffice.nullable().default(null),
  claims: z.array(zClaim).min(1, 'Welche Forderung soll der Arrest sichern?').max(50), deposit: zCents.positive('Bei welcher Hinterlegung endet die Vollziehung?'), reason: z.string().trim().min(20, 'Bitte begründen Sie mit Tatsachen, warum die Vollstreckung sonst scheitern würde.').max(4000),
}
/** Secures claims that cannot be enforced yet, or asks the court to do so. */
export async function orderArrest(b: Books, i: z.output<z.ZodObject<typeof zOrder>>): Promise<Arrest> {
  requireLaw(b, 'arrest')
  const rule = arrestRule(b)
  if (!rule.by.includes(i.by)) throw new AppError(i.by === 'office' ? `In ${b.profile.name} ordnet nur das Amtsgericht den Arrest an.` : `In ${b.profile.name} ordnet die Gemeinde den Arrest selbst an.`, 'by')
  if (i.by === 'court' && !i.court) throw new AppError('Bitte nennen Sie das Amtsgericht, in dessen Bezirk die Sache liegt.', 'court')
  if (i.date > today()) throw new AppError('Der Arrest bekommt kein Datum in der Zukunft.', 'date')
  const amount = sum(i.claims.map((c) => c.amount))
  if (i.deposit < amount) throw new AppError(`Die Hinterlegungssumme deckt mindestens die Forderungen von ${formatEuro(amount)}.`, 'deposit')
  const known = i.reference ? items(b, { reference: i.reference, direction: 'in' })[0] : null
  if (i.reference && !known) throw new AppError(`Zu ${formatReference(i.reference)} ist nichts offen.`, 'reference')
  if (known && i.partnerId && known.partnerId !== i.partnerId) throw new AppError('Das Kassenzeichen gehört zu einer anderen Person.', 'reference')
  const id = b.db.tx(() => {
    const partnerId = known?.partnerId ?? personId(b, i.partnerId, i.person, 'customer')
    return b.db.insert('publicArrests', { clientId: b.clientId, nr: nextNumber(b, 'publicArrests'), partnerId, reference: i.reference, date: i.date, court: i.by === 'court' ? JSON.stringify(i.court) : null, claims: JSON.stringify(i.claims), amount, deposit: i.deposit, reason: i.reason, signedOn: i.by === 'office' ? i.date : null, createdBy: b.userId })
  })
  const a = requireArrest(b, id)
  const title = a.court ? `Antrag auf Arrest ${a.nr}` : `Arrestanordnung ${a.nr}`
  b.db.update('publicArrests', id, { documentId: file(b, a, await (a.court ? applicationLetter(b, a) : orderLetter(b, a)), title, a.date) })
  return a
}
const file = (b: Books, a: Arrest, bytes: Uint8Array, title: string, date: string) => fileLetter(b, bytes, { name: title, title, reference: a.reference ?? '', date, partnerId: a.partnerId, amount: a.amount })

const zAct = { id: zId, kind: z.enum(Object.keys(arrestKinds) as [ArrestKind]), date: zDate, holder: zTarget, subject: z.string().trim().max(500).default(''), fee: zCents.min(0).default(0) }
/** Carries the arrest out: seizes without collecting, or has a mortgage up to the deposit sum entered (§§ 930 to 932 ZPO). */
export async function actArrest(b: Books, i: z.output<z.ZodObject<typeof zAct>>): Promise<ArrestAct> {
  const a = requireArrest(b, i.id)
  const rule = arrestRule(b)
  if (!a.signedOn) throw new AppError('Bitte tragen Sie zuerst ein, was das Gericht entschieden hat.')
  between(i.date, a.receivedOn ?? a.signedOn, 'Die Vollziehung')
  if (!rule.early && !a.servedOn) throw new AppError('Bitte lassen Sie die Anordnung zuerst zustellen und tragen Sie den Tag ein.')
  const { actBy, serveBy } = deadlinesOf(b, a, actsOf(b, a.id))
  if (actBy && i.date > actBy) throw new AppError(`Der Arrest ließ sich nur bis zum ${formatDate(actBy)} vollziehen. Bitte ordnen Sie ihn neu an, wenn er noch nötig ist.`, 'date')
  if (serveBy && i.date > serveBy) throw new AppError(`Die Anordnung ist nicht bis zum ${formatDate(serveBy)} zugestellt worden. Der Arrest wirkt nicht mehr.`, 'date')
  if (i.kind !== 'goods' && (!i.holder.street || !i.holder.zip || !i.holder.city)) throw new AppError('Die Anschrift fehlt.', 'holder')
  if ((i.kind === 'other' || i.kind === 'land') && i.subject.length < 5) throw new AppError(i.kind === 'land' ? 'Bitte nennen Sie Grundbuch, Blatt und Flurstück.' : 'Bitte beschreiben Sie den Anspruch, den Sie pfänden.', 'subject')
  if (i.kind === 'land' && a.deposit <= leastMortgage) throw new AppError('Eine Arresthypothek gibt es nur über mehr als 750 € (§ 932 Abs. 2 und § 866 Abs. 3 der Zivilprozessordnung).')
  const id = b.db.tx(() => {
    if (a.reference) charge(b, a.reference, `Gebühr Arrest ${a.nr}`, i.fee, i.date)
    // The request to the land registry carries the arrest out by itself; nobody has to be served.
    return b.db.insert('publicArrestActs', { clientId: b.clientId, arrestId: a.id, kind: i.kind, date: i.date, holder: JSON.stringify(i.holder), subject: i.subject, fee: i.fee, servedOn: i.kind === 'land' ? i.date : null })
  })
  const act = actsOf(b, a.id).find((x) => x.id === id)!
  const name = i.kind === 'land' ? 'Ersuchen Arresthypothek' : i.kind === 'goods' ? 'Auftrag Arrestpfändung' : 'Arrestpfändung'
  b.db.update('publicArrestActs', id, {
    documentId: file(b, a, await actLetter(b, a, act), `${name} ${a.nr}, ${act.holder.name}`, i.date),
    copyId: i.kind === 'goods' ? null : file(b, a, await actCopy(b, a, act), `Mitteilung zu Arrest ${a.nr}, ${act.holder.name}`, i.date),
  })
  return act
}
export function arrestServed(b: Books, id: number, servedOn: string): void {
  const a = requireArrest(b, id)
  if (!a.signedOn) throw new AppError('Zugestellt wird erst die Anordnung des Gerichts.')
  if (a.servedOn) throw new AppError('Die Zustellung ist schon eingetragen.')
  between(servedOn, a.receivedOn ?? a.signedOn, 'Die Zustellung')
  b.db.update('publicArrests', id, { servedOn })
}
export function arrestActServed(b: Books, id: number, servedOn: string): void {
  const act = b.db.one<ArrestAct>('SELECT * FROM publicArrestActs WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!act || act.endedOn) throw new AppError('Diese Maßnahme gibt es nicht, oder sie ist beendet.')
  between(servedOn, act.date, 'Der Tag')
  b.db.update('publicArrestActs', id, { servedOn })
}

const collects = (x: ArrestAct): x is ArrestAct & { kind: 'bank' | 'wage' | 'other' } => x.kind === 'bank' || x.kind === 'wage' || x.kind === 'other'
/** The claims have become enforceable: what was seized to secure them is collected now and keeps its rank. */
export async function collectArrest(b: Books, i: { id: number; reference: string; date: string }): Promise<number> {
  const a = requireArrest(b, i.id)
  if (requireCase(b, i.reference, i.date).partnerId !== a.partnerId) throw new AppError('Das Kassenzeichen gehört zu einer anderen Person.', 'reference')
  const { sums } = forAct(b, i.reference, i.date)
  const running = actsOf(b, a.id).filter((x) => !x.endedOn)
  const claims = running.filter(collects)
  const late = claims.find((x) => !x.servedOn)
  if (late) throw new AppError(`Bitte tragen Sie zuerst ein, wann die Pfändung bei ${late.holder.name} zugestellt wurde.`)
  if (deadlinesOf(b, a, running).void || !a.servedOn) throw new AppError('Die Arrestanordnung ist nicht rechtzeitig zugestellt worden. Die Pfändungen daraus wirken nicht. Bitte pfänden Sie neu.')
  const amount = Math.min(sums.total, a.deposit)
  const made = b.db.tx(() => {
    if (!a.reference) charge(b, i.reference, `Gebühr Arrest ${a.nr}`, sum(running.map((x) => x.fee)), i.date)
    b.db.update('publicArrests', a.id, { endedOn: i.date, reference: i.reference })
    return claims.map((x) => {
      const nr = nextNumber(b, 'publicSeizures')
      const id = b.db.insert('publicSeizures', { clientId: b.clientId, nr, reference: i.reference, partnerId: a.partnerId, kind: x.kind, date: i.date, holder: JSON.stringify(x.holder), subject: x.subject, amount, fee: 0, expense: 0, createdBy: b.userId })
      b.db.update('publicArrestActs', x.id, { endedOn: i.date, seizureId: id })
      return { id, nr, act: x }
    })
  })
  const done = { ...a, reference: i.reference }
  for (const { id, nr, act } of made) b.db.update('publicSeizures', id, {
    documentId: file(b, done, await collectLetter(b, done, act, nr, amount, i.date), `Einziehungsverfügung ${nr}, ${act.holder.name}`, i.date),
    copyId: file(b, done, await collectCopy(b, done, act, nr, amount, i.date), `Mitteilung zur Einziehung ${nr}, ${formatReference(i.reference)}`, i.date),
  })
  return made.length
}
export async function liftArrest(b: Books, i: { id: number; date: string; reason: string }): Promise<void> {
  const a = requireArrest(b, i.id)
  between(i.date, a.date, 'Die Aufhebung')
  const running = actsOf(b, a.id).filter((x) => !x.endedOn)
  const lifted = { ...a, liftedOn: i.date, liftReason: i.reason }
  const letter = await liftedLetter(b, lifted, running)
  const others = await Promise.all(running.map(async (x) => ({ x, bytes: await actLiftLetter(b, lifted, x) })))
  b.db.tx(() => {
    b.db.run('UPDATE publicArrestActs SET endedOn = ? WHERE arrestId = ? AND endedOn IS NULL', [i.date, a.id])
    for (const { x, bytes } of others) b.db.update('publicArrestActs', x.id, { liftId: file(b, a, bytes, `Aufhebung Arrest ${a.nr}, ${x.holder.name}`, i.date) })
    b.db.update('publicArrests', a.id, { liftedOn: i.date, liftReason: i.reason, liftId: file(b, a, letter, `Aufhebung Arrest ${a.nr}`, i.date) })
  })
}
/** Goods and a mortgage outlive the arrest once its claims can be enforced. `passed`: ordinary enforcement has taken them over. */
export async function endArrestAct(b: Books, i: { id: number; date: string; result: 'passed' | 'lifted' }): Promise<void> {
  const row = b.db.one<ArrestAct & { arrestId: number }>('SELECT * FROM publicArrestActs WHERE id = ? AND clientId = ?', [i.id, b.clientId])
  if (!row || row.endedOn) throw new AppError('Diese Maßnahme gibt es nicht, oder sie ist beendet.')
  const a = requireArrest(b, row.arrestId, false)
  if (!a.endedOn) throw new AppError('Solange der Arrest läuft, heben Sie ihn als Ganzes auf.')
  between(i.date, a.endedOn, 'Der Tag')
  const act = readAct(row)
  const letter = i.result === 'lifted' ? await actLiftLetter(b, { ...a, liftedOn: i.date }, act) : null
  b.db.tx(() => b.db.update('publicArrestActs', i.id, { endedOn: i.date, ...(letter && { liftId: file(b, a, letter, `Aufhebung Arrest ${a.nr}, ${act.holder.name}`, i.date) }) }))
}

export const arrestsApi = {
  arrests: body('bank:read', {}, (c) =>
    c.db.all<Arrest & { name: string }>('SELECT a.*, p.name FROM publicArrests a JOIN partners p ON p.id = a.partnerId WHERE a.clientId = ? ORDER BY a.nr DESC LIMIT 1000', [c.clientId]).map((r) => {
      const a = read(r)
      const acts = actsOf(c, a.id)
      return { ...a, name: r.name, acts, ...deadlinesOf(c, a, acts), fees: { claim: actFee(c, a, 'bank'), land: actFee(c, a, 'land') }, early: arrestRule(c).early }
    })),
  /** Who orders it here, and what the open claims of a person are. */
  arrestTerms: body('bank:read', { partnerId: zId.nullable().default(null) }, (c, i) => ({
    ...arrestRule(c),
    claims: i.partnerId === null ? [] : [...Map.groupBy(items(c, { partnerId: i.partnerId, direction: 'in' }).filter((x) => x.open > 0 && !x.enforcedOn), (x) => x.reference)].map(([reference, list]) => ({ reference, claims: list.map((x) => ({ text: x.text, due: x.due, amount: x.open })) })),
    debtor: i.partnerId === null ? null : requirePartner(c, i.partnerId).name,
  })),
  orderArrest: body('bank:write', zOrder, async (c, i) => {
    requireOfficer(c, 'cash')
    const a = await orderArrest(c, i)
    c.audit('create', 'publicArrest', a.id, i)
    return { id: a.id, nr: a.nr }
  }),
  /** What the court has decided. */
  answerArrest: body('bank:write', { id: zId, granted: z.boolean(), signedOn: zDate, receivedOn: zDate, deposit: zCents.min(0).default(0), note: z.string().trim().max(500).default('') }, (c, i) => {
    requireOfficer(c, 'cash')
    const a = requireArrest(c, i.id)
    if (!a.court || a.signedOn) throw new AppError('Hier steht keine Entscheidung des Gerichts mehr aus.')
    between(i.signedOn, a.date, 'Die Entscheidung')
    between(i.receivedOn, i.signedOn, 'Der Eingang')
    if (!i.granted && i.note.length < 3) throw new AppError('Warum hat das Gericht abgelehnt?', 'note')
    c.db.update('publicArrests', i.id, i.granted ? { signedOn: i.signedOn, receivedOn: i.receivedOn, deposit: i.deposit || a.deposit, note: i.note || null } : { refusedOn: i.receivedOn, note: i.note })
    c.audit(i.granted ? 'grant' : 'refuse', 'publicArrest', i.id, i)
    return true
  }),
  serveArrest: body('bank:write', { id: zId, act: zId.nullable().default(null), date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    if (i.act) arrestActServed(c, i.act, i.date)
    else arrestServed(c, i.id, i.date)
    c.audit('serve', 'publicArrest', i.id, i)
    return true
  }),
  actArrest: body('bank:write', zAct, async (c, i) => {
    requireOfficer(c, 'cash')
    const act = await actArrest(c, i)
    c.audit('act', 'publicArrest', i.id, i)
    return { id: act.id }
  }),
  collectArrest: body('bank:write', { id: zId, reference: z.string(), date: zDate }, async (c, i) => {
    requireOfficer(c, 'cash')
    const count = await collectArrest(c, i)
    c.audit('collect', 'publicArrest', i.id, i)
    return { count }
  }),
  endArrestAct: body('bank:write', { id: zId, date: zDate, result: z.enum(['passed', 'lifted']) }, async (c, i) => {
    requireOfficer(c, 'cash')
    await endArrestAct(c, i)
    c.audit('end', 'publicArrestAct', i.id, i)
    return true
  }),
  liftArrest: body('bank:write', { id: zId, date: zDate, reason: z.string().trim().min(3, 'Bitte nennen Sie den Grund.').max(300) }, async (c, i) => {
    requireOfficer(c, 'cash')
    await liftArrest(c, i)
    c.audit('lift', 'publicArrest', i.id, i)
    return true
  }),
}
