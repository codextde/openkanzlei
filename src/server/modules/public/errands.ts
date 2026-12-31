import type { Content, TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { atNight, route, type VisitResult, visitResults } from '../../../core/public/enforcement.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { body, type Books, nextNumber, placeOfClient, requireOfficer, requirePartner, stored } from './base.ts'
import { charge, fileLetter, forAct, lawFor, requireCase, ruleOf } from './enforcement.ts'
import { seize, zThing } from './goods.ts'
import { receive } from './payments.ts'
import { claimTable, p } from './seizureLetters.ts'

export const zReport = z.object({ time: z.string(), place: z.string(), present: z.string(), goods: z.string(), permission: z.string(), km: z.number() })
interface ErrandRow {
  id: number
  nr: number
  reference: string
  partnerId: number
  officer: string
  date: string
  amount: number
  result: VisitResult | null
  doneOn: string | null
  report: string | null
  paid: number
  fee: number
  travel: number
  documentId: number | null
  reportId: number | null
}
/** Results without anybody at the door. */
const noVisit: VisitResult[] = ['before', 'withdrawn']
const place = (x: { street: string | null; zip: string | null; city: string | null }): string => [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
const line = (label: string): Content => ({ columns: [{ text: label, width: 'auto' }, { canvas: [{ type: 'line', x1: 6, y1: 11, x2: 220, y2: 11, lineWidth: 0.5 }], width: '*' }], margin: [0, 14, 0, 0] })
const facts = (rows: [string, string][]): Content => ({ layout: 'noBorders', margin: [0, 0, 0, 10], table: { widths: [120, '*'], body: rows.map(([label, text]) => [{ text: label, style: 'muted' }, text]) } })
const law = (text: string): Content => ({ text: text ? `Rechtsgrundlage: ${text}` : '', fontSize: 7.5, color: '#62646b', margin: [0, 14, 0, 0] })

/** Written order: without it nobody opens the door to an officer. */
function orderPdf(b: Books, e: ErrandRow): Promise<Uint8Array> {
  const c = requireCase(b, e.reference, e.date)
  const debtor = requirePartner(b, e.partnerId)
  return reportPdf(b.db, b.client, { title: `Vollstreckungsauftrag ${e.nr}`, subtitle: `Kassenzeichen ${formatReference(e.reference)}`, content: [
    facts([['Beauftragt', e.officer], ['Auftrag vom', formatDate(e.date)], ['Schuldner', debtor.name], ['Anschrift', place(debtor)], ...(c.office ? [['Auf Ersuchen von', c.office] as [string, string]] : [])]),
    p(`${e.officer} wird beauftragt, diese Beträge einzuziehen und, wenn nicht gezahlt wird, bewegliche Sachen zu pfänden. Auf Verlangen ist dieser Auftrag vorzuzeigen.`),
    claimTable(b, c),
    p('Zur Nachtzeit von 21 bis 6 Uhr und an Sonn- und Feiertagen braucht die Vollstreckung eine besondere Erlaubnis. Eine Wohnung darf gegen den Willen der Bewohner nur mit richterlicher Anordnung durchsucht werden.'),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!)] : []),
    line('Unterschrift und Dienstsiegel'), law(lawFor(b, 'order')),
  ] })
}
function reportOf(b: Books, e: ErrandRow): Promise<Uint8Array> {
  const debtor = requirePartner(b, e.partnerId)
  const r = stored(zReport, e.report, { time: '', place: '', present: '', goods: '', permission: '', km: 0 })
  return reportPdf(b.db, b.client, { title: 'Niederschrift über eine Vollstreckungshandlung', subtitle: `Auftrag ${e.nr}, Kassenzeichen ${formatReference(e.reference)}`, content: [
    facts([['Aufgenommen von', e.officer], ['Tag und Uhrzeit', `${formatDate(e.doneOn!)}, ${r.time} Uhr`], ['Ort', r.place], ['Schuldner', `${debtor.name}, ${place(debtor)}`], ['Anwesend', r.present || 'Niemand'], ['Gegenstand', `Vollstreckung von ${formatEuro(e.amount)}`], ...(r.permission ? [['Erlaubnis', r.permission] as [string, string]] : [])]),
    { text: 'Ergebnis', style: 'h2' }, p(visitResults[e.result!]),
    ...(r.goods ? [p(r.goods)] : []),
    ...(e.paid ? [p(`Entgegengenommen: ${formatEuro(e.paid)}. Darüber wurde eine Quittung erteilt.`)] : []),
    { table: { widths: ['*', 'auto'], body: [['Gebühr', moneyCell(e.fee)], ['Wegegeld', moneyCell(e.travel)]] }, layout: plainTable, margin: [0, 4, 0, 10] },
    ...(r.present ? [p('Vorgelesen oder zur Durchsicht vorgelegt und genehmigt:'), line('Unterschriften der Beteiligten'), p('Fehlt eine Unterschrift, ist der Grund hier zu nennen:'), line('Grund')] : []),
    line(`Unterschrift ${e.officer}`), law(lawFor(b, 'report')),
  ] })
}
/** The stops of a day in the order of streets. */
export function routePdf(b: Books, ids: number[]): Promise<Uint8Array> {
  const rows = b.db.all<ErrandRow & { name: string; street: string | null; zip: string | null; city: string | null; phone: string | null }>('SELECT e.*, p.name, p.street, p.zip, p.city, p.phone FROM publicErrands e JOIN partners p ON p.id = e.partnerId WHERE e.clientId = ? AND e.id IN (SELECT value FROM json_each(?))', [b.clientId, JSON.stringify(ids)])
  if (!rows.length) throw new AppError('Diese Aufträge gibt es nicht.')
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  return reportPdf(b.db, b.client, { title: 'Wegeliste', subtitle: [...new Set(rows.map((r) => r.officer))].join(', '), landscape: true, content: { fontSize: 8.5, layout: plainTable, table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*', '*', 'auto', 'auto', 'auto', 120], body: [
    [th('Nr.'), th('Anschrift'), th('Schuldner'), th('Kassenzeichen'), th('Auftrag'), th('Einzuziehen', true), th('Ergebnis, Uhrzeit, Betrag')],
    ...route(rows).map((r, i): TableCell[] => [String(i + 1), place(r) || 'Anschrift fehlt', { stack: [r.name, { text: r.phone ?? '', style: 'muted' }] }, formatReference(r.reference), String(r.nr), moneyCell(requireCase(b, r.reference).sums.total), { text: r.result ? visitResults[r.result] : '\n\n' }]),
  ] } } })
}

