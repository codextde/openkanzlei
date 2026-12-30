import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { stateNames } from '../../../core/tax/deductions/bzstCsv.ts'
import { eeaCountries } from '../../../core/tax/deductions/foreign.ts'
import { AppError, client, type ClientCtx, type RouteCtx, zDate, zId } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import type { Partner } from '../ledger/service.ts'
import { requireStaff } from '../portal/service.ts'
import { settle } from './periods.ts'
import { type CertificateRow, getParty, nameOf, type PartyRow } from './store.ts'

const text = (max: number) => z.string().trim().max(max)
const partyShape = {
  id: zId.optional(), kind: z.enum(['foreign', 'builder']), partnerId: zId.nullable(), form: z.enum(['person', 'company', 'transparent']), salutation: z.enum(['Frau', 'Herr', 'Ohne']).nullable(),
  first: text(80), last: text(120), organisation: text(200), birthDate: zDate.nullable(), street: text(55), zip: text(10), city: text(50), country: z.string().length(2, 'Land fehlt'),
  eea: z.boolean(), foreignTin: text(120), bzstNumber: text(12), treatyRate: z.number().int().min(0).max(1_500, 'Über 15 % gibt es keine Ermäßigung').nullable(), taxNumber: text(30).nullable(), taxOffice: text(4).nullable(), state: text(2).nullable(), note: text(500).nullable(),
}
export type PartyInput = z.output<z.ZodObject<typeof partyShape>>

/** Changes the register and makes sure that returns and deadlines still fit. */
export function change(c: ClientCtx, action: string, entity: string, run: () => { id: number; data: unknown }): { id: number } {
  requireStaff(c.user)
  return c.db.tx(() => {
    const { id, data } = run()
    settle(c.db, c.client, c.user.id)
    c.audit(action, entity, id, data)
    return { id }
  })
}

export function saveParty(c: Pick<ClientCtx, 'db' | 'clientId'> & { user: { id: number } | null }, i: PartyInput): number {
  if (!nameOf(i).trim()) throw new AppError('Name fehlt.', i.form === 'person' ? 'last' : 'organisation')
  if (i.kind === 'foreign' && !(i.country in stateNames)) throw new AppError('Bitte einen Staat außerhalb Deutschlands wählen.', 'country')
  if (i.kind === 'foreign' && i.eea && !eeaCountries.includes(i.country)) throw new AppError('Der Wohnsitz oder Sitz liegt nicht in der EU oder im EWR.', 'eea')
  if (i.bzstNumber && !/^\d{12}$/.test(i.bzstNumber)) throw new AppError('Die Steuernummer beim BZSt hat zwölf Ziffern.', 'bzstNumber')
  if (i.partnerId && !c.db.value("SELECT id FROM partners WHERE id = ? AND clientId = ? AND kind = 'supplier'", [i.partnerId, c.clientId])) throw new AppError('Diesen Lieferanten gibt es nicht.', 'partnerId', 404)
  if (i.partnerId && c.db.value('SELECT id FROM withholdingParties WHERE clientId = ? AND kind = ? AND partnerId = ? AND id IS NOT ?', [c.clientId, i.kind, i.partnerId, i.id ?? null])) throw new AppError('Dieser Lieferant steht schon im Verzeichnis.', 'partnerId')
  const { id, ...values } = i
  const row = { ...values, eea: i.eea ? 1 : 0 }
  if (!id) return c.db.insert('withholdingParties', { ...row, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user?.id ?? null })
  if (getParty(c.db, c.clientId, id).kind !== i.kind) throw new AppError('Die Art lässt sich nicht ändern.')
  c.db.update('withholdingParties', id, row)
  return id
}

/** Contractor from the supplier's master data; an existing one is kept. */
export function partyOfPartner(c: ClientCtx, partnerId: number): number {
  const known = c.db.value<number>("SELECT id FROM withholdingParties WHERE clientId = ? AND kind = 'builder' AND partnerId = ?", [c.clientId, partnerId])
  if (known) return known
  const p = c.db.one<Partner>("SELECT * FROM partners WHERE id = ? AND clientId = ? AND kind = 'supplier'", [partnerId, c.clientId])
  if (!p) throw new AppError('Diesen Lieferanten gibt es nicht.', undefined, 404)
  return saveParty(c, { ...blank, kind: 'builder', partnerId, organisation: p.name.slice(0, 200), street: (p.street ?? '').slice(0, 55), zip: (p.zip ?? '').slice(0, 10), city: (p.city ?? '').slice(0, 50), country: p.country, taxNumber: p.taxNumber })
}
export const blank: PartyInput = { kind: 'foreign', partnerId: null, form: 'company', salutation: null, first: '', last: '', organisation: '', birthDate: null, street: '', zip: '', city: '', country: 'DE', eea: false, foreignTin: '', bzstNumber: '', treatyRate: null, taxNumber: null, taxOffice: null, state: null, note: null }

