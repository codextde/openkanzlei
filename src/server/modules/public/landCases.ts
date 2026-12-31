import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { chargeOf, type LandClaim, type LandKind, landKinds, landRank, type LandRank } from '../../../core/public/landCase.ts'
import { landSaleFee } from '../../../core/public/measures.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { body, type Books, nextNumber, requireOfficer, stored } from './base.ts'
import { type Office, zOffice } from './disclosures.ts'
import { charge, feeBase, fileLetter, forAct, requireCase, requireLaw, ruleOf } from './enforcement.ts'
import { cancelItem, items, type OpenItem } from './items.ts'
import { landApplication, landCopy, landRegistration, landWithdrawal } from './landLetters.ts'
import { noticeDates } from './seizureLetters.ts'

export const zPlot = z.object({ register: z.string().trim().min(2, 'Das Grundbuch fehlt.').max(100), sheet: z.string().trim().min(1, 'Das Blatt fehlt.').max(20), number: z.string().trim().max(20).default(''), parcel: z.string().trim().max(120).default('') })
export const zClaim = z.object({ text: z.string(), due: zDate, notice: zDate.nullable(), amount: zCents, rank: z.union([z.literal(3), z.literal(5), z.literal(7)]) })
export const landResults = { paid: 'Gezahlt, Antrag zurückgenommen', withdrawn: 'Antrag zurückgenommen', sold: 'Zugeschlagen und Erlös verteilt', cancelled: 'Vom Gericht aufgehoben', refused: 'Antrag abgelehnt' } as const
export type LandResult = keyof typeof landResults
export interface LandCase {
  id: number
  nr: number
  reference: string
  partnerId: number
  kind: LandKind
  /** Another creditor already runs the case and we join it. */
  joined: number
  date: string
  court: Office
  plots: z.output<typeof zPlot>[]
  claims: LandClaim[]
  amount: number
  /** What was tried on movable property before, § 322 Abs. 4 AO. */
  tried: string
  fee: number
  feeItemId: number | null
  courtNr: string | null
  /** Day of the seizure: from it the classes are counted. */
  seizedOn: string | null
  hearingOn: string | null
  endedOn: string | null
  result: LandResult | null
  note: string | null
  documentId: number | null
  copyId: number | null
  claimId: number | null
  endId: number | null
}
const read = (r: LandCase): LandCase => ({ ...r, court: stored(zOffice, r.court, { name: '', street: '', zip: '', city: '' }), plots: stored(z.array(zPlot), r.plots, []), claims: stored(z.array(zClaim), r.claims, []) })
function requireLand(b: Books, id: number): LandCase {
  const row = b.db.one<LandCase>('SELECT * FROM publicLandCases WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Dieses Verfahren gibt es nicht.')
  if (row.endedOn) throw new AppError('Dieses Verfahren ist schon beendet.')
  return read(row)
}

/** Open claims of a reference with the class each one has. Penalties and interest share the class of what they belong to. */
export function landClaims(b: Books, reference: string, o: { day: string; seizedOn: string; pursuing: boolean }): (Omit<LandClaim, 'rank'> & { itemId: number; rank: LandRank | null })[] {
  const all = items(b, { reference, direction: 'in', all: true, day: o.day })
  const mains = new Map(all.filter((i) => i.kind === 'main').map((i) => [i.id, i]))
  const of = (i: OpenItem) => (i.kind === 'cost' ? null : (mains.get(i.parentId ?? i.id) ?? (i.kind === 'main' ? i : null)))
  // Last time the yearly charge came due before the seizure, paid or not.
  const last = [...mains.values()].filter((i) => chargeOf(i.text) === 'yearly' && i.originalDue <= o.seizedOn).map((i) => i.originalDue).sort().at(-1) ?? null
  const notices = noticeDates(b, all.map((i) => i.id))
  const open = all.filter((i) => i.open > 0 && !i.hold && (!o.pursuing || i.enforcedOn || i.kind === 'cost' || i.kind === 'surcharge'))
  return open.map((i) => {
    const main = of(i)
    return { itemId: i.id, text: i.text, due: (main ?? i).originalDue, notice: notices.get((main ?? i).id) ?? null, amount: i.open, rank: landRank(main && chargeOf(main.text), (main ?? i).originalDue, o.seizedOn, last, o.pursuing) }
  })
}
const zRank = z.object({ itemId: zId, rank: z.union([z.literal(3), z.literal(5), z.literal(7)]).nullable() })
const chosen = (list: ReturnType<typeof landClaims>, ranks: z.output<typeof zRank>[]): LandClaim[] => {
  const own = new Map(ranks.map((r) => [r.itemId, r.rank]))
  return list.map(({ itemId, ...c }) => ({ ...c, rank: own.has(itemId) ? own.get(itemId)! : c.rank })).filter((c): c is LandClaim => c.rank !== null).sort((x, y) => x.rank - y.rank || x.due.localeCompare(y.due))
}

