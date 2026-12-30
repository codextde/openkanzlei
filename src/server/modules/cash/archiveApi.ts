import { z } from 'zod'
import { certifiedOn } from '../../../core/cash/tse/trust.ts'
import { admin, client, firm, zDate, zId } from '../../module.ts'
import { removeFile } from './archive.ts'
import { refreshComparisons } from './devices.ts'
import { checkOnline } from './revocation.ts'
import { listRoots } from './roots.ts'
import { tillFiles, tillFindings, tillLines, tillLinks, tillReceipt, tillReceipts, tillRegisters } from './service.ts'

const types: Record<string, string[] | undefined> = { sales: ['Beleg'], training: ['AVTraining'], other: ['AVRechnung', 'AVTransfer', 'AVBestellung', 'AVVorbestellung', 'AVBelegstorno', 'AVBelegabbruch', 'AVSachbezug', 'AVSonstige'] }
const span = { from: zDate, to: zDate, registerId: zId.optional() }

/** Procedures of the tab "Kassenarchiv". */
export const archiveApi = {
  archive: client('bank:read', {}, (c) => ({ files: tillFiles(c.db, c.clientId), registers: tillRegisters(c.db, c.clientId) })),
  findings: client('bank:read', span, (c, i) => tillFindings(c.db, c.clientId, i)),
  receipts: client('bank:read', { ...span, kind: z.enum(['all', 'sales', 'voids', 'training', 'other']).default('all'), search: z.string().trim().max(60).default(''), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(2000).default(200) }, (c, i) =>
    tillReceipts(c.db, c.clientId, { from: i.from, to: i.to, registerId: i.registerId, types: types[i.kind], voids: i.kind === 'voids', search: i.search }, { offset: i.offset, limit: i.limit })),
  receipt: client('bank:read', { id: zId }, (c, i) => {
    const receipt = tillReceipt(c.db, c.clientId, i.id)
    const { original, takenBackBy } = tillLinks(c.db, c.clientId, receipt)
    const short = (r: typeof original) => r && { id: r.id, number: r.number }
    return { ...receipt, lines: tillLines(c.db, c.clientId, [receipt.id]).get(receipt.id) ?? [], original: short(original), takenBackBy: short(takenBackBy) }
  }),
  /** Loads the revocation lists of the authorities named in the certificates. Nothing about the client goes out. */
  checkRevocation: client('bank:write', { id: zId }, async (c, i) => {
    const { results } = await checkOnline(c.db, c.clientId, i.id)
    c.audit('checkRevocation', 'tillFile', i.id, results)
    return { revoked: results.filter((r) => r.state === 'revoked').length, open: results.filter((r) => r.state === 'unchecked').length }
  }),
  roots: firm('bank:read', {}, (c) => ({ comparedOn: certifiedOn, rows: listRoots(c.db) })),
  removeRoot: admin({ id: zId }, (c, i) => {
    c.audit('delete', 'tseRoot', i.id, c.db.one('SELECT operator, page, fingerprint FROM tseRoots WHERE id = ?', [i.id]))
    c.db.remove('tseRoots', i.id)
    return true
  }),
  removeTillFile: client('bank:write', { id: zId }, (c, i) => {
    const { name, start, end } = removeFile(c.db, c.clientId, i.id)
    refreshComparisons(c.db, c.clientId)
    c.audit('delete', 'tillFile', i.id, { name, start, end })
    return true
  }),
}
