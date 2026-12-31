import { z } from 'zod'
import { formatDate, formatMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type Certificate, certificateGaps, certificateLaw, certificateYears, contractCosts, emptyCertificate, emptyCertificateYear, questionsOf, staffMonths } from '../../../core/tax/reliefs/certificate.ts'
import type { Db } from '../../db.ts'
import { type Client, client, legalForms, zCents, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { addressOf } from './energySheets.ts'
import { type FormSection, section } from './form.ts'
import { type ProjectRow, projectOf } from './research.ts'

const text = (max: number) => z.string().trim().max(max)
const zOutside = z.object({ id: text(40), name: text(200), kind: text(200), legalForm: text(100), country: text(2), address: text(300) })
const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Monat fehlt')
const zMonths = z.number().min(0).max(10_000)
const zYear = z.number().int().min(2020).max(2100)
const zCertificate = z.object({
  field: text(200), previous: text(60), reasons: text(1_000), own: z.boolean(), contract: z.enum(['none', 'part', 'all']), cooperation: z.boolean(),
  common: text(5_000), goal: text(5_000), state: text(5_000), work: text(5_000), risk: text(5_000), use: text(500), keywords: z.array(text(80).min(1)).max(30),
  contractors: z.array(zOutside.extend({ unknown: z.boolean(), work: text(5_000), costs: z.record(z.coerce.number().int(), zCents.min(0)) })).max(50), partners: z.array(zOutside).max(50),
  packages: z.array(z.object({ title: text(200).min(1, 'Titel fehlt'), from: zMonth, to: zMonth, by: z.array(text(40)).max(50), months: zMonths, hours: z.number().min(0).max(1e6) })).max(100),
  assets: z.array(z.object({ name: text(200).min(1, 'Bezeichnung fehlt'), maker: text(200), model: text(200), count: z.number().int().min(1).max(10_000), why: text(2_000), price: zCents.min(0), year: zYear, packages: z.array(text(200)).max(100) })).max(50),
  years: z.array(z.object({ year: zYear, pay: zCents.min(0), science: zMonths, technical: zMonths, other: zMonths, ownHours: z.number().min(0).max(1e6), material: zCents.min(0), misc: zCents.min(0), aidPay: zCents.min(0), aidContracts: zCents.min(0) })).max(40),
})

/** Contracts already booked as research costs are a first proposal. */
const proposal = (db: Db, project: ProjectRow): Certificate => {
  const contracts = readRows('Forschungskosten', db.all<{ id: number; fiscalEnd: string; data: string }>("SELECT id, fiscalEnd, data FROM researchCosts WHERE projectId = ? AND kind = 'contract' ORDER BY id", [project.id]), (r) => ({ ...r, cost: JSON.parse(r.data) as { name: string; address: string; country: string; fee: number } }))
  return {
    ...emptyCertificate(), own: project.mode !== 'contract', contract: project.mode === 'contract' ? 'all' : contracts.length ? 'part' : 'none', cooperation: project.mode === 'cooperation',
    contractors: [...Map.groupBy(contracts, (c) => c.cost.name)].map(([name, list]) => ({ id: `c${list[0]!.id}`, name, kind: '', legalForm: '', country: list[0]!.cost.country, address: list[0]!.cost.address, unknown: false, work: '', costs: Object.fromEntries(list.map((c) => [Number(c.fiscalEnd.slice(0, 4)), c.cost.fee])) })),
  }
}
export function loadCertificate(db: Db, owner: Client, id: number) {
  const project = projectOf(db, owner.id, id)
  const saved = db.value<string>('SELECT application FROM researchProjects WHERE id = ?', [id])!
  const kept = saved !== '{}'
  const data: Certificate = kept ? { ...emptyCertificate(), ...readRow('Antrag auf die Bescheinigung', { id, saved }, (r) => JSON.parse(r.saved) as Certificate) } : proposal(db, project)
  const years = certificateYears(project, today())
  return { project, kept, data, years, gaps: certificateGaps(data, project, today()) }
}
export type CertificateData = ReturnType<typeof loadCertificate>
export const saveCertificate = (db: Db, owner: Client, id: number, data: Certificate): void => {
  db.update('researchProjects', projectOf(db, owner.id, id).id, { application: JSON.stringify(data) })
}

const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const yesNo = (v: boolean) => (v ? 'Ja' : 'Nein')
/** All answers in the order of the portal, for typing in. */
export function certificateForm(owner: Client, { project: p, data: c, years }: CertificateData): FormSection[] {
  const contractors = c.contract === 'none' ? [] : c.contractors
  const who = (id: string) => (id === 'own' ? owner.name : (contractors.find((x) => x.id === id)?.name ?? ''))
  const outside = (x: { name: string; kind: string; legalForm: string; country: string; address: string }): [string, string][] => [['Name', x.name], ['Art, Beziehung zum Antragsteller', x.kind], ['Rechtsform', x.legalForm], ['Land', x.country], ['Anschrift', x.address]]
  const rows = years.map((year) => c.years.find((y) => y.year === year) ?? emptyCertificateYear(year))
  return [
    section('Antragsteller', ['Name', owner.name], ['Rechtsform', legalForms[owner.legalForm]], ['Anschrift', addressOf(owner)], ['Steuernummer', owner.taxNumber], ['Wirtschaftszweig', owner.industry]),
    section('Allgemeine Angaben', ['Titel', p.title], ['Schon einmal beschieden', yesNo(Boolean(c.previous))], ['Vorhaben-ID', c.previous], ['Gründe für die erneute Einreichung', c.previous && c.reasons], ['Beginn', formatDate(p.start)], ['Voraussichtliches Ende', p.end && formatDate(p.end)], ['Forschungszweig mit Unterkategorie', c.field]),
    section('Tätigkeitsform', ['Eigenbetriebliche Tätigkeiten', yesNo(c.own)], ['In Auftrag gegeben', { none: 'Nein', part: 'Ja, teilweise', all: 'Ja, vollständig' }[c.contract]], ['In Kooperation', yesNo(c.cooperation)]),
    ...contractors.map((x, n) => section(`Auftragnehmer ${n + 1}`, ...(x.unknown ? [['Name', 'Zum Zeitpunkt der Antragstellung unbekannt'], ['Land', x.country]] as [string, string][] : outside(x)), ...years.map((year): [string, number] => [`Kosten ${year}`, x.costs[year] ?? 0]))),
    ...(c.cooperation ? c.partners.map((x, n) => section(`Kooperationspartner ${n + 1}`, ...outside(x))) : []),
    section('Inhaltliche Angaben', ...questionsOf(c).map((q): [string, string] => [`${q.label} (${c[q.key].length} von ${q.limit} Zeichen)`, c[q.key]]), ...contractors.map((x): [string, string] => [`Arbeiten von ${x.name || 'Auftragnehmer'} (${x.work.length} von ${certificateLaw.contractorLimit} Zeichen)`, x.work])),
    ...c.packages.map((w, n) => section(`Arbeitspaket ${n + 1}`, ['Titel', w.title], ['Von', formatMonth(w.from)], ['Bis', formatMonth(w.to)], ['Durchführung durch', w.by.map(who).filter(Boolean).join(', ')], ['Personenmonate', number(w.months)], ['Eigenleistung in Stunden', w.hours > 0 && number(w.hours)])),
    section('Verwertung und Schlagworte', ['Verwertung', c.use], ['Schlagworte', c.keywords.join(', ')]),
    ...c.assets.map((a, n) => section(`Wirtschaftsgut ${n + 1}`, ['Bezeichnung', a.name], ['Hersteller', a.maker], ['Modell', a.model], ['Stückzahl', String(a.count)], ['Beschreibung und Begründung', a.why], ['Arbeitspakete', a.packages.join(', ')], ['Kosten je Stück', a.price], ['Jahr der Anschaffung', String(a.year)])),
    ...rows.map((y) => {
      const contracted = contractCosts(c, y.year)
      return section(`Finanzieller und personeller Rahmen ${y.year}`, ['Personalkosten', y.pay], ['Personenmonate wissenschaftlich', number(y.science)], ['Personenmonate technisch', number(y.technical)], ['Personenmonate sonstige', number(y.other)], ['Eigenleistung in Stunden', y.ownHours > 0 && number(y.ownHours)], ['Sachkosten', y.material], ['Auftragskosten', c.contract !== 'none' && contracted], ['Sonstige Kosten', y.misc], ['Personalkosten mit anderer Förderung', y.aidPay || null], ['Auftragskosten mit anderer Förderung', y.aidContracts || null], ['Rahmen gesamt', y.pay + y.material + contracted + y.misc])
    }),
    ...(rows.length > 1 ? [section('Rahmen aller Jahre', ['Personalkosten', sum(rows.map((y) => y.pay))], ['Personenmonate', number(sum(rows.map(staffMonths)))], ['Rahmen gesamt', sum(rows.map((y) => y.pay + y.material + y.misc + contractCosts(c, y.year)))])] : []),
  ]
}
export const certificateNote = `Alle Antworten in der Reihenfolge des Portals der Bescheinigungsstelle, zum Übertragen. Das Programm sendet nichts: Die Bescheinigungsstelle veröffentlicht kein Datenformat. Stand der Fragen 10.02.2026.`

export const certificateApi = {
  certificate: client('steuern:read', { id: zId }, (c, i) => loadCertificate(c.db, c.client, i.id)),
  saveCertificate: client('steuern:write', { id: zId, data: zCertificate }, (c, i) => {
    saveCertificate(c.db, c.client, i.id, i.data)
    c.audit('update', 'researchApplication', i.id)
  }),
}