const zApply = {
  reference: z.string(), date: zDate, kind: z.enum(Object.keys(landKinds) as [LandKind]), joined: z.boolean().default(false), court: zOffice, plots: z.array(zPlot).min(1, 'Bitte geben Sie das Grundstück an.').max(20), tried: z.string().trim().max(1000).default(''),
  courtNr: z.string().trim().max(60).default(''), seizedOn: zDate.nullable().default(null), hearingOn: zDate.nullable().default(null), confirmed: z.boolean().default(false), ranks: z.array(zRank).default([]), fee: zCents.min(0).default(0),
}
/** Asks the court to sell the land or to put it under receivership, or registers claims where others do. */
export async function applyLand(b: Books, i: z.output<z.ZodObject<typeof zApply>>): Promise<LandCase> {
  const pursuing = i.kind !== 'claim'
  if (b.db.value('SELECT 1 FROM publicLandCases WHERE clientId = ? AND reference = ? AND endedOn IS NULL', [b.clientId, i.reference])) throw new AppError(`Zu ${formatReference(i.reference)} läuft schon ein Verfahren bei Gericht.`)
  if (pursuing) {
    forAct(b, i.reference, i.date, 'land')
    if (i.tried.length < 10) throw new AppError('Bitte halten Sie fest, warum Lohn, Konto und bewegliche Sachen nicht reichen. Ohne das soll kein Antrag gestellt werden.', 'tried')
    if (!i.confirmed) throw new AppError('Bitte bestätigen Sie, dass die Forderung vollstreckbar ist. Das Gericht prüft es nicht.', 'confirmed')
  } else {
    requireLaw(b, 'land')
    if (i.date > today()) throw new AppError('Die Anmeldung bekommt kein Datum in der Zukunft.', 'date')
    if (!i.courtNr) throw new AppError('Bitte tragen Sie das Aktenzeichen des Gerichts ein.', 'courtNr')
  }
  if (i.joined && !i.courtNr) throw new AppError('Zum Beitritt gehört das Aktenzeichen des laufenden Verfahrens.', 'courtNr')
  // Before the seizure the day of the application stands in for it.
  const claims = chosen(landClaims(b, i.reference, { day: i.date, seizedOn: i.seizedOn ?? i.date, pursuing }), i.ranks)
  if (!claims.length) throw new AppError(pursuing ? 'Hier ist nichts mehr offen.' : 'Anmelden lassen sich nur öffentliche Lasten des Grundstücks, zum Beispiel Grundsteuer oder Beiträge.', 'ranks')
  const { partnerId } = items(b, { reference: i.reference, all: true })[0]!
  const id = b.db.tx(() => {
    const nr = nextNumber(b, 'publicLandCases')
    const fee = pursuing ? i.fee : 0
    return b.db.insert('publicLandCases', {
      clientId: b.clientId, nr, reference: i.reference, partnerId, kind: i.kind, joined: i.joined, date: i.date, court: JSON.stringify(i.court), plots: JSON.stringify(i.plots), claims: JSON.stringify(claims), amount: sum(claims.map((c) => c.amount)), tried: i.tried, fee,
      feeItemId: charge(b, i.reference, `Gebühr ${landKinds[i.kind]} ${nr}`, fee, i.date), courtNr: i.courtNr || null, seizedOn: i.seizedOn, hearingOn: i.hearingOn, createdBy: b.userId,
    })
  })
  const l = requireLand(b, id)
  b.db.update('publicLandCases', id, pursuing
    ? { documentId: file(b, l, await landApplication(b, l), `Antrag ${landKinds[l.kind]} ${l.nr}`, l.date), copyId: file(b, l, await landCopy(b, l), `Mitteilung zu ${landKinds[l.kind]} ${l.nr}`, l.date) }
    : { documentId: file(b, l, await landRegistration(b, l, l.date), `Anmeldung zur Zwangsversteigerung ${l.nr}`, l.date) })
  return l
}
const file = (b: Books, l: LandCase, bytes: Uint8Array, title: string, date: string) => fileLetter(b, bytes, { name: title, title, reference: l.reference, date, partnerId: l.partnerId, amount: l.amount })

