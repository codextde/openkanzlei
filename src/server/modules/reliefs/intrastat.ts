import { z } from 'zod'
import { sum } from '../../../core/money.ts'
import { endOfMonth, today } from '../../../core/dates.ts'
import { coreCsv, type Flow, groupLines, idevCsv, instatXml, type IntrastatLine, lineProblems, regionOf, type Sender, setupProblems } from '../../../core/tax/reliefs/intrastat.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { requireStaff } from '../portal/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { loadReport, saveReport, stamp } from './dutyReports.ts'
import { zIntrastatLine, zMonthKey } from './shapes.ts'

export interface StoredLine extends IntrastatLine {
  id: number
  entryId: number | null
  partner: string
  doc: string
}
const parsed = ({ data, ...row }: { id: number; entryId: number | null; partner: string; doc: string; data: string }): StoredLine => ({ ...(JSON.parse(data) as IntrastatLine), ...row })
const linesOf = (db: Db, clientId: number, month: string) => readRows('Intrastat-Meldezeile', db.all<{ id: number; entryId: number | null; partner: string; doc: string; data: string }>('SELECT id, entryId, partner, doc, data FROM intrastatLines WHERE clientId = ? AND month = ? ORDER BY flow, id', [clientId, month]), parsed)

interface Movement {
  entryId: number
  flow: Flow
  amount: number
  doc: string
  text: string
  partner: string
  country: string
  vatId: string
}
/** Goods from and to other member states as they are in the VAT return. */
const movements = (db: Db, clientId: number, month: string): Movement[] => db.all<Movement>(
  `SELECT p.entryId, CASE WHEN p.vatCode LIKE 'IGE%' THEN 'A' ELSE 'D' END AS flow, SUM(p.vatBase) AS amount, COALESCE(e.doc1, '') AS doc, COALESCE(e.text, '') AS text,
     COALESCE(a.name, '') AS partner, COALESCE(a.country, '') AS country, COALESCE(NULLIF(e.vatId, ''), a.vatId, '') AS vatId
   FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN partners a ON a.clientId = p.clientId AND a.account IN (e.account, e.contra)
   WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase = 'run' AND p.book IN ('all','hgb') AND p.vatRole = 'base' AND (p.vatCode LIKE 'IGE%' OR p.vatCode IN ('EUL','EULNF'))
   GROUP BY p.entryId, flow ORDER BY p.date, p.entryId`, { clientId, from: `${month}-01`, to: endOfMonth(`${month}-01`) })

/** Every movement once; code, origin and region are taken from the last line of the same partner. */
export function takeFromBooks(db: Db, c: Client, month: string): { added: number; credits: number } {
  const { data: setup } = loadReport(db, c, 'intrastat', 0)
  const known = new Set(db.all<{ key: string }>("SELECT flow || entryId AS key FROM intrastatLines WHERE clientId = ? AND entryId IS NOT NULL", [c.id]).map((r) => r.key))
  const found = movements(db, c.id, month).filter((m) => !known.has(`${m.flow}${m.entryId}`))
  const goods = found.filter((m) => m.amount > 0)
  for (const m of goods) {
    const before = m.partner ? db.one<{ data: string }>('SELECT data FROM intrastatLines WHERE clientId = ? AND flow = ? AND partner = ? ORDER BY month DESC, id DESC LIMIT 1', [c.id, m.flow, m.partner]) : null
    const last = before ? (JSON.parse(before.data) as IntrastatLine) : null
    const line: IntrastatLine = {
      flow: m.flow, code: last?.code ?? '', description: last?.description ?? m.text, state: m.country === 'DE' ? '' : m.country, origin: last?.origin ?? (m.flow === 'D' ? setup.origin : ''), region: last?.region ?? (setup.region || regionOf(c.state)),
      mass: null, units: null, nature: last?.nature ?? setup.nature, transport: last?.transport ?? setup.transport, invoiced: m.amount, statistical: null, vatId: m.flow === 'D' ? m.vatId.replace(/\s/g, '') : '',
    }
    db.insert('intrastatLines', { clientId: c.id, month, flow: m.flow, entryId: m.entryId, partner: m.partner, doc: m.doc, data: JSON.stringify(line) })
  }
  return { added: goods.length, credits: found.length - goods.length }
}

