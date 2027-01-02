import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import pack from '../../../../package.json' with { type: 'json' }
import { addMonths, diffDays, endOfMonth, formatDate, localDay, today } from '../../../core/dates.ts'
import { type Answers, asked, buildDocument, changesBetween, type Facts, missing, type Section, versionLine } from '../../../core/exchange/procedureDoc.ts'
import { isChief, levelsAt, loadUser, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, areas, client, type Client, fileResponse, legalForms, type Permissions, type RouteCtx, zDate } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { fiscalYears } from '../clients/index.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import type { BatchOrigin } from '../ledger/service.ts'
import { settingsOf } from '../invoicing/settings.ts'
import type { BackupSettings } from '../system/backup.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { securitySettings } from '../system/security.ts'
import { originNames } from './auditTables.ts'

const sources: Record<string, string> = { upload: 'Hochladen im Programm', camera: 'Foto mit dem Handy', mail: 'E-Mail-Postfach', portal: 'Mandantenportal', api: 'Schnittstelle', import: 'Übernahme aus einem anderen Programm', erechnung: 'Elektronische Rechnung' }
const vatNames = { soll: 'nach vereinbarten Entgelten (Soll)', ist: 'nach vereinnahmten Entgelten (Ist)', none: 'keine steuerpflichtigen Umsätze' }
const periodNames = { month: 'monatlich', quarter: 'vierteljährlich', year: 'nur Jahreserklärung', none: 'keine' }