function getCertificate(c: Pick<ClientCtx, 'db'>, clientId: number, id: number): CertificateRow {
  const row = c.db.one<CertificateRow>('SELECT * FROM withholdingCertificates WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  return row
}

const certificateShape = {
  id: zId.optional(), partyId: zId, number: text(40).min(1, 'Nummer fehlt'), validFrom: zDate, validTo: zDate, receivedOn: zDate, onlyFor: text(200).nullable(), rate: z.number().int().min(0).max(1_500), share: z.number().int().min(0).max(10_000).nullable(),
  earlier: z.boolean(), checkedOn: zDate.nullable(), revokedOn: zDate.nullable(), orchestra: z.boolean().default(false),
}
export type CertificateInput = z.output<z.ZodObject<typeof certificateShape>>

/** Three years at most for construction (Merkblatt zum Steuerabzug bei Bauleistungen), five years under § 50c Abs. 2 Satz 4 EStG. */
export function saveCertificate(c: Pick<ClientCtx, 'db' | 'clientId'> & { user: { id: number } | null }, i: CertificateInput): number {
  const party: PartyRow = getParty(c.db, c.clientId, i.partyId)
  if (i.validTo < i.validFrom) throw new AppError('Das Ende liegt vor dem Beginn.', 'validTo')
  const orchestra = i.orchestra && party.kind === 'foreign'
  if (orchestra && party.form === 'person') throw new AppError('Der Kulturorchestererlass gilt für Orchester und andere Kulturvereinigungen, nicht für einzelne Personen.', 'orchestra')
  const years = party.kind === 'foreign' ? 5 : 3
  if (!orchestra && i.validTo > `${Number(i.validFrom.slice(0, 4)) + years}${i.validFrom.slice(4)}`) throw new AppError(`Eine Freistellungsbescheinigung gilt höchstens ${years} Jahre${party.kind === 'foreign' ? ' (§ 50c Abs. 2 Satz 4 EStG)' : ''}. Bitte das Ende prüfen.`, 'validTo')
  if (i.receivedOn > today()) throw new AppError('Bitte erst eintragen, wenn die Bescheinigung vorliegt.', 'receivedOn')
  if (i.onlyFor !== null && !i.onlyFor) throw new AppError('Bitte die Bauleistung nennen.', 'onlyFor')
  const values = { ...i, id: undefined, earlier: i.earlier && party.kind === 'foreign' ? 1 : 0, orchestra: orchestra ? 1 : 0, ...(party.kind === 'builder' || orchestra ? { rate: 0, share: null } : {}), ...(party.kind === 'foreign' ? { onlyFor: null } : {}) }
  if (!i.id) return c.db.insert('withholdingCertificates', { ...values, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user?.id ?? null })
  if (getCertificate(c, c.clientId, i.id).partyId !== i.partyId) throw new AppError('Diese Bescheinigung gehört zu einem anderen Empfänger.')
  c.db.update('withholdingCertificates', i.id, values)
  return i.id
}

export const partyApi = {
  saveParty: client('steuern:write', partyShape, (c, i) => change(c, i.id ? 'update' : 'create', 'withholdingParty', () => ({ id: saveParty(c, i), data: i }))),
  removeParty: client('steuern:write', { id: zId }, (c, i) => change(c, 'delete', 'withholdingParty', () => {
    const party = getParty(c.db, c.clientId, i.id)
    if (c.db.value('SELECT id FROM withholdingPayments WHERE partyId = ? LIMIT 1', [party.id]) || c.db.value('SELECT id FROM withholdingReturns WHERE clientId = ? AND key LIKE ? LIMIT 1', [c.clientId, `bau-${party.id}-%`])) throw new AppError('Dazu gibt es Zahlungen oder Anmeldungen. Bitte entfernen Sie zuerst diese.')
    c.db.remove('withholdingParties', party.id)
    return { id: party.id, data: party }
  })),
  saveCertificate: client('steuern:write', certificateShape, (c, i) => change(c, i.id ? 'update' : 'create', 'withholdingCertificate', () => ({ id: saveCertificate(c, i), data: i }))),
  removeCertificate: client('steuern:write', { id: zId }, (c, i) => change(c, 'delete', 'withholdingCertificate', () => {
    const row = getCertificate(c, c.clientId, i.id)
    c.db.remove('withholdingCertificates', row.id)
    return { id: row.id, data: row }
  })),
}

/** POST /withholding/:clientId/certificates/:id/file: the scan, kept for as long as the payments (Merkblatt zum Steuerabzug bei Bauleistungen). */
export async function uploadCertificate(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:write')
  requireStaff(c.user)
  const row = getCertificate(c, owner.id, Number(c.params.id))
  const file = (await c.req.formData()).get('file')
  if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei auswählen.')
  const party = getParty(c.db, owner.id, row.partyId)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const id = c.db.tx(() => {
    const documentId = saveDocument(c.db, { clientId: owner.id, name: file.name || 'Freistellungsbescheinigung', mime: file.type || 'application/octet-stream', bytes, kind: 'tax', status: 'filed', title: `Freistellungsbescheinigung ${nameOf(party)} bis ${formatDate(row.validTo)}`, date: row.receivedOn, partnerId: party.partnerId, partnerName: nameOf(party), source: 'upload', userId: c.user.id })
    c.db.update('withholdingCertificates', row.id, { documentId })
    c.audit('upload', 'withholdingCertificate', row.id, { documentId })
    return documentId
  })
  return Response.json({ id })
}
