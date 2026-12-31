import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatIban } from '../../../core/checks.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { type ClaimEntry, claimStatement } from '../../../core/legal/claim.ts'
import { attachmentFees, bailiffFees, type BailiffMeasure, type MeasureFee, titleStatement } from '../../../core/legal/enforcement.ts'
import { type FieldValues, type FormPerson, personKinds, personOf } from '../../../core/legal/forms/fields.ts'
import { attachmentApplication, attachmentOrder, bailiffForm, type EnforcementCase, settlements, thirdPartyKinds } from '../../../core/legal/forms/orderForms.ts'
import { statementSheets } from '../../../core/legal/forms/statementForm.ts'
import { titleKinds } from '../../../core/legal/labels.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { openNames } from '../files/service.ts'
import { reportPdf } from '../../pdf.ts'
import { small, table } from '../advisory/printKit.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { desk, legalSettings, matterOf, type MatterRow, openMatter, partOf, refundableVat, routeMatter } from './base.ts'
import { claimEntries, type ClaimRow } from './claimData.ts'
import { fileInto } from './files.ts'
import { inputTaxOf } from './inputTax.ts'
import { addNote, type PartyRow, partiesOf } from './matters.ts'
import { fillOfficialForm, type OfficialForm } from './officialForms.ts'

const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
const line = (max = 120) => z.string().trim().max(max)
const zPerson = z.object({ kind: z.enum(keys(personKinds)).nullable(), name: line(160).min(1, 'Name fehlt'), firstName: line(), street: line(), houseNumber: line(20), zip: line(12), city: line(80) })
const zParty = zPerson.extend({ registerCourt: line(80), registerNo: line(40), representative: line() })
const zOffice = z.object({ name: line(160).min(3, 'Empfänger fehlt'), street: line(), city: line() })
const common = {
  claimIds: z.array(zId).min(1, 'Bitte einen Titel wählen').max(2, 'Mehr als zwei Titel passen nicht in das Formular. Bitte einen zweiten Auftrag anlegen.'),
  creditor: zParty.extend({ noInputTax: z.boolean() }), debtor: zParty.extend({ birthDate: zDate.nullable() }), signer: line(), pay: z.enum(['client', 'trust', 'none']), papers: z.enum(['files', 'later', 'post']).nullable(), assurePower: z.boolean(), assureCopies: z.boolean(), note: line(110),
}
const zInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('bailiff'), ...common, office: zOffice, serve: z.boolean(), settlement: z.enum(keys(settlements)), minRate: zCents.positive().nullable(), seizure: z.boolean(), disclosure: z.enum(['none', 'direct', 'after']), arrest: z.boolean(), notice: z.boolean(), findAddress: z.boolean(), askEmployer: z.boolean(), askBanks: z.boolean(), askVehicles: z.boolean(),
  }),
  z.object({
    kind: z.literal('attachment'), ...common, court: zOffice, serveByCourt: z.boolean(), askThirdParty: z.boolean(), askPapers: z.boolean(), noticed: z.boolean(), stamp: line(30),
    thirdParties: z.array(zPerson.extend({ type: z.enum(keys(thirdPartyKinds)), ref: line(60), claim: line(300) })).min(1, 'Bitte einen Drittschuldner eintragen, zum Beispiel die Bank').max(3, 'Das Formular hat Platz für drei Drittschuldner'),
  }),
])
export type EnforcementInput = z.output<typeof zInput>

export interface EnforcementRow {
  id: number
  matterId: number
  input: string
  status: 'draft' | 'filed'
  filedOn: string | null
  documents: string
  /** Costs of this step, as they were when it went out. */
  costs: number | null
  createdAt: string
  createdBy: number | null
}
interface Titled extends ClaimRow {
  titleKind: NonNullable<ClaimRow['titleKind']>
  entries: ClaimEntry[]
}

