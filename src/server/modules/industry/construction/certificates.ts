import { z } from 'zod'
import { addDays, addMonths, today } from '../../../../core/dates.ts'
import { buildRate } from '../../../../core/industry/construction/rates.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getPartner } from '../../invoicing/docs.ts'
import { requirePack } from '../store.ts'

export interface Certificate {
  id: number
  /** exemption: § 48b EStG. builder: USt 1 TG, § 13b Abs. 5 Satz 2 UStG. */
  kind: 'exemption' | 'builder'
  /** null: certificate of the client itself. */
  partnerId: number | null
  number: string | null
  office: string | null
  validFrom: string
  validTo: string
  /** Contract it is limited to. */
  onlyFor: string | null
  checkedOn: string | null
}
export type CertificateState = 'valid' | 'ending' | 'expired' | 'future'
const endingDays = 60
export const stateOf = (c: Pick<Certificate, 'validFrom' | 'validTo'>, day = today()): CertificateState => (c.validTo < day ? 'expired' : c.validFrom > day ? 'future' : c.validTo <= addDays(day, endingDays) ? 'ending' : 'valid')

export const certificates = (db: Db, clientId: number) =>
  db.all<Certificate & { partner: string | null; partnerKind: 'customer' | 'supplier' | null }>('SELECT z.*, p.name AS partner, p.kind AS partnerKind FROM buildCertificates z LEFT JOIN partners p ON p.id = z.partnerId WHERE z.clientId = ? ORDER BY z.partnerId IS NOT NULL, z.validTo, z.id', [clientId])
/** The certificate that covers a day. One without a limit to a single contract goes first. */
export const certificateOn = (list: Certificate[], kind: Certificate['kind'], partnerId: number | null, day: string): Certificate | null =>
  list.filter((c) => c.kind === kind && c.partnerId === partnerId && c.validFrom <= day && c.validTo >= day).sort((a, b) => Number(a.onlyFor !== null) - Number(b.onlyFor !== null))[0] ?? null

export interface Finding {
  kind: 'inputTax' | 'outputTax' | 'proof'
  entryId: number
  date: string
  doc1: string | null
  text: string | null
  partner: string
  partnerId: number
  net: number
}

/** Entries where § 13b UStG for construction work and the certificates do not fit together. */
export function reverseFindings(db: Db, c: Client, fy: FiscalYear): Finding[] {
  const list = certificates(db, c.id)
  const suppliers = new Set(db.all<{ partnerId: number }>('SELECT partnerId FROM buildPartners WHERE clientId = ?', [c.id]).map((r) => r.partnerId))
  const rows = db.all<Omit<Finding, 'kind'> & { partnerKind: string; vatCode: string }>(
    `SELECT e.id AS entryId, COALESCE(e.serviceDate, e.date) AS date, e.doc1, e.text, t.name AS partner, t.id AS partnerId, t.kind AS partnerKind, p.vatCode, ABS(SUM(p.vatBase)) AS net
     FROM postings p JOIN entries e ON e.id = p.entryId JOIN partners t ON t.clientId = e.clientId AND t.account IN (e.account, e.contra)
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.vatRole = 'base' AND p.vatCode IN ('VST19', 'VST7', 'UST19', 'UST7', 'RC13BAUS') AND e.reversalOf IS NULL AND e.id NOT IN (SELECT reversalOf FROM entries WHERE reversalOf IS NOT NULL)
     GROUP BY e.id, t.id, p.vatCode ORDER BY e.date, e.id`, [c.id, fy.id])
  const small = (r: { date: string; net: number }) => r.net <= buildRate('repairLimit', r.date)
  return rows.flatMap(({ partnerKind, vatCode, ...r }): Finding[] => {
    if (partnerKind === 'supplier') return vatCode.startsWith('VST') && suppliers.has(r.partnerId) && certificateOn(list, 'builder', null, r.date) && !small(r) ? [{ ...r, kind: 'inputTax' }] : []
    const proof = certificateOn(list, 'builder', r.partnerId, r.date)
    if (vatCode === 'RC13BAUS') return proof ? [] : [{ ...r, kind: 'proof' }]
    return vatCode.startsWith('UST') && proof && !small(r) ? [{ ...r, kind: 'outputTax' }] : []
  })
}

