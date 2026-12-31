import { z } from 'zod'
import { addMonths, formatDate, makeDate, monthsBetween, today, year } from '../../../core/dates.ts'
import { colleague, getClient, visibleClients } from '../../access.ts'
import { AppError, type Client, type Ctx, firm, fileResponse, legalForms, type RouteCtx, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { ink, reportPdf } from '../../pdf.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { type DocumentRow, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { consentWays, contactRoles, idKinds, idMethods, paperKinds, paperStates, risks } from './kinds.ts'
import { inOffice, mustBeStaff, mustSee, rowOf } from './rights.ts'
import { finishDeadline, setDeadline } from './service.ts'

export interface ContactRow {
  id: number
  clientId: number
  role: keyof typeof contactRoles
  name: string
  relatedClientId: number | null
  share: number | null
  email: string | null
  phone: string | null
  birthday: string | null
  street: string | null
  zip: string | null
  city: string | null
  /** Wirtschaftlich Berechtigter, § 3 GwG. */
  beneficial: number
  /** Agreed to get news by e-mail: since when, how, and since when no longer. */
  mailing: number
  mailingAt: string | null
  mailingHow: keyof typeof consentWays | null
  mailingOff: string | null
  note: string | null
}
export interface AmlRow {
  id: number
  clientId: number
  date: string
  person: string
  idKind: keyof typeof idKinds
  idNumber: string | null
  idAuthority: string | null
  idExpires: string | null
  method: keyof typeof idMethods
  owners: string | null
  registerDate: string | null
  registerMatches: number | null
  pep: number
  risk: keyof typeof risks
  reason: string
  renewAt: string
  documentId: number | null
  createdAt: string
  createdBy: number | null
}
export interface PaperRow {
  id: number
  clientId: number
  kind: keyof typeof paperKinds
  title: string
  status: keyof typeof paperStates
  signedAt: string | null
  validUntil: string | null
  scope: string | null
  /** Filed in the chamber's database of powers of attorney. */
  database: number
  documentId: number | null
  note: string | null
}
export interface CrmSettings {
  tags: string[]
  salutation: 'herr' | 'frau' | null
  /** Partner in charge. */
  leadId: number | null
}
const crmOf = (c: Client) => clientSetting<CrmSettings>(c, 'practice.crm', { tags: [], salutation: null, leadId: null })

/** Months until the next look, by risk (§ 10 Abs. 3a GwG asks for "appropriate intervals"). */
export const renewMonths = { low: 60, normal: 36, high: 12 } as const

export type AmlState = 'missing' | 'due' | 'ok'
export interface ClientOverview {
  id: number
  number: number
  name: string
  legalForm: string
  city: string | null
  email: string | null
  phone: string | null
  contact: string | null
  since: string | null
  archived: boolean
  tags: string[]
  lead: string | null
  leadId: number | null
  aml: AmlState
  renewAt: string | null
  risk: string | null
  poa: 'missing' | 'expired' | 'ok'
  contract: boolean
  openTasks: number
  nextDeadline: string | null
}

export function overview(c: Ctx, archived = false): ClientOverview[] {
  const db = c.db
  const now = today()
  const staff = new Map(db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND ${colleague(c.user)}`).map((u) => [u.id, u.name]))
  const by = <T>(sql: string) => new Map(db.all<T & { clientId: number }>(sql).map((r) => [r.clientId, r]))
  const aml = by<AmlRow>('SELECT * FROM amlChecks WHERE id IN (SELECT MAX(id) FROM amlChecks GROUP BY clientId)')
  const papers = Map.groupBy(db.all<PaperRow>("SELECT * FROM clientPapers WHERE status = 'signed'"), (r) => r.clientId)
  const tasks = by<{ n: number }>("SELECT clientId, COUNT(*) AS n FROM firmTasks WHERE status <> 'done' AND clientId IS NOT NULL GROUP BY clientId")
  const deadlines = by<{ due: string }>("SELECT clientId, MIN(due) AS due FROM deadlines WHERE status = 'open' AND clientId IS NOT NULL GROUP BY clientId")
  const visible = new Set(visibleClients(db, c.user, 'kanzlei:read'))
  return readRows('Mandant', db.all<Client>('SELECT * FROM clients WHERE archived = ? ORDER BY number', [archived]).filter((row) => visible.has(row.id)), (row) => {
    const { tags, leadId } = crmOf(row)
    const check = aml.get(row.id)
    const poa = papers.get(row.id)?.filter((p) => p.kind === 'poa') ?? []
    return {
      id: row.id, number: row.number, name: row.name, legalForm: legalForms[row.legalForm], city: row.city, email: row.email, phone: row.phone, contact: row.contact, since: row.since, archived: Boolean(row.archived), tags, leadId, lead: (leadId && staff.get(leadId)) || null,
      aml: !check ? 'missing' : check.renewAt <= now ? 'due' : 'ok', renewAt: check?.renewAt ?? null, risk: check?.risk ?? null,
      poa: poa.length === 0 ? 'missing' : poa.some((p) => !p.validUntil || p.validUntil >= now) ? 'ok' : 'expired', contract: papers.get(row.id)?.some((p) => p.kind === 'engagement') ?? false,
      openTasks: tasks.get(row.id)?.n ?? 0, nextDeadline: deadlines.get(row.id)?.due ?? null,
    }
  })
}

/** The next time this day comes round, and how many years it will be. */
export function nextAnniversary(date: string, from: string): { date: string; years: number } {
  const [, m, d] = date.split('-').map(Number) as [number, number, number]
  const on = (y: number) => (m === 2 && d === 29 && new Date(Date.UTC(y, 2, 0)).getUTCDate() === 28 ? makeDate(y, 3, 1) : makeDate(y, m, d))
  const y = on(year(from)) >= from ? year(from) : year(from) + 1
  return { date: on(y), years: y - year(date) }
}

const text = (max: number) => z.string().trim().max(max).nullable().optional()

export const crmApi = {
  clientList: firm('kanzlei:read', { archived: z.boolean().default(false) }, (c, i) => overview(c, i.archived)),
  clientFile: firm('kanzlei:read', { clientId: zId }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    const row = getClient(c.db, i.clientId)
    return {
      client: { id: row.id, number: row.number, name: row.name, legalForm: row.legalForm, email: row.email, phone: row.phone, street: row.street, zip: row.zip, city: row.city, contact: row.contact, since: row.since, until: row.until, archived: Boolean(row.archived) },
      crm: crmOf(row),
      contacts: c.db.all<ContactRow & { relatedName: string | null }>('SELECT x.*, c.name AS relatedName FROM clientContacts x LEFT JOIN clients c ON c.id = x.relatedClientId WHERE x.clientId = ? ORDER BY x.id', [i.clientId]).map((x) => (x.relatedClientId === null || c.can('kanzlei:read', x.relatedClientId) ? x : { ...x, relatedClientId: null, relatedName: null })),
      /** Where this client is somebody's partner or spouse. */
      relatedTo: c.db.all<{ id: number; name: string; role: keyof typeof contactRoles; share: number | null }>('SELECT c.id, c.name, x.role, x.share FROM clientContacts x JOIN clients c ON c.id = x.clientId WHERE x.relatedClientId = ?', [i.clientId]).filter((r) => c.can('kanzlei:read', r.id)),
      aml: c.db.all<AmlRow & { by: string | null }>('SELECT a.*, u.name AS by FROM amlChecks a LEFT JOIN users u ON u.id = a.createdBy WHERE a.clientId = ? ORDER BY a.id DESC', [i.clientId]),
      papers: c.db.all<PaperRow>('SELECT * FROM clientPapers WHERE clientId = ? ORDER BY status = \'revoked\', id DESC', [i.clientId]),
    }
  }),
  saveCrm: firm('kanzlei:write', { clientId: zId, tags: z.array(z.string().trim().min(1).max(30)).max(20), salutation: z.enum(['herr', 'frau']).nullable(), leadId: zId.nullable() }, (c, { clientId, ...i }) => {
    mustSee(c, clientId)
    mustBeStaff(c, i.leadId)
    saveClientSetting(c.db, clientId, 'practice.crm', i)
    c.audit('crm', 'client', clientId, i)
    return true
  }),
  tagClients: firm('kanzlei:write', { clientIds: z.array(zId).min(1).max(5000), tag: z.string().trim().min(1).max(30), on: z.boolean() }, (c, i) => {
    for (const id of i.clientIds) {
      mustSee(c, id)
      const crm = crmOf(getClient(c.db, id))
      saveClientSetting(c.db, id, 'practice.crm', { ...crm, tags: i.on ? [...new Set([...crm.tags, i.tag])] : crm.tags.filter((t) => t !== i.tag) })
    }
    return true
  }),
  saveContact: firm(
    'kanzlei:write',
    { id: zId.optional(), clientId: zId, role: z.enum(Object.keys(contactRoles) as [keyof typeof contactRoles]), name: z.string().trim().min(2, 'Name fehlt').max(120), relatedClientId: zId.nullable().optional(), share: z.number().min(0).max(100).nullable().optional(), email: text(120), phone: text(40), birthday: zDate.nullable().optional(), street: text(120), zip: text(12), city: text(80), beneficial: z.boolean().default(false), mailing: z.boolean().default(false), mailingAt: zDate.nullable().optional(), mailingHow: z.enum(Object.keys(consentWays) as [keyof typeof consentWays]).nullable().optional(), note: text(2000) },
    (c, { id, ...i }) => {
      mustSee(c, i.clientId)
      mustSee(c, i.relatedClientId, 'read')
      if (i.relatedClientId === i.clientId) throw new AppError('Ein Mandant kann nicht mit sich selbst verbunden sein.', 'relatedClientId')
      const shares = c.db.value<number>("SELECT SUM(share) FROM clientContacts WHERE clientId = ? AND role = 'shareholder' AND id IS NOT ?", [i.clientId, id ?? null]) ?? 0
      if (i.role === 'shareholder' && shares + (i.share ?? 0) > 100.0001) throw new AppError(`Zusammen wären das ${(shares + i.share!).toLocaleString('de-DE')} % der Anteile.`, 'share')
      const before = id ? rowOf<ContactRow>(c, 'clientContacts', id, 'Diesen Kontakt') : null
      if (before && before.clientId !== i.clientId) throw new AppError('Diesen Kontakt gibt es nicht.', undefined, 404)
      // The firm has to prove the consent (§ 7 Abs. 2 Nr. 2 UWG, Art. 7 Abs. 1 DSGVO).
      const consent = i.mailing ? { mailingAt: i.mailingAt ?? before?.mailingAt ?? today(), mailingHow: i.mailingHow ?? before?.mailingHow ?? null, mailingOff: null } : before?.mailing ? { mailingAt: before.mailingAt, mailingHow: before.mailingHow, mailingOff: today() } : {}
      if (consent.mailingAt && consent.mailingAt > today()) throw new AppError('Das Datum der Einwilligung liegt in der Zukunft.', 'mailingAt')
      const { mailingAt: _, mailingHow: _how, ...rest } = i
      if (id) c.db.update('clientContacts', id, { ...rest, ...consent })
      else id = c.db.insert('clientContacts', { ...rest, ...consent, createdAt: new Date().toISOString() })
      c.audit('save', 'contact', id, i)
      return { id }
    },
  ),
  removeContact: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.audit('delete', 'contact', i.id, rowOf<ContactRow>(c, 'clientContacts', i.id, 'Diesen Kontakt'))
    return c.db.remove('clientContacts', i.id) > 0
  }),

  /** A new check never overwrites the old one: the file must show who was identified when. */
  saveAml: firm(
    'kanzlei:write',
    {
      clientId: zId, date: zDate, person: z.string().trim().min(3, 'Wer wurde identifiziert?').max(120), idKind: z.enum(Object.keys(idKinds) as [keyof typeof idKinds]), idNumber: text(60), idAuthority: text(120), idExpires: zDate.nullable().optional(), method: z.enum(Object.keys(idMethods) as [keyof typeof idMethods]),
      owners: text(1000), registerDate: zDate.nullable().optional(), registerMatches: z.boolean().nullable().optional(), pep: z.boolean(), risk: z.enum(Object.keys(risks) as [keyof typeof risks]), reason: z.string().trim().min(5, 'Bitte die Einstufung begründen').max(2000), renewAt: zDate.optional(),
    },
    (c, i) => {
      mustSee(c, i.clientId)
      const row = getClient(c.db, i.clientId)
      if (i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
      if (i.idExpires && i.idExpires < i.date) throw new AppError(`Der Ausweis ist seit dem ${formatDate(i.idExpires)} abgelaufen. Damit lässt sich niemand identifizieren.`, 'idExpires')
      if (i.idKind !== 'register' && !i.idNumber) throw new AppError('Bitte die Ausweisnummer festhalten (§ 8 Abs. 2 GwG).', 'idNumber')
      if (i.pep && i.risk !== 'high') throw new AppError('Bei politisch exponierten Personen gilt immer ein erhöhtes Risiko (§ 15 Abs. 3 GwG).', 'risk')
      const company = !['einzelunternehmen', 'freiberufler', 'privat'].includes(row.legalForm)
      if (company && !i.owners?.trim()) throw new AppError('Bei Gesellschaften gehören die wirtschaftlich Berechtigten dazu (§ 11 Abs. 5 GwG).', 'owners')
      const renewAt = i.renewAt ?? addMonths(i.date, renewMonths[i.risk])
      if (renewAt <= i.date || monthsBetween(i.date, renewAt) > 120) throw new AppError('Die nächste Prüfung liegt zu nah oder zu weit weg.', 'renewAt')
      const id = c.db.insert('amlChecks', { ...i, renewAt, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('create', 'amlCheck', id, { risk: i.risk, renewAt })
      setDeadline(c.db, { clientId: i.clientId, kind: 'other', title: 'Geldwäscheprüfung erneuern', due: renewAt, ref: `aml:${id}` })
      const before = c.db.value<number>('SELECT MAX(id) FROM amlChecks WHERE clientId = ? AND id < ?', [i.clientId, id])
      if (before) finishDeadline(c.db, `aml:${before}`, c.user.id)
      return { id, renewAt }
    },
  ),

  savePaper: firm(
    'kanzlei:write',
    { id: zId.optional(), clientId: zId, kind: z.enum(Object.keys(paperKinds) as [keyof typeof paperKinds]), title: z.string().trim().min(3).max(160), status: z.enum(Object.keys(paperStates) as [keyof typeof paperStates]), signedAt: zDate.nullable().optional(), validUntil: zDate.nullable().optional(), scope: text(400), database: z.boolean().default(false), note: text(2000) },
    (c, { id, ...i }) => {
      mustSee(c, i.clientId)
      if (i.status === 'signed' && !i.signedAt) throw new AppError('Wann wurde unterschrieben?', 'signedAt')
      if (i.validUntil && i.signedAt && i.validUntil <= i.signedAt) throw new AppError('Das Ende liegt vor der Unterschrift.', 'validUntil')
      if (id) {
        if (rowOf<PaperRow>(c, 'clientPapers', id, 'Dieses Dokument').clientId !== i.clientId) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
        c.db.update('clientPapers', id, i)
      } else id = c.db.insert('clientPapers', { ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('save', 'paper', id, i)
      const ref = `paper:${id}`
      if (i.status === 'signed' && i.validUntil) setDeadline(c.db, { clientId: i.clientId, kind: 'other', title: `${paperKinds[i.kind]} läuft ab`, due: i.validUntil, ref })
      else finishDeadline(c.db, ref, c.user.id)
      return { id }
    },
  ),

  /** Birthdays and years of working together in the next weeks. */
  anniversaries: firm('kanzlei:read', { days: z.number().int().min(1).max(366).default(30) }, (c, i) => {
    const now = today()
    const visible = visibleClients(c.db, c.user, 'kanzlei:read')
    const until = new Date(Date.parse(now) + i.days * 86_400_000).toISOString().slice(0, 10)
    const people = c.db.all<{ clientId: number; name: string; birthday: string; client: string }>('SELECT x.clientId, x.name, x.birthday, c.name AS client FROM clientContacts x JOIN clients c ON c.id = x.clientId WHERE x.birthday IS NOT NULL AND c.archived = 0')
    const since = c.db.all<{ clientId: number; since: string; client: string }>('SELECT id AS clientId, since, name AS client FROM clients WHERE since IS NOT NULL AND archived = 0')
    // One person can stand in the files of several clients.
    const once = new Map(people.filter((p) => visible.includes(p.clientId)).map((p) => [`${p.name}${p.birthday}`, p]))
    return [
      ...[...once.values()].map((p) => ({ kind: 'birthday' as const, clientId: p.clientId, client: p.client, name: p.name, ...nextAnniversary(p.birthday, now) })),
      ...since.map((s) => ({ kind: 'client' as const, clientId: s.clientId, client: s.client, name: s.client, ...nextAnniversary(s.since, now) })).filter((s) => s.years > 0 && s.years % 5 === 0),
    ]
      .filter((r) => visible.includes(r.clientId) && r.date <= until)
      .sort((a, b) => a.date.localeCompare(b.date))
  }),
}

/** Signed agreements and copies of identity documents. */
async function uploadPaper(c: RouteCtx): Promise<Response> {
  inOffice(c, 'write')
  const table = c.params.kind === 'aml' ? 'amlChecks' : 'clientPapers'
  const row = rowOf<{ id: number; clientId: number; title?: string }>(c, table, Number(c.params.id), 'Dieses Dokument')
  const file = (await c.req.formData()).get('file')
  if (!(file instanceof File)) throw new AppError('Es kam keine Datei an.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  c.db.tx(() => {
    const documentId = saveDocument(c.db, { clientId: row.clientId, name: file.name, mime: file.type || 'application/octet-stream', bytes, kind: 'contract', status: 'filed', title: row.title ?? 'Identifizierung nach dem Geldwäschegesetz', date: today(), source: 'practice', data: { confidential: table === 'amlChecks' }, userId: c.user.id })
    c.db.update(table, row.id, { documentId })
    c.audit('upload', table, row.id, { documentId })
  })
  return Response.json({ ok: true })
}
function paperFile(c: RouteCtx): Response {
  inOffice(c)
  const row = rowOf<{ documentId: number | null }& { clientId: number }>(c, c.params.kind === 'aml' ? 'amlChecks' : 'clientPapers', Number(c.params.id), 'Dieses Dokument', 'read')
  const doc = row.documentId ? c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [row.documentId]) : null
  if (!doc) throw new AppError('Dazu gibt es keine Datei.', undefined, 404)
  requireOpen(c, doc)
  return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, true)
}
/** The record § 8 GwG asks for. */
async function amlRecord(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const row = rowOf<AmlRow>(c, 'amlChecks', Number(c.params.id), 'Diese Prüfung', 'read')
  const client = getClient(c.db, row.clientId)
  const by = row.createdBy ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [row.createdBy]) : ''
  const facts: [string, string][] = [
    ['Vertragspartner', client.name.includes(legalForms[client.legalForm]) ? client.name : `${client.name}, ${legalForms[client.legalForm]}`], ['Anschrift', [client.street, `${client.zip ?? ''} ${client.city ?? ''}`.trim()].filter(Boolean).join(', ')], ['Register', [client.registerCourt, client.registerNumber].filter(Boolean).join(' ')],
    ['Identifizierte Person', row.person], ['Nachweis', idKinds[row.idKind]], ['Nummer', row.idNumber ?? ''], ['Ausstellende Behörde', row.idAuthority ?? ''], ['Gültig bis', formatDate(row.idExpires)], ['Verfahren', idMethods[row.method]],
    ['Wirtschaftlich Berechtigte', row.owners ?? ''], ['Transparenzregister eingesehen', row.registerDate ? `${formatDate(row.registerDate)}, ${row.registerMatches ? 'stimmt überein' : 'Abweichung gemeldet'}` : ''], ['Politisch exponierte Person', row.pep ? 'Ja' : 'Nein'],
    ['Risiko', risks[row.risk]], ['Begründung', row.reason], ['Nächste Prüfung', formatDate(row.renewAt)], ['Geprüft am', formatDate(row.date)], ['Geprüft von', by ?? ''],
  ]
  const pdf = await reportPdf(c.db, client, { title: 'Sorgfaltspflichten nach dem Geldwäschegesetz', subtitle: '§§ 8, 10 bis 13 GwG', content: { table: { widths: [170, '*'], body: facts.filter(([, v]) => v).map(([k, v]) => [{ text: k, style: 'muted' }, v]) }, layout: { hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => ink.line, paddingTop: () => 4, paddingBottom: () => 4 } } })
  return fileResponse(pdf, `GwG ${client.number} ${row.date}.pdf`, 'application/pdf', true)
}
export const crmRoutes = { 'POST /practice/papers/:kind/:id': uploadPaper, 'GET /practice/papers/:kind/:id': paperFile, 'GET /practice/aml/:id/record': amlRecord }