/** Claims of this matter with a title, all against the same debtor. */
export function titledClaims(db: Db, matter: MatterRow, ids: number[]): Titled[] {
  const claims = ids.map((id) => {
    const row = db.one<ClaimRow>('SELECT * FROM legalClaims WHERE id = ? AND matterId = ?', [id, matter.id])
    if (!row) throw new AppError('Diese Forderung gibt es nicht.', 'claimIds', 404)
    if (!row.titleKind) throw new AppError(`„${row.title}“ hat noch keinen Titel. Bitte Urteil, Vollstreckungsbescheid oder Vergleich unter Grundlage eintragen.`, 'claimIds')
    return { ...row, titleKind: row.titleKind, entries: claimEntries(db, row.id) }
  })
  if (new Set(claims.map((c) => c.debtorId)).size > 1) throw new AppError('Diese Forderungen haben verschiedene Schuldner. Bitte getrennte Aufträge anlegen.', 'claimIds')
  return claims
}
interface Basis {
  kind: EnforcementInput['kind']
  claimIds: number[]
  noInputTax: boolean
  measures: BailiffMeasure[]
}
type Order = Pick<Extract<EnforcementInput, { kind: 'bailiff' }>, 'settlement' | 'seizure' | 'disclosure'>
const measuresOf = (i: Order): BailiffMeasure[] => (i.settlement === 'only' ? ['settlement'] : [...(i.seizure ? ['seizure' as const] : []), ...(i.disclosure === 'direct' ? ['disclosure' as const] : [])])
/** Ordered for the case that the seizure fails (§ 807 ZPO): no fee before that, so it is not in the statement either. */
const waits = (i: Order) => i.settlement !== 'only' && i.disclosure === 'after'

const basisOf = (i: EnforcementInput): Basis => ({ kind: i.kind, claimIds: i.claimIds, noInputTax: i.creditor.noInputTax, measures: i.kind === 'bailiff' ? measuresOf(i) : [] })

function calculate(db: Db, matter: MatterRow, i: Basis) {
  const on = today()
  const claims = titledClaims(db, matter, i.claimIds)
  const value = sum(claims.map((c) => claimStatement(c.entries, on, c.creditOrder).total))
  const vat = refundableVat(db, !i.noInputTax)
  const attachment = i.kind === 'attachment' ? attachmentFees(value, vat) : null
  const lawyer: MeasureFee[] = attachment ? [attachment.lawyer] : bailiffFees(value, i.measures, vat)
  const court = attachment?.court ?? 0
  const titles = claims.map((c) => titleStatement(c, on))
  let next = 1
  const sheets = titles.flatMap((t, n) => {
    const made = statementSheets(i.kind, t, { titleNo: claims.length > 1 ? n + 1 : null, firstNo: next, lawyer: n === 0 ? lawyer : [], court: n === 0 ? court : 0 })
    next += made.length
    return made
  })
  return { claims, value, lawyer, court, sheets, earlier: sum(titles.map((t) => t.earlier)) }
}
type Calculation = ReturnType<typeof calculate>
const costsOf = (s: Calculation) => s.court + sum(s.lawyer.map((f) => f.total))

