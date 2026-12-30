import { z } from 'zod'
import { type ClearanceRhythm, clearanceRhythms } from '../../../core/payroll/insurerRecords.ts'
import { getClient, writeAudit } from '../../access.ts'
import { AppError, client, type Module, zDate } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { clearancePage, removeClearance, saveClearances, stopClearance } from './clearance.ts'
import { eubpSettings } from './eubp.ts'
import { clientOf, received } from './files.ts'

const zInsurer = z.string().regex(/^\d{8}$/)
const zKey = { insurer: zInsurer, createdAt: z.string().max(40) }
export const clearanceApi = {
  /** Applications for Unbedenklichkeitsbescheinigungen; they go out as files, the answers stand under "Rückmeldungen". */
  clearances: client('lohn:read', {}, (c) => clearancePage(c.db, c.client, eubpSettings(c.db, c.client).sender)),
  saveClearances: client('lohn:write', { insurers: z.array(zInsurer).min(1, 'Bitte mindestens eine Krankenkasse wählen.').max(100), rhythm: z.enum(Object.keys(clearanceRhythms) as [ClearanceRhythm]), start: zDate.nullable(), english: z.boolean() }, (c, i) => {
    saveClearances(c.db, getClient(c.db, c.clientId), i)
    c.audit('create', 'clearance', c.clientId, { insurers: i.insurers, rhythm: i.rhythm })
  }),
  removeClearance: client('lohn:write', zKey, (c, i) => {
    removeClearance(c.db, getClient(c.db, c.clientId), i)
    c.audit('delete', 'clearance', c.clientId, { insurer: i.insurer })
  }),
  stopClearance: client('lohn:write', { ...zKey, how: z.enum(['revoke', 'cancel']) }, (c, { how, ...key }) => {
    stopClearance(c.db, getClient(c.db, c.clientId), key, how)
    c.audit('cancel', 'clearance', c.clientId, { insurer: key.insurer, how })
  }),
}

export const clearanceRoutes: NonNullable<Module['routes']> = {
  /** The mandate that goes along with the applications. */
  'POST /payroll/:clientId/import/clearance-proof': async (c) => {
    const client = clientOf(c, 'write')
    const { name, bytes } = await received(c)
    if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new AppError('Die Vollmacht muss ein PDF sein.')
    if (bytes.byteLength > 3_000_000) throw new AppError('Das PDF ist größer als 3 MB.')
    const id = c.db.tx(() => {
      const id = saveDocument(c.db, { clientId: client.id, name, mime: 'application/pdf', bytes, kind: 'other', status: 'filed', title: 'Vollmacht für Unbedenklichkeitsbescheinigungen', source: 'svProof', userId: c.user.id })
      writeAudit(c.db, c.user.id, client.id, 'create', 'document', id, { source: 'svProof' })
      return id
    })
    return Response.json({ id })
  },
}
