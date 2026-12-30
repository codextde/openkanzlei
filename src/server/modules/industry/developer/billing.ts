import { formatDate, today } from '../../../../core/dates.ts'
import { emptyLine } from '../../../../core/einvoice/sales.ts'
import { conditions } from '../../../../core/industry/developer/plan.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, type ClientCtx, zId } from '../../../module.ts'
import { store } from '../../costing/assignments.ts'
import { saveDraft, type SalesDoc, zDoc } from '../../invoicing/docs.ts'
import { onPosted } from '../../ledger/service.ts'
import { requirePack } from '../store.ts'
import { getSite, getUnit, isBilled, pack, type Site, type UnitSheet, unitSheets } from './sites.ts'

const exempt = 'Steuerfrei nach § 4 Nr. 9 Buchst. a UStG (Umsatz, der unter das Grunderwerbsteuergesetz fällt).'
const line = (name: string, details: string, net: number) => ({ ...emptyLine(), name, details, unit: 'LS', unitPrice: net, rate: 0 })

/** Who writes the invoice, and the day it carries. */
interface Writer { db: Db; client: Client; day: string; userId: number | null }
function draft(w: Writer, site: Site, u: UnitSheet, kind: 'advance' | 'final', lines: ReturnType<typeof line>[], o: { advances?: SalesDoc['advances']; closing?: string } = {}): number {
  const address = [site.street, [site.zip, site.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const doc = zDoc.parse({
    date: w.day, partnerId: u.partnerId, taxCase: u.sale === 'option' ? 'reverse' : 'exempt', exemptionReason: u.sale === 'option' ? null : exempt, lines, closing: o.closing || null,
    intro: `Kaufvertrag vom ${formatDate(u.contractOn!)}, ${u.name}${address ? `, ${address}` : ''}`, ...(kind === 'final' ? { deliveryDate: u.handoverOn } : {}),
  })
  return saveDraft(w.db, w.client, doc, { kind, advances: o.advances ?? [] }, w.userId)
}

// The invoice gets its number later, in the invoicing module. Its revenue still has to reach the building project.
onPosted((db, { client: c, entry }) => {
  const docId = Number(/^invoice:(\d+)$/.exec(entry.origin ?? '')?.[1] ?? 0)
  if (!docId || entry.cost2) return
  const nr = db.value<string>('SELECT s.nr FROM devUnits u JOIN devSites s ON s.id = u.siteId WHERE u.clientId = ? AND u.finalDocId = ?', [c.id, docId])
  if (nr) store(db, c.id, entry.id, [{ cost1: entry.cost1, cost2: nr, share: 1 }], 'rule', entry.createdBy)
})

const sheetOf = (w: Writer, unitId: number) => {
  const unit = getUnit(w.db, w.client.id, unitId)
  return { site: getSite(w.db, w.client.id, unit.siteId), u: unitSheets(w.db, w.client, { siteId: unit.siteId, day: w.day }).find((x) => x.id === unit.id)! }
}

/** The next instalment as a draft of the invoicing module, only when § 3 MaBV allows to ask for it. */
export function draftStage(w: Writer, stageId: number): number {
  const unitId = w.db.value<number>('SELECT unitId FROM devStages WHERE id = ? AND clientId = ?', [stageId, w.client.id])
  if (!unitId) throw new AppError('Diese Rate gibt es nicht.', undefined, 404)
  const { site, u } = sheetOf(w, unitId)
  const at = u.stages.findIndex((s) => s.id === stageId)
  const stage = u.stages[at]!
  if (!u.contractOn || !u.partnerId) throw new AppError('Bitte zuerst Käufer und Kaufvertrag eintragen.', 'contractOn')
  if (u.final && u.final.state !== 'planned') throw new AppError('Die Schlussrechnung enthält schon den ganzen Preis.')
  if (stage.bill.state !== 'planned') throw new AppError('Diese Rate haben Sie schon berechnet.')
  if (u.open.length) throw new AppError(`Noch keine Zahlung erlaubt (§ 3 Abs. 1 MaBV). Es fehlt: ${u.open.map((k) => conditions[k]).join('; ')}.`)
  if (!u.guaranteed && (!stage.reachedOn || stage.reachedOn > w.day)) throw new AppError('Dieser Bauabschnitt ist noch nicht fertig. Bitte zuerst den Baufortschritt eintragen (§ 3 Abs. 2 MaBV).')
  const lines = [line(`${at + 1}. Rate: ${stage.text}`.slice(0, 200), `${stage.percent.toLocaleString('de-DE')} % des Kaufpreises von ${formatEuro(u.total)}${u.extras.length ? ' mit Nachträgen' : ''}`, stage.target)]
  if (stage.amount !== stage.target) lines.push(line('Nachträge in früheren Raten', 'Anteil der Raten, die Sie vor der Änderung des Preises bekommen haben', stage.amount - stage.target))
  if (stage.kept) lines.push(line('Sicherheit nach § 650m Abs. 2 BGB', 'Behalten Sie bis zur vollständigen Fertigstellung ohne wesentliche Mängel ein.', -stage.kept))
  const docId = draft(w, site, u, 'advance', lines)
  w.db.update('devStages', stage.id, { docId, amount: stage.amount, kept: stage.kept })
  return docId
}

/** Full price at the handover with everything already paid taken off. Here the revenue arises. */
export function draftFinal(w: Writer, unitId: number): number {
  const { site, u } = sheetOf(w, unitId)
  if (u.final && u.final.state !== 'planned') throw new AppError('Zu dieser Einheit gibt es schon eine Schlussrechnung.')
  if (!u.handoverOn || !u.partnerId) throw new AppError('Der Umsatz entsteht mit der Übergabe. Bitte zuerst ihren Tag eintragen.', 'handoverOn')
  if (u.handoverOn > w.day) throw new AppError('Die Übergabe liegt noch in der Zukunft.', 'handoverOn')
  if (u.stages.some((s) => s.bill.state === 'draft')) throw new AppError('Zu dieser Einheit liegt noch ein Entwurf für eine Rate. Bitte ihn zuerst fertigstellen oder löschen.')
  const unpaid = u.stages.filter((s) => ['open', 'partial', 'missing'].includes(s.bill.state))
  if (unpaid.length) throw new AppError(`Noch nicht bezahlt: ${unpaid.map((s) => s.bill.doc1).join(', ')}. Bitte zuerst die Zahlung zuordnen oder die Rechnung stornieren, sonst steht der Betrag zweimal in den offenen Posten.`)
  const advances = u.stages.filter((s) => s.bill.docId && s.bill.paid > 0).map((s) => ({ docId: s.bill.docId!, number: s.bill.doc1!, date: s.bill.date!, gross: s.bill.paid, taxes: [{ rate: 0, basis: s.bill.paid, amount: 0 }] }))
  const later = sum(u.stages.filter((s) => !s.reachedOn && !isBilled(s.bill)).map((s) => s.amount))
  const kept = sum(u.stages.map((s) => s.kept))
  const waiting = [...(later ? [`${formatEuro(later)} werden erst mit den Bauabschnitten fällig, die noch fehlen.`] : []), ...(kept && !site.progress.done ? [`${formatEuro(kept)} Sicherheit behalten Sie bis zur vollständigen Fertigstellung ohne wesentliche Mängel.`] : [])]
  const docId = draft(w, site, u, 'final', [line(u.name, `Kaufpreis nach Vertrag, Übergabe am ${formatDate(u.handoverOn)}`, u.price), ...u.extras.map((e) => line(e.text, `Nachtrag vom ${formatDate(e.date)}`, e.amount))], { advances, closing: waiting.join(' ') })
  w.db.update('devUnits', u.id, { finalDocId: docId, earlierDocIds: JSON.stringify([...u.earlierDocIds, ...(u.finalDocId ? [u.finalDocId] : [])]) })
  return docId
}

function writer(c: ClientCtx): Writer {
  requirePack(c.db, c.clientId, pack)
  if (!c.can('auftrag:write', c.clientId)) throw new AppError('Dafür brauchen Sie das Recht „Rechnungen schreiben“.', undefined, 403)
  return { db: c.db, client: c.client, day: today(), userId: c.user.id }
}
export const billingApi = {
  devDraftStage: client('rewe:write', { stageId: zId }, (c, i) => {
    const w = writer(c)
    const docId = c.db.tx(() => draftStage(w, i.stageId))
    c.audit('create', 'devStage', docId, { stage: i.stageId })
    return { docId }
  }),
  devDraftFinal: client('rewe:write', { unitId: zId }, (c, i) => {
    const w = writer(c)
    const docId = c.db.tx(() => draftFinal(w, i.unitId))
    c.audit('create', 'devFinal', docId, { unit: i.unitId })
    return { docId }
  }),
}