interface Paper {
  key: string
  title: string
  make: () => Promise<Uint8Array>
}
/** The papers of one order, in the sequence they are sent. */
function papersOf(db: Db, matter: MatterRow, i: EnforcementInput, sums: Calculation): Paper[] {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const settings = legalSettings(db)
  const client = getClient(db, matter.clientId)
  const { claims, sheets } = sums
  const firmPerson = personOf(firm)
  const e: EnforcementCase = {
    creditor: i.creditor, debtor: i.debtor, lawyer: { ...firmPerson, kind: 'company', name: firm.name, firstName: '', phone: firm.phone ?? '', email: firm.email ?? '', safeId: settings.safeId, ref: matter.number, signer: i.signer },
    titles: claims.map((c) => ({ kind: titleKinds[c.titleKind], issuer: c.titleCourt ?? '', date: c.titleDate, ref: c.titleRef ?? '' })), statements: sheets.length,
    bank: i.pay === 'none' ? null : i.pay === 'client' ? { of: 'creditor', name: client.name, iban: formatIban(client.iban ?? ''), bic: client.bic ?? '', purpose: matter.number } : { of: 'lawyer', name: firm.name, iban: formatIban(settings.iban), bic: '', purpose: matter.number },
    place: firm.city ?? '', date: today(), papers: i.papers, hasPayments: claims.some((c) => c.entries.some((x) => x.kind === 'payment')), hasCosts: sums.earlier > 0, assurePower: i.assurePower, assureCopies: i.assureCopies,
  }
  const form = (key: string, title: string, no: OfficialForm, values: () => FieldValues): Paper => ({ key, title, make: () => fillOfficialForm(no, values()) })
  const main = i.kind === 'bailiff' ? [form('auftrag', 'Vollstreckungsauftrag', 1, () => bailiffForm(e, i))] : [form('antrag', 'Antrag Pfändungs- und Überweisungsbeschluss', 4, () => attachmentApplication(e, i)), form('beschluss', 'Entwurf Pfändungs- und Überweisungsbeschluss', 5, () => attachmentOrder(e, i))]
  return [
    ...main, ...sheets.map((s, n) => form(`aufstellung-${n + 1}`, `Forderungsaufstellung${sheets.length > 1 ? ` ${n + 1}` : ''}`, i.kind === 'bailiff' ? 6 : 7, () => s.values)),
    ...(e.hasCosts ? [{ key: 'kosten', title: 'Bisherige Vollstreckungskosten', make: () => costList(db, matter, claims) }] : []),
    ...(e.hasPayments ? claims.filter((c) => c.entries.some((x) => x.kind === 'payment')).map((c, n): Paper => ({ key: `zahlungen-${n + 1}`, title: `Zahlungen auf ${c.title}`, make: () => paymentList(db, matter, c) })) : []),
  ]
}
const listPdf = (db: Db, matter: MatterRow, title: string, content: Content[]) => reportPdf(db, getClient(db, matter.clientId), { title, subtitle: `Akte ${matter.number}, ${matter.title}`, content })
const costList = (db: Db, matter: MatterRow, claims: Titled[]) => {
  const costs = claims.flatMap((c) => c.entries.filter((x) => x.kind === 'cost' && x.costKind === 'enforcement'))
  return listPdf(db, matter, 'Aufstellung der bisherigen Vollstreckungskosten', [table(['Datum', 'Kosten', 'Betrag in €'], [...costs.map((x) => [formatDate(x.date), x.text, x.amount]), ['', 'Zusammen', sum(costs.map((x) => x.amount))]], { bold: [costs.length] }), small('Kosten der Zwangsvollstreckung, § 788 ZPO. Belege bitte beifügen (§ 754a Abs. 1 S. 2, § 829a Abs. 1 S. 3 ZPO).')])
}
const paymentList = (db: Db, matter: MatterRow, claim: Titled) => {
  const s = claimStatement(claim.entries, today(), claim.creditOrder)
  return listPdf(db, matter, 'Aufstellung der geleisteten Zahlungen', [
    table(['Datum', 'Zahlung', 'Betrag', 'auf Kosten', 'auf Zinsen', 'auf Hauptforderung'], s.lines.filter((x) => x.kind === 'payment').map((x) => [formatDate(x.date), x.text, -x.amount, -x.costs || null, -x.interest || null, -x.principal || null]), { widths: ['auto', '*', 'auto', 'auto', 'auto', 'auto'] }),
    small(claim.creditOrder === 'loan' ? 'Angerechnet nach § 497 Abs. 3 BGB.' : 'Angerechnet nach § 367 Abs. 1 BGB, soweit nichts anderes bestimmt war.'),
  ])
}