/** One written order for each case. */
export async function sendErrands(b: Books, i: { references: string[]; officer: string; date: string }): Promise<number[]> {
  const ids = b.db.tx(() => i.references.map((reference) => {
    if (b.db.value('SELECT 1 FROM publicErrands WHERE clientId = ? AND reference = ? AND result IS NULL', [b.clientId, reference])) throw new AppError(`Für ${formatReference(reference)} ist schon jemand unterwegs.`)
    const { partnerId, sums } = forAct(b, reference, i.date)
    return b.db.insert('publicErrands', { clientId: b.clientId, nr: nextNumber(b, 'publicErrands'), reference, partnerId, officer: i.officer, date: i.date, amount: sums.total, createdBy: b.userId })
  }))
  for (const id of ids) {
    const e = b.db.one<ErrandRow>('SELECT * FROM publicErrands WHERE id = ?', [id])!
    b.db.update('publicErrands', id, { documentId: fileLetter(b, await orderPdf(b, e), { name: `Vollstreckungsauftrag ${e.nr}`, title: `Vollstreckungsauftrag ${e.nr}`, reference: e.reference, date: e.date, partnerId: e.partnerId, amount: e.amount }) })
  }
  return ids
}

const zDone = {
  id: zId, result: z.enum(Object.keys(visitResults) as [VisitResult]), date: zDate, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Bitte die Uhrzeit angeben.').default('12:00'), place: z.string().trim().max(200).default(''), present: z.string().trim().max(300).default(''), goods: z.string().trim().max(2000).default(''),
  permission: z.string().trim().max(200).default(''), km: z.number().min(0).max(500).default(0), paid: zCents.min(0).default(0), account: z.string().default(''), fee: zCents.min(0).default(0), travel: zCents.min(0).default(0), things: z.array(zThing).max(100).default([]),
}
/** What happened at the door: record, costs, cash and the things under seal. */
export async function finishErrand(b: Books, i: z.output<z.ZodObject<typeof zDone>>): Promise<void> {
  const e = b.db.one<ErrandRow>('SELECT * FROM publicErrands WHERE id = ? AND clientId = ?', [i.id, b.clientId])
  if (!e) throw new AppError('Diesen Auftrag gibt es nicht.')
  if (e.result) throw new AppError('Dieser Auftrag ist schon erledigt.')
  if (i.date < e.date || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(e.date)} und heute.`, 'date')
  const visited = !noVisit.includes(i.result)
  if (visited && !i.permission && atNight(i.date, i.time, placeOfClient(b.client))) throw new AppError(`Zur Nachtzeit und an Sonn- und Feiertagen braucht die Vollstreckung eine Erlaubnis${lawFor(b, 'night') ? ` (${lawFor(b, 'night')})` : ''}. Bitte tragen Sie ein, wer sie erteilt hat.`, 'permission')
  if (i.result === 'seized' && i.goods.length < 3 && !i.things.length) throw new AppError('Bitte tragen Sie ein, was gepfändet wurde.', 'goods')
  if (i.result !== 'seized' && i.things.length) throw new AppError('Sachen gehören nur zum Ergebnis „Gepfändet“.', 'things')
  if (i.result === 'paid' && !i.paid) throw new AppError('Wie viel wurde gezahlt?', 'paid')
  if (!visited && i.paid) throw new AppError('Ohne Besuch wurde vor Ort nichts gezahlt.', 'paid')
  const goods = [i.goods, ...i.things.map((t) => `${t.name}, gewöhnlicher Wert ${formatEuro(t.value)}${t.metal ? `, Metallwert ${formatEuro(t.metal)}` : ''}: ${t.taken ? 'mitgenommen' : 'mit Pfandsiegel vor Ort gelassen'}`)].filter(Boolean).join('\n')
  b.db.tx(() => {
    seize(b, e, i.date, i.things)
    charge(b, e.reference, `Gebühr Vollstreckungsauftrag ${e.nr}`, i.fee, i.date)
    charge(b, e.reference, `Wegegeld Vollstreckungsauftrag ${e.nr}`, i.travel, i.date)
    if (i.paid) receive(b, { date: i.date, account: i.account, amount: i.paid, name: requirePartner(b, e.partnerId).name, text: `Vor Ort gezahlt, Auftrag ${e.nr}`, reference: e.reference })
    b.db.update('publicErrands', i.id, { result: i.result, doneOn: i.date, paid: i.paid, fee: i.fee, travel: i.travel, report: JSON.stringify({ time: i.time, place: i.place || place(requirePartner(b, e.partnerId)), present: i.present, goods, permission: i.permission, km: i.km } satisfies z.output<typeof zReport>) })
  })
  if (visited) {
    const done = b.db.one<ErrandRow>('SELECT * FROM publicErrands WHERE id = ?', [i.id])!
    b.db.update('publicErrands', i.id, { reportId: fileLetter(b, await reportOf(b, done), { name: `Niederschrift Auftrag ${e.nr}`, title: `Niederschrift zum Vollstreckungsauftrag ${e.nr}`, reference: e.reference, date: i.date, partnerId: e.partnerId }) })
  }
}

export const errandsApi = {
  errands: body('bank:read', { reference: z.string().optional() }, (c, i) => {
    const rows = c.db.all<ErrandRow & { name: string; street: string | null; zip: string | null; city: string | null }>('SELECT e.*, p.name, p.street, p.zip, p.city FROM publicErrands e JOIN partners p ON p.id = e.partnerId WHERE e.clientId = $c AND ($r IS NULL OR e.reference = $r) ORDER BY e.nr DESC LIMIT 1000', { c: c.clientId, r: i.reference })
    return [...route(rows.filter((r) => !r.result)), ...rows.filter((r) => r.result)]
  }),
  sendErrands: body('bank:write', { references: z.array(z.string()).min(1).max(200), officer: z.string().trim().min(3, 'Wer geht hin?').max(120), date: zDate }, async (c, i) => {
    requireOfficer(c, 'cash')
    const ids = await sendErrands(c, i)
    c.audit('create', 'publicErrand', null, { ...i, ids })
    return { ids }
  }),
  finishErrand: body('bank:write', zDone, async (c, i) => {
    requireOfficer(c, 'cash')
    await finishErrand(c, i)
    c.audit('finish', 'publicErrand', i.id, i)
    return true
  }),
}