/** What the program knows about the client and its own set-up. */
export function gatherFacts(db: Db, c: Client): Facts {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: 'Kanzlei' })
  const chart = getChart(db, c)
  const since = addMonths(today(), -12)
  const levels = { read: 'lesen', write: 'bearbeiten', commit: 'festschreiben', none: '' }
  const rights = (perms: Permissions) => Object.entries(perms).filter(([, l]) => l && l !== 'none').map(([a, l]) => `${areas[a as keyof typeof areas]} (${levels[l!]})`).join(', ') || 'keine'
  const people = [
    ...db.all<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' AND active = 1 ORDER BY name").flatMap(({ id }) => {
      const user = loadUser(db, id)!
      const text = rights(levelsAt(db, user, c.id))
      return text === 'keine' ? [] : [{ name: user.name, side: 'firm' as const, rights: isChief(user) ? 'alle' : text }]
    }),
    ...db.all<{ name: string; perms: string }>("SELECT u.name, a.perms FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.clientId = ? AND u.kind = 'client' AND u.active = 1 ORDER BY u.name", [c.id]).map((u) => ({ name: u.name, side: 'client' as const, rights: rights(json<Permissions>(u.perms, {})) })),
  ]
  const lags = db.all<{ month: string; at: string }>("SELECT substr(\"end\", 1, 7) AS month, MAX(committedAt) AS at FROM batches WHERE clientId = ? AND status = 'committed' AND committedAt IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT 12", [c.id]).map((b) => Math.max(0, diffDays(endOfMonth(`${b.month}-01`), localDay(b.at)))).sort((a, b) => a - b)
  const usedSales = db.value('SELECT 1 FROM salesDocs WHERE clientId = ? LIMIT 1', [c.id]) !== null
  const sales = settingsOf(c)
  const backup = getSetting<BackupSettings | null>(db, 'backup', null)
  const force = securitySettings(db).force
  const cash = new Set(db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ? AND date >= ?', [c.id, since]).map((r) => r.account))
  return {
    company: { name: c.name, legalForm: legalForms[c.legalForm], address: [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '–', taxNumber: c.taxNumber, vatId: c.vatId, industry: c.industry, contact: c.contact },
    firm: { name: firm.name, address: [firm.street, [firm.zip, firm.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') },
    books: { chart: c.chart.toUpperCase(), accountLength: c.accountLength, profit: c.profitMethod === 'bilanz' ? 'Bilanz' : 'Einnahmenüberschussrechnung', vat: vatNames[c.vatMethod], vatPeriod: periodNames[c.vatPeriod], years: fiscalYears(db, c.id).map((y) => y.name), costCenters: db.value<number>('SELECT COUNT(*) FROM costCenters WHERE clientId = ?', [c.id]) ?? 0 },
    origins: db.all<{ origin: BatchOrigin }>("SELECT b.origin FROM entries e JOIN batches b ON b.id = e.batchId WHERE e.clientId = ? AND e.date >= ? AND b.origin <> 'opening' GROUP BY b.origin ORDER BY COUNT(*) DESC", [c.id, since]).map((r) => originNames[r.origin]),
    lockDays: lags.length ? lags[Math.floor(lags.length / 2)]! : null,
    documents: {
      ways: db.all<{ source: string }>('SELECT source FROM documents WHERE clientId = ? AND createdAt >= ? AND deletedAt IS NULL GROUP BY source ORDER BY COUNT(*) DESC', [c.id, since]).flatMap((r) => sources[r.source] ?? []),
      mailbox: db.value<string>('SELECT user FROM documentMailboxes WHERE clientId = ? AND active = 1', [c.id]), approvals: db.value('SELECT 1 FROM approvalSteps WHERE clientId = ? LIMIT 1', [c.id]) !== null,
    },
    invoices: usedSales ? { number: sales.patterns.invoice ?? null, format: { zugferd: 'ZUGFeRD', xrechnung: 'XRechnung', pdf: 'PDF' }[sales.format as string] ?? sales.format } : null,
    cash: chart.all().filter((a) => a.cash && cash.has(a.nr)).map((a) => ({ account: a.nr, name: a.name })),
    bank: db.all<{ name: string; iban: string | null }>('SELECT name, iban FROM bankAccounts WHERE clientId = ? AND active = 1 ORDER BY id', [c.id]),
    payroll: db.value<number>("SELECT COUNT(*) FROM employees WHERE clientId = ? AND state = 'active' AND (\"end\" IS NULL OR \"end\" >= ?)", [c.id, today()]) ?? 0,
    assets: db.value('SELECT 1 FROM assets WHERE clientId = ? LIMIT 1', [c.id]) !== null,
    people,
    security: {
      twoFactor: { none: 'Ein zweiter Faktor lässt sich je Zugang einschalten.', staff: 'Für die Kanzlei ist ein zweiter Faktor Pflicht.', all: 'Ein zweiter Faktor ist für alle Pflicht.' }[force],
      backup: backup?.enabled ? `Jede Nacht ab ${backup.hour} Uhr entsteht eine verschlüsselte Sicherung von Datenbank und Belegen. Aufgehoben werden ${backup.daily} tägliche und ${backup.monthly} monatliche Stände.` : null,
    },
    program: `OpenKanzlei, Version ${pack.version}`,
  }
}

interface Version {
  id: number
  version: number
  status: 'draft' | 'final'
  answers: string
  facts: string | null
  changes: string | null
  validFrom: string | null
  documentId: number | null
  createdAt: string
  finalAt: string | null
  by: string | null
}
const versions = (db: Db, clientId: number) => db.all<Version>('SELECT p.*, u.name AS "by" FROM procedureDocs p LEFT JOIN users u ON u.id = COALESCE(p.finalBy, p.createdBy) WHERE p.clientId = ? ORDER BY p.version DESC', [clientId])
const answersOf = (v: Version | undefined): Answers => (v ? readRow('Verfahrensdokumentation', v, () => json<Answers>(v.answers, {})) : {})
const sectionsOf = (v: Version) => buildDocument(readRow('Verfahrensdokumentation', v, () => json<Facts>(v.facts, null as never)), answersOf(v))

async function finish(db: Db, client: Client, validFrom: string, userId: number): Promise<{ version: number }> {
  const facts = gatherFacts(db, client)
  const list = versions(db, client.id)
  const draft = list.find((v) => v.status === 'draft')
  const last = list.find((v) => v.status === 'final')
  const answers = answersOf(draft ?? last)
  const open = missing(facts, answers)
  if (open.length) throw new AppError(`Bitte noch ausfüllen: ${open.join(', ')}.`)
  if (last && validFrom < last.validFrom!) throw new AppError(`Die letzte Fassung gilt ab dem ${formatDate(last.validFrom)}. Eine neue kann nicht davor beginnen.`, 'validFrom')
  const sections = buildDocument(facts, answers)
  const changes = last ? changesBetween(sectionsOf(last), sections) : ['Erste Fassung']
  if (!changes.length) throw new AppError('Seit der letzten Fassung hat sich nichts geändert.')
  const version = draft?.version ?? (last?.version ?? 0) + 1
  const history = [{ version, validFrom, changes }, ...list.filter((v) => v.status === 'final').map((v) => ({ version: v.version, validFrom: v.validFrom!, changes: json<string[]>(v.changes, []) }))]
  const bytes = await pdf(db, client, sections, versionLine(version, validFrom), history)
  return db.tx(() => {
    const documentId = saveDocument(db, { clientId: client.id, name: `Verfahrensdokumentation ${version}.pdf`, mime: 'application/pdf', bytes, kind: 'report', status: 'filed', folder: 'Verfahrensdokumentation', title: `Verfahrensdokumentation, Fassung ${version}`, date: validFrom, source: 'exchange', userId })
    const now = new Date().toISOString()
    const row = { status: 'final', facts: JSON.stringify(facts), changes: JSON.stringify(changes), validFrom, documentId, finalAt: now, finalBy: userId }
    if (draft) db.update('procedureDocs', draft.id, row)
    else db.insert('procedureDocs', { clientId: client.id, version, answers: JSON.stringify(answers), createdAt: now, createdBy: userId, ...row })
    writeAudit(db, userId, client.id, 'finish', 'procedureDoc', version, { validFrom, changes })
    return { version }
  })
}

export async function finishDemoProcedure(db: Db, client: Client, userId: number): Promise<void> {
  const answers: Answers = {
    responsible: 'Jonas Brandt, Geschäftsführer', deputy: 'Petra Brandt, Büro', purpose: 'Bau- und Möbeltischlerei in Schwäbisch Hall mit Werkstatt und eigener Montage. Kunden sind Betriebe, Gemeinden und Privatleute in der Region.', paper: 'destroy',
    scanner: 'Petra Brandt, jeden Freitag, mit der Handy-Kamera über das Portal', scanCheck: 'Vier Augen: Das Büro prüft Lesbarkeit und Vollständigkeit am Bildschirm, das Papier bleibt bis zum Monatsabschluss liegen', handover: 'weekly', invoiceTool: 'OpenKanzlei', invoiceNumbers: 'Jahr und laufende Nummer, zum Beispiel 2026-014',
    cashKind: 'petty', cashCount: 'Petra Brandt am letzten Arbeitstag des Monats', timeRecords: 'Stundenzettel je Auftrag, Übertrag in die Zeiterfassung am Folgetag', controls: 'Eingangsrechnungen über 1.000 € zeichnet Jonas Brandt ab', operator: 'Sommer & Partner Steuerberatung, eigener Server in der Kanzlei', restore: '',
  }
  db.insert('procedureDocs', { clientId: client.id, version: 1, status: 'draft', answers: JSON.stringify(answers), createdAt: new Date().toISOString(), createdBy: userId })
  await finish(db, client, today(), userId)
}

export const procedureApi = {
  procedureDoc: client('stammdaten:read', {}, (c) => {
    const list = versions(c.db, c.clientId)
    const draft = list.find((v) => v.status === 'draft')
    const last = list.find((v) => v.status === 'final')
    const facts = gatherFacts(c.db, c.client)
    const answers = answersOf(draft ?? last)
    const sections = buildDocument(facts, answers)
    return {
      answers, sections, questions: asked(facts, answers).map(({ when: _, ...q }) => q), missing: missing(facts, answers), changes: last ? changesBetween(sectionsOf(last), sections) : [],
      versions: readRows('Verfahrensdokumentation', list.filter((v) => v.status === 'final'), (v) => ({ version: v.version, validFrom: v.validFrom!, by: v.by, finalAt: v.finalAt!, changes: json<string[]>(v.changes, []) })),
    }
  }),
  saveProcedure: client('stammdaten:write', { answers: z.record(z.string().max(30), z.string().max(3000)) }, (c, i) => {
    const list = versions(c.db, c.clientId)
    const draft = list.find((v) => v.status === 'draft')
    if (draft) c.db.update('procedureDocs', draft.id, { answers: JSON.stringify(i.answers) })
    else c.db.insert('procedureDocs', { clientId: c.clientId, version: (list[0]?.version ?? 0) + 1, status: 'draft', answers: JSON.stringify(i.answers), createdAt: new Date().toISOString(), createdBy: c.user.id })
    return true
  }),
  /** Fixes the current state as a version of its own and files the PDF. */
  finishProcedure: client('stammdaten:write', { validFrom: zDate }, (c, i) => finish(c.db, c.client, i.validFrom, c.user.id)),
  dropProcedureDraft: client('stammdaten:write', {}, (c) => c.db.run("DELETE FROM procedureDocs WHERE clientId = ? AND status = 'draft'", [c.clientId]).changes > 0),
}

function pdf(db: Db, c: Client, sections: Section[], subtitle: string, history: { version: number; validFrom: string; changes: string[] }[]): Promise<Uint8Array> {
  const content: Content[] = sections.flatMap((s, n): Content[] => [
    { text: `${n + 1}  ${s.title}`, style: 'h2' },
    ...s.text.map((t): Content => ({ text: t, margin: [0, 0, 0, 5] })),
    ...(s.list ? [{ ul: s.list, margin: [0, 0, 0, 5] } as Content] : []),
    ...(s.table ? [{ table: { headerRows: 1, widths: s.table.head.map((_, i) => (i === 0 ? 130 : s.table!.head.length === 3 && i === 1 ? 70 : '*')), body: [s.table.head.map((h) => ({ text: h, style: 'th' })), ...s.table.rows] }, layout: plainTable, margin: [0, 2, 0, 6] } as Content] : []),
  ])
  if (history.length) content.push({ text: `${sections.length + 1}  Fassungen`, style: 'h2' }, { table: { headerRows: 1, widths: [50, 70, '*'], body: [['Fassung', 'Gültig ab', 'Änderungen'].map((h) => ({ text: h, style: 'th' })), ...history.map((h) => [String(h.version), formatDate(h.validFrom), h.changes.join('\n')])] }, layout: plainTable })
  return reportPdf(db, c, { title: 'Verfahrensdokumentation', subtitle, content })
}

/** The stored file of a version, or a fresh one of the draft. */
export async function procedurePdf(c: RouteCtx): Promise<Response> {
  const mandant = c.requireClient(Number(c.params.clientId), 'stammdaten:read')
  const list = versions(c.db, mandant.id)
  if (c.params.version !== 'draft') {
    const hit = list.find((v) => v.status === 'final' && v.version === Number(c.params.version))
    if (!hit?.documentId) throw new AppError('Diese Fassung gibt es nicht.', undefined, 404)
    const doc = getDocument(c.db, mandant.id, hit.documentId)
    return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, true)
  }
  const current = list.find((v) => v.status === 'draft') ?? list[0]
  const bytes = await pdf(c.db, mandant, buildDocument(gatherFacts(c.db, mandant), answersOf(current)), 'Entwurf', [])
  return fileResponse(bytes, 'Verfahrensdokumentation Entwurf.pdf', 'application/pdf', true)
}