export const inputOf = (row: EnforcementRow) => readRow('Vollstreckungsauftrag', row, (r) => JSON.parse(r.input) as EnforcementInput)
export const rowOf = (c: Ctx, id: number, level: 'read' | 'write' = 'write') => partOf<EnforcementRow>(c, 'legalEnforcements', id, 'Diesen Auftrag', level)
const draftOf = (c: Ctx, id: number) => {
  const row = rowOf(c, id)
  if (row.status !== 'draft') throw new AppError('Dieser Auftrag ist verschickt und bleibt in der Akte.')
  return row
}
/** Steps whose fee arises only when the bailiff takes them. */
export const laterSteps = { disclosure: 'Vermögensauskunft nach erfolgloser Pfändung', inquiry: 'Auskünfte Dritter, § 802l ZPO' } as const
type LaterStep = keyof typeof laterSteps
export interface Booked {
  id: number
  step: LaterStep | 'bailiff'
  date: string
  text: string
  amount: Cents
}

export const orderedLater = (i: EnforcementInput): LaterStep[] => (i.kind !== 'bailiff' || i.settlement === 'only' ? [] : [...(waits(i) ? ['disclosure' as const] : []), ...(i.askEmployer || i.askBanks || i.askVehicles ? ['inquiry' as const] : [])])
/** 0.3 on what the title still gives, 2,000 euro at most (§ 25 Abs. 1 Nr. 4 RVG). */
export function laterFee(db: Db, matter: MatterRow, i: EnforcementInput, on: string): Cents {
  const value = sum(titledClaims(db, matter, i.claimIds).map((c) => claimStatement(c.entries, on, c.creditOrder).total))
  return value > 0 ? bailiffFees(value, ['disclosure'], refundableVat(db, !i.creditor.noInputTax))[0]!.total : 0
}
export function afterFiling(db: Db, matter: MatterRow, row: EnforcementRow, i: EnforcementInput): { booked: Booked[]; later: { step: LaterStep; fee: Cents }[] } {
  if (row.status !== 'filed') return { booked: [], later: [] }
  const booked = db.all<Booked>('SELECT id, step, date, text, amount FROM legalClaimEntries WHERE enforcementId = ? AND step IS NOT NULL ORDER BY date, id', [row.id])
  const open = orderedLater(i).filter((step) => !booked.some((b) => b.step === step))
  const fee = open.length ? laterFee(db, matter, i, today()) : 0
  return { booked, later: open.map((step) => ({ step, fee })) }
}