export function loadIntrastat(db: Db, c: Client, month: string) {
  const setup = loadReport(db, c, 'intrastat', 0)
  const lines = linesOf(db, c.id, month).map((l) => ({ ...l, problems: lineProblems(l, setup.data) }))
  const booked = movements(db, c.id, month)
  const flows = (['A', 'D'] as const).map((flow) => ({
    flow, books: sum(booked.filter((m) => m.flow === flow).map((m) => m.amount)), reported: sum(lines.filter((l) => l.flow === flow).map((l) => l.invoiced ?? 0)),
    open: booked.filter((m) => m.flow === flow && !lines.some((l) => l.flow === flow && l.entryId === m.entryId)).length,
  }))
  return { month, setup: { id: setup.id, version: setup.version, data: setup.data }, lines, flows, problems: setupProblems(setup.data), filed: setup.data.filed[month] ?? null }
}

const formats = { 'instat.xml': 'xml', 'idev.csv': 'idev', 'core.csv': 'core' } as const
export function intrastatFile(db: Db, c: Client, month: string, format: string): { name: string; text: string; mime: string } {
  const kind = formats[format as keyof typeof formats]
  if (!kind || !zMonthKey.safeParse(month).success) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
  const { setup: { data: setup }, lines: all, problems } = loadIntrastat(db, c, month)
  const open = all.filter((l) => l.problems.length).length
  if (!all.length) throw new AppError('In diesem Monat gibt es keine Warenbewegung. Melden Sie im Portal eine Fehlanzeige.')
  if (problems.length || open) throw new AppError(open ? `Bei ${open} Zeilen fehlen noch Angaben.` : `Es fehlt noch: ${problems.join('; ')}.`)
  const lines = groupLines<IntrastatLine>(all)
  if (kind === 'idev') return { name: `Intrastat ${month} IDEV.csv`, text: idevCsv(month, lines), mime: 'text/csv; charset=utf-8' }
  if (kind === 'core') return { name: `Intrastat ${month} CORE.csv`, text: coreCsv(setup, month, lines), mime: 'text/csv; charset=utf-8' }
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const of = (s: { name: string; street?: string | null; zip?: string | null; city?: string | null }): Sender => ({ name: s.name, street: s.street ?? '', zip: s.zip ?? '', city: s.city ?? '' })
  const { name, xml } = instatXml({ setup, sender: of(c), agent: of(firm), month, lines, now: stamp() })
  return { name, text: xml, mime: 'application/xml' }
}

const lineOf = (db: Db, clientId: number, id: number) => {
  if (!db.value('SELECT 1 FROM intrastatLines WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diese Zeile gibt es nicht.', undefined, 404)
}
export const intrastatApi = {
  intrastat: client('steuern:read', { month: zMonthKey }, (c, i) => { requireStaff(c.user); return loadIntrastat(c.db, c.client, i.month) }),
  takeIntrastat: client('steuern:write', { month: zMonthKey }, (c, i) => {
    requireStaff(c.user)
    const result = c.db.tx(() => takeFromBooks(c.db, c.client, i.month))
    c.audit('import', 'intrastat', null, { month: i.month, ...result })
    return result
  }),
  saveIntrastatLine: client('steuern:write', { id: zId.nullable(), month: zMonthKey, partner: z.string().trim().max(200), doc: z.string().trim().max(60), line: zIntrastatLine }, (c, i) => {
    requireStaff(c.user)
    const row = { month: i.month, flow: i.line.flow, partner: i.partner, doc: i.doc, data: JSON.stringify(i.line) }
    if (i.id) { lineOf(c.db, c.clientId, i.id); c.db.update('intrastatLines', i.id, row) }
    const id = i.id ?? c.db.insert('intrastatLines', { ...row, clientId: c.clientId })
    c.audit(i.id ? 'update' : 'create', 'intrastatLine', id, { month: i.month })
    return { id }
  }),
  removeIntrastatLine: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    lineOf(c.db, c.clientId, i.id)
    c.db.run('DELETE FROM intrastatLines WHERE id = ?', [i.id])
    c.audit('delete', 'intrastatLine', i.id)
  }),
  intrastatFiled: client('steuern:write', { month: zMonthKey, date: zDate.nullable() }, (c, i) => {
    requireStaff(c.user)
    if (i.date && i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    const { id, version, data } = loadReport(c.db, c.client, 'intrastat', 0)
    const { [i.month]: _, ...others } = data.filed
    c.db.tx(() => saveReport(c.db, c.client, { kind: 'intrastat', year: 0, id, version, data: { ...data, filed: i.date ? { ...others, [i.month]: i.date } : others } }, c.user.id))
    c.audit(i.date ? 'done' : 'reopen', 'intrastat', null, { month: i.month })
  }),
}