export const landCasesApi = {
  landCases: body('bank:read', { reference: z.string().optional() }, (c, i) =>
    c.db.all<LandCase & { name: string }>('SELECT l.*, p.name FROM publicLandCases l JOIN partners p ON p.id = l.partnerId WHERE l.clientId = $c AND ($r IS NULL OR l.reference = $r) ORDER BY l.endedOn IS NOT NULL, l.nr DESC LIMIT 1000', { c: c.clientId, r: i.reference })
      .map((r) => ({ ...read(r), name: r.name, open: sum(items(c, { reference: r.reference, direction: 'in' }).map((x) => Math.max(0, x.open))) }))),
  /** Claims with their classes on the day of the seizure, or on the day of the application. */
  landTerms: body('bank:read', { reference: z.string(), date: zDate, kind: z.enum(Object.keys(landKinds) as [LandKind]), seizedOn: zDate.nullable().default(null) }, (c, i) => {
    const pursuing = i.kind !== 'claim'
    const rule = ruleOf(c)
    const claims = landClaims(c, i.reference, { day: i.date, seizedOn: i.seizedOn ?? i.date, pursuing })
    return { claims, fee: pursuing ? landSaleFee(rule, feeBase(c, requireCase(c, i.reference, i.date).sums)) : 0, feeLaw: rule?.land.saleLaw ?? '' }
  }),
  applyLand: body('bank:write', zApply, async (c, i) => {
    requireOfficer(c, 'cash')
    const l = await applyLand(c, i)
    c.audit('create', 'publicLandCase', l.id, i)
    return { id: l.id, nr: l.nr }
  }),
  /** What the court writes: its number, the day of the seizure and the day of the auction. */
  updateLand: body('bank:write', { id: zId, courtNr: z.string().trim().min(3, 'Das Aktenzeichen fehlt.').max(60), seizedOn: zDate.nullable(), hearingOn: zDate.nullable() }, (c, i) => {
    requireOfficer(c, 'cash')
    const l = requireLand(c, i.id)
    if (i.seizedOn && ((l.kind !== 'claim' && !l.joined && i.seizedOn < l.date) || i.seizedOn > today())) throw new AppError(`Die Beschlagnahme liegt zwischen dem ${formatDate(l.date)} und heute.`, 'seizedOn')
    if (i.hearingOn && i.hearingOn < (i.seizedOn ?? l.date)) throw new AppError('Der Termin liegt nach der Beschlagnahme.', 'hearingOn')
    c.db.update('publicLandCases', i.id, { courtNr: i.courtNr, seizedOn: i.seizedOn, hearingOn: i.hearingOn })
    c.audit('update', 'publicLandCase', i.id, i)
    return true
  }),
  /** Claims as they stand now, for the auction or the plan of distribution (§§ 37 Nr. 4, 45 and 114 ZVG). */
  registerLand: body('bank:write', { id: zId, date: zDate, ranks: z.array(zRank).default([]) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const l = requireLand(c, i.id)
    if (i.date < l.date || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(l.date)} und heute.`, 'date')
    if (!l.courtNr) throw new AppError('Bitte tragen Sie zuerst das Aktenzeichen des Gerichts ein.')
    const claims = chosen(landClaims(c, l.reference, { day: i.date, seizedOn: l.seizedOn ?? l.date, pursuing: l.kind !== 'claim' }), i.ranks)
    if (!claims.length) throw new AppError('Hier ist nichts mehr offen.')
    const now = { ...l, claims, amount: sum(claims.map((x) => x.amount)) }
    c.db.update('publicLandCases', l.id, { claims: JSON.stringify(claims), amount: now.amount, claimId: file(c, now, await landRegistration(c, now, i.date), `Anmeldung zum Termin ${l.nr}, ${formatDate(i.date)}`, i.date) })
    c.audit('register', 'publicLandCase', l.id, i)
    return true
  }),
  endLand: body('bank:write', { id: zId, date: zDate, result: z.enum(Object.keys(landResults) as [LandResult]), note: z.string().trim().max(500).default(''), dropFee: z.boolean().default(false) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const l = requireLand(c, i.id)
    if (i.date < l.date || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(l.date)} und heute.`, 'date')
    const back = i.result === 'paid' || i.result === 'withdrawn'
    const letter = back ? await landWithdrawal(c, l, i.date, i.result === 'paid') : null
    c.db.tx(() => {
      if (back && i.dropFee && l.feeItemId) cancelItem(c, l.feeItemId, i.date)
      c.db.update('publicLandCases', l.id, { endedOn: i.date, result: i.result, note: i.note || null, ...(letter && { endId: file(c, l, letter, `Rücknahme ${landKinds[l.kind]} ${l.nr}`, i.date) }) })
    })
    c.audit('end', 'publicLandCase', l.id, i)
    return true
  }),
}