/** Everything the file already knows about an order; the user adds the office and what should happen. */
export function draftEnforcement(db: Db, matter: MatterRow, i: { claimIds: number[]; kind: EnforcementInput['kind'] }, signer: string): EnforcementInput {
  const [claim] = titledClaims(db, matter, i.claimIds)
  const client = getClient(db, matter.clientId)
  const debtor: PartyRow | undefined = partiesOf(db, matter.id).find((p) => p.id === claim!.debtorId)
  if (!debtor) throw new AppError('Bei dieser Forderung fehlt der Schuldner. Bitte unter Grundlage eintragen.')
  const person = client.legalForm === 'privat' ? { ...personOf(client), kind: null } : { ...personOf(client), kind: 'company' as const, name: client.name, firstName: '' }
  const base = {
    claimIds: i.claimIds, creditor: { ...partyOf(person, { registerCourt: client.registerCourt, registerNo: client.registerNumber, representative: client.contact }), noInputTax: !inputTaxOf(db, client, matter).deducts }, debtor: { ...partyOf(personOf(debtor), { representative: debtor.represented }), birthDate: null },
    signer, pay: legalSettings(db).iban ? ('trust' as const) : ('client' as const), papers: 'files' as const, assurePower: true, assureCopies: true, note: '',
  }
  return i.kind === 'bailiff'
    ? { kind: 'bailiff', ...base, office: { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht ', street: '', city: '' }, serve: false, settlement: 'none', minRate: null, seizure: true, disclosure: 'after', arrest: true, notice: false, findAddress: false, askEmployer: false, askBanks: false, askVehicles: false }
    : { kind: 'attachment', ...base, court: { name: 'Amtsgericht ', street: '', city: '' }, serveByCourt: true, askThirdParty: true, askPapers: true, noticed: false, stamp: '', thirdParties: [] }
}
const partyOf = (p: FormPerson, extra: { registerCourt?: string | null; registerNo?: string | null; representative?: string | null }) => ({ ...p, registerCourt: extra.registerCourt ?? '', registerNo: extra.registerNo ?? '', representative: p.kind === 'company' ? (extra.representative ?? '') : '' })

export const enforcementApi = {
  enforcements: desk('read', { matterId: zId }, (c, i) => {
    const matter = matterOf(c, i.matterId, 'read')
    const named = openNames(c)
    return readRows('Vollstreckung', c.db.all<EnforcementRow>('SELECT * FROM legalEnforcements WHERE matterId = ? ORDER BY id DESC', [matter.id]), (row) => {
      const input = inputOf(row)
      const sums = calculate(c.db, matter, basisOf(input))
      return {
        id: row.id, status: row.status, filedOn: row.filedOn, input, to: input.kind === 'bailiff' ? input.office.name : input.thirdParties.map((t) => t.name).join(', '), costs: row.costs ?? costsOf(sums), ...afterFiling(c.db, matter, row, input),
        papers: row.status === 'draft'
          ? papersOf(c.db, matter, input, sums).map((p) => ({ key: p.key, title: p.title, documentId: null }))
          : (JSON.parse(row.documents) as number[]).map((id) => ({ key: String(id), title: named(id, c.db.value<string>('SELECT title FROM documents WHERE id = ?', [id]) ?? ''), documentId: id })),
      }
    })
  }),
  enforcementDraft: desk('read', { matterId: zId, claimIds: z.array(zId).min(1).max(2), kind: z.enum(['bailiff', 'attachment']) }, (c, i) => draftEnforcement(c.db, matterOf(c, i.matterId, 'read'), i, c.user.name)),
  enforcementCosts: desk('read', { matterId: zId, claimIds: z.array(zId).min(1).max(2), kind: z.enum(['bailiff', 'attachment']), noInputTax: z.boolean(), settlement: z.enum(keys(settlements)).default('none'), seizure: z.boolean().default(false), disclosure: z.enum(['none', 'direct', 'after']).default('none') }, (c, i) => {
    const { value, lawyer, court, sheets } = calculate(c.db, matterOf(c, i.matterId, 'read'), { kind: i.kind, claimIds: i.claimIds, noInputTax: i.noInputTax, measures: measuresOf(i) })
    const vat = refundableVat(c.db, !i.noInputTax)
    return { value, lawyer, court, total: sum(sheets.map((s) => s.total)), later: i.kind === 'bailiff' && waits(i) ? bailiffFees(value, ['disclosure'], vat)[0]! : null }
  }),
  saveEnforcement: desk('write', { id: zId.optional(), matterId: zId, input: zInput }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    const { input } = i
    titledClaims(c.db, matter, input.claimIds)
    for (const [who, person] of [['Gläubiger', input.creditor], ['Schuldner', input.debtor]] as const) if (!person.kind) throw new AppError(`Bitte beim ${who} die Anrede wählen: Herr, Frau oder Unternehmen.`, who === 'Schuldner' ? 'debtor' : 'creditor')
    if (input.kind === 'bailiff' && waits(input) && !input.seizure) throw new AppError('Nach erfolgloser Pfändung geht nur mit einem Pfändungsauftrag. Bitte „Sachen pfänden“ einschalten oder die Vermögensauskunft sofort verlangen.')
    if (input.kind === 'bailiff' && !measuresOf(input).length) throw new AppError('Bitte wählen, was der Gerichtsvollzieher tun soll.')
    if (input.pay === 'trust' && !legalSettings(c.db).iban) throw new AppError('Es ist noch kein Anderkonto eingetragen (Verwaltung, Rechtsberatung).', 'pay')
    if (i.id) {
      const row = draftOf(c, i.id)
      if (row.matterId !== matter.id) throw new AppError('Diesen Auftrag gibt es nicht.', undefined, 404)
      c.db.update('legalEnforcements', row.id, { input: JSON.stringify(input) })
      return { id: row.id }
    }
    const id = c.db.insert('legalEnforcements', { matterId: matter.id, input: JSON.stringify(input), createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('create', 'legalEnforcement', id, { matterId: matter.id, kind: input.kind })
    return { id }
  }),
  removeEnforcement: desk('write', { id: zId }, (c, i) => {
    c.db.remove('legalEnforcements', draftOf(c, i.id).id)
    return true
  }),
  /** All papers go into the file; the costs of this step onto the claim account (§ 788 ZPO). */
  fileEnforcement: desk('write', { id: zId, filedOn: zDate, bookCosts: z.boolean() }, async (c, i) => {
    const row = draftOf(c, i.id)
    if (i.filedOn > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'filedOn')
    const matter = openMatter(c, row.matterId)
    const input = inputOf(row)
    const sums = calculate(c.db, matter, basisOf(input))
    const papers: { title: string; bytes: Uint8Array }[] = []
    for (const p of papersOf(c.db, matter, input, sums)) papers.push({ title: p.title, bytes: await p.make() })
    return c.db.tx(() => {
      const documentIds = papers.map((p) => fileInto(c.db, matter, { name: `Vollstreckung ${row.id} ${p.title}.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), bytes: p.bytes, title: p.title, userId: c.user.id }))
      c.db.update('legalEnforcements', row.id, { status: 'filed', filedOn: i.filedOn, documents: JSON.stringify(documentIds), costs: costsOf(sums) })
      if (i.bookCosts) {
        const book = (text: string, amount: number) => c.db.insert('legalClaimEntries', { claimId: input.claimIds[0], date: i.filedOn, kind: 'cost', text, amount, costKind: 'enforcement', createdAt: new Date().toISOString(), createdBy: c.user.id })
        for (const f of sums.lawyer) book(`Anwaltskosten ${f.label}, Nr. 3309 VV RVG`, f.total)
        if (sums.court) book('Gerichtskosten Pfändungsbeschluss, Nr. 2111 KV GKG', sums.court)
      }
      addNote(c.db, matter.id, 'sent', `${input.kind === 'bailiff' ? `Vollstreckungsauftrag an ${input.office.name}` : `Antrag auf Pfändungs- und Überweisungsbeschluss, Drittschuldner ${input.thirdParties.map((t) => t.name).join(', ')}`}, ${formatEuro(sum(sums.sheets.map((s) => s.total)))}`, c.user.id)
      c.audit('file', 'legalEnforcement', row.id, i)
      return { documentIds }
    })
  }),
}

export const enforcementRoutes = {
  'GET /legal/matters/:id/enforcements/:enforcement/:part': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const row = c.db.one<EnforcementRow>('SELECT * FROM legalEnforcements WHERE id = ? AND matterId = ?', [Number(c.params.enforcement), matter.id])
    if (row?.status === 'filed') throw new AppError('Dieser Auftrag ist verschickt. Die Formulare liegen als Dokumente in der Akte.')
    const input = row && inputOf(row)
    const paper = input && papersOf(c.db, matter, input, calculate(c.db, matter, basisOf(input))).find((p) => p.key === c.params.part)
    if (!paper) throw new AppError('Dieses Formular gibt es nicht.', undefined, 404)
    return fileResponse(await paper.make(), `${paper.title} ${matter.number.replace(/\W+/g, '-')}.pdf`, 'application/pdf', true)
  },
}
