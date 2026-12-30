import { z } from 'zod'
import { equityColumns, equityRows, openRows } from '../../../core/costing/groupEquity.ts'
import { cashLines } from '../../../core/costing/groupFlow.ts'
import { groupPapers, groupQuestions, ownTables } from '../../../core/costing/groupNotes.ts'
import { AppError, firm, zCents, zDate, zId } from '../../module.ts'
import { requireGroup } from './members.ts'
import { finalProblem } from './groupDocument.ts'
import { assetTable, groupNotes } from './groupNotes.ts'
import { cashRows, equityTable, groupReportOf } from './groupReport.ts'
import { segmentTable, segmentTexts, stepTable, testTable } from './groupSegments.ts'
import { changeReport, reportData } from './groupStore.ts'

const key = { id: zId, end: zDate }
const zPaper = z.enum(['anhang', 'lage'])
const text = z.string().trim().min(2).max(120)
const cashIds = cashLines.map(([id]) => id) as [(typeof cashLines)[number][0], ...(typeof cashLines)[number][0][]]
const columnIds = equityColumns.map((c) => c.id) as [(typeof equityColumns)[number]['id'], ...(typeof equityColumns)[number]['id'][]]

export const groupReportApi = {
  groupReport: firm('abschluss:read', key, (c, i) => {
    const r = groupReportOf(c.db, requireGroup(c, i.id, 'read'), i.end)
    const { cashMoves, equityMoves } = reportData(c.db, i.id, i.end)
    const missing = { anhang: groupNotes(c.db, r, 'anhang').missing, lage: groupNotes(c.db, r, 'lage').missing }
    return {
      end: r.end, previousEnd: r.previousEnd, checks: r.checks, notes: r.sheet.notes, missing: { anhang: missing.anhang.length, lage: missing.lage.length }, problem: finalProblem(r, [...new Set([...missing.anhang, ...missing.lage])]), cash: cashRows(r), equity: equityTable(r.now), previousEquity: r.last && equityTable(r.last), assets: assetTable(r.assets), cashMoves, equityMoves,
      segments: r.segments && { tables: [segmentTable(r.segments.now), ...(r.segments.last ? [segmentTable(r.segments.last)] : []), stepTable(r.segments.now), testTable(r.segments.now)], texts: segmentTexts(c.db, r.segments.plan) },
      cashLines: cashLines.map(([id, section, label]) => ({ id, section, label })), equityLines: openRows.map((id) => ({ id, label: equityRows[id] })), equityColumns: equityColumns.filter((x) => !['currency', 'result', 'minorityResult', 'minorityCurrency'].includes(x.id)).map((x) => ({ id: x.id, label: x.side === 'minority' ? 'Nicht beherrschende Anteile' : x.label })),
    }
  }),
  saveCashMove: firm('abschluss:write', { ...key, from: z.enum(cashIds), to: z.enum(cashIds), amount: zCents.positive(), text }, (c, { id, end, ...move }) => {
    requireGroup(c, id, 'write')
    if (move.from === move.to) throw new AppError('Bitte zwei verschiedene Zeilen wählen.', 'to')
    changeReport(c.db, id, end, c.user.id, (d) => void d.cashMoves.push(move))
    c.audit('save', 'groupReport', id, { end, ...move })
    return true
  }),
  saveEquityMove: firm('abschluss:write', { ...key, column: z.enum(columnIds), from: z.enum(openRows), to: z.enum(openRows), amount: zCents.positive(), text }, (c, { id, end, ...move }) => {
    requireGroup(c, id, 'write')
    if (move.from === move.to) throw new AppError('Bitte zwei verschiedene Zeilen wählen.', 'to')
    changeReport(c.db, id, end, c.user.id, (d) => void d.equityMoves.push(move))
    c.audit('save', 'groupReport', id, { end, ...move })
    return true
  }),
  removeGroupMove: firm('abschluss:write', { ...key, kind: z.enum(['cash', 'equity']), index: z.number().int().min(0) }, (c, i) => {
    requireGroup(c, i.id, 'write')
    changeReport(c.db, i.id, i.end, c.user.id, (d) => void (i.kind === 'cash' ? d.cashMoves : d.equityMoves).splice(i.index, 1))
    c.audit('delete', 'groupMove', i.id, i)
    return true
  }),
  groupNotes: firm('abschluss:read', { ...key, paper: zPaper }, (c, i) => groupNotes(c.db, groupReportOf(c.db, requireGroup(c, i.id, 'read'), i.end), i.paper)),
  saveGroupAnswers: firm('abschluss:write', {
    ...key, flags: z.record(z.string(), z.boolean().nullable()).optional(), values: z.record(z.string().regex(/^\w{1,60}$/), z.string().max(4000).nullable()).optional(), tables: z.record(z.string(), z.array(z.array(z.string().max(300)).max(8)).max(60)).optional(),
  }, (c, i) => {
    requireGroup(c, i.id, 'write')
    if (Object.keys(i.flags ?? {}).some((f) => !(f in groupQuestions)) || Object.keys(i.tables ?? {}).some((t) => !(t in ownTables))) throw new AppError('Diese Angabe gibt es nicht.')
    changeReport(c.db, i.id, i.end, c.user.id, (d) => {
      for (const [name, value] of Object.entries(i.flags ?? {})) value === null ? delete d.flags[name] : (d.flags[name] = value)
      for (const [name, value] of Object.entries(i.values ?? {})) value === null || value.trim() === '' ? delete d.values[name] : (d.values[name] = value.trim())
      for (const [name, rows] of Object.entries(i.tables ?? {})) d.tables[name] = rows.filter((row) => row.some((cell) => cell.trim() !== ''))
    })
    c.audit('save', 'groupReport', i.id, i)
    return true
  }),
  editGroupBlock: firm('abschluss:write', { ...key, paper: zPaper, block: z.string().max(60).nullable(), section: z.string().max(40), title: z.string().trim().min(2).max(160), text: z.string().trim().max(8000).nullable(), included: z.boolean() }, (c, i) => {
    requireGroup(c, i.id, 'write')
    const { blocks, sections } = groupPapers[i.paper]
    if (!(i.section in sections)) throw new AppError('Diesen Abschnitt gibt es nicht.', 'section')
    changeReport(c.db, i.id, i.end, c.user.id, (d) => {
      if (i.block && blocks.some((b) => b.id === i.block)) d.blocks[i.block] = { title: i.title, text: i.text || null, included: i.included }
      else if (!i.text) throw new AppError('Der Text fehlt.', 'text')
      else if (!i.block) d.own.push({ id: `eigen.${Math.max(0, ...d.own.map((o) => Number(o.id.slice(6)))) + 1}`, section: i.section, title: i.title, text: i.text })
      else {
        const own = d.own.find((o) => o.id === i.block)
        if (!own) throw new AppError('Diesen Text gibt es nicht.')
        Object.assign(own, { title: i.title, text: i.text })
      }
    })
    c.audit('save', 'groupNote', i.id, i)
    return true
  }),
  resetGroupBlock: firm('abschluss:write', { ...key, block: z.string().max(60) }, (c, i) => {
    requireGroup(c, i.id, 'write')
    changeReport(c.db, i.id, i.end, c.user.id, (d) => {
      delete d.blocks[i.block]
      d.own = d.own.filter((o) => o.id !== i.block)
    })
    c.audit('delete', 'groupNote', i.id, i)
    return true
  }),
}