const pack = 'construction' as const
export const certificateApi = {
  buildCertificates: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    const list = certificates(c.db, c.clientId)
    const suppliers = c.db.all<{ partnerId: number; name: string; account: string; office: string | null; officeIban: string | null }>(
      'SELECT p.id AS partnerId, p.name, p.account, b.office, b.officeIban FROM buildPartners b JOIN partners p ON p.id = b.partnerId WHERE b.clientId = ? ORDER BY p.name', [c.clientId])
    return {
      rows: list.map((r) => ({ ...r, state: stateOf(r) })),
      suppliers: suppliers.map((s) => {
        const newest = list.filter((x) => x.kind === 'exemption' && x.partnerId === s.partnerId).at(-1)
        return { ...s, exemption: newest ? { state: stateOf(newest), validTo: newest.validTo } : null }
      }),
      builder: certificateOn(list, 'builder', null, today()) !== null,
    }
  }),
  buildSaveCertificate: client('rewe:write', {
    id: zId.optional(), kind: z.enum(['exemption', 'builder']), partnerId: zId.nullable(), number: z.string().trim().max(60).nullable(), office: z.string().trim().max(80).nullable(), validFrom: zDate, validTo: zDate,
    onlyFor: z.string().trim().max(120).nullable(), checkedOn: zDate.nullable(),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (i.validTo < i.validFrom) throw new AppError('Das Ende liegt vor dem Beginn.', 'validTo')
    const years = buildRate('builderYears', i.validFrom)
    if (i.kind === 'builder' && i.validTo > addMonths(i.validFrom, 12 * years)) throw new AppError(`Der Nachweis USt 1 TG gilt höchstens ${years} Jahre (§ 13b Abs. 5 Satz 2 UStG).`, 'validTo')
    const partner = i.partnerId ? getPartner(c.db, c.clientId, i.partnerId) : null
    if (partner && partner.kind !== (i.kind === 'exemption' ? 'supplier' : 'customer')) throw new AppError(i.kind === 'exemption' ? 'Eine Freistellungsbescheinigung gehört zu einem Lieferanten.' : 'Den Nachweis USt 1 TG legt ein Kunde vor.', 'partnerId')
    const { kind, partnerId, number, office, validFrom, validTo, onlyFor, checkedOn } = i
    const row = { kind, partnerId, number, office, validFrom, validTo, onlyFor, checkedOn }
    if (i.id && !c.db.value('SELECT id FROM buildCertificates WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Bescheinigung gibt es nicht.')
    const id = i.id ?? c.db.insert('buildCertificates', { clientId: c.clientId, ...row })
    if (i.id) c.db.update('buildCertificates', i.id, row)
    if (kind === 'exemption' && partnerId) c.db.run('INSERT INTO buildPartners (clientId, partnerId, office) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [c.clientId, partnerId, office])
    c.audit('save', 'buildCertificate', id, i)
    return { id }
  }),
  buildRemoveCertificate: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'buildCertificate', i.id)
    return c.db.run('DELETE FROM buildCertificates WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  /** Marks a supplier as a building firm. From then on § 48 EStG and § 13b UStG are watched for it. */
  buildSaveSupplier: client('rewe:write', { partnerId: zId, builder: z.boolean(), office: z.string().trim().max(80).nullable(), officeIban: z.string().trim().max(40).nullable() }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (getPartner(c.db, c.clientId, i.partnerId).kind !== 'supplier') throw new AppError('Bitte einen Lieferanten wählen.', 'partnerId')
    c.audit('save', 'buildSupplier', i.partnerId, i)
    if (!i.builder) return void c.db.run('DELETE FROM buildPartners WHERE clientId = ? AND partnerId = ?', [c.clientId, i.partnerId])
    c.db.run('INSERT INTO buildPartners (clientId, partnerId, office, officeIban) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET office = excluded.office, officeIban = excluded.officeIban', [c.clientId, i.partnerId, i.office, i.officeIban?.replace(/\s/g, '') || null])
  }),
  buildReverseCheck: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    return reverseFindings(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
}
