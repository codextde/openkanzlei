import { z } from 'zod'
import { isIban } from '../../../core/checks.ts'
import { formatDate, localTime, today } from '../../../core/dates.ts'
import { isCompanyNumber, isFirmNumber } from '../../../core/payroll/checks.ts'
import { type RecordFinding, latin1Bytes } from '../../../core/payroll/recordFormat.ts'
import { refundWays, type RefundWay } from '../../../core/payroll/aag.ts'
import { accidentOffices } from '../../../core/payroll/svBuild.ts'
import { svSources } from '../../../core/payroll/svRecords.ts'
import { firmData, firmForms } from '../../../core/payroll/firmNotice.ts'
import { type FirmReason, firmReasons, ownReasons } from '../../../core/payroll/firmReasons.ts'
import { insurerRates } from '../../../core/payroll/params.ts'
import { xmlSources } from '../../../core/payroll/svXml.ts'
import { AppError, client, fileResponse, type Module, zDate, zId, zMonth } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { eubpSettings } from './eubp.ts'
import { clientOf } from './files.ts'
import { firmFacts, firmSince, type LastFirm, lastFirm, placesOf } from './firmItems.ts'
import { changedNumbers, mustBeFree, reportNumbers } from './reportNumbers.ts'
import { employee } from './service.ts'
import { payrollSettings, svFileSettings } from './settings.ts'
import { zNote } from './stored.ts'
import { type FileProcedure, fileProcedures, receiverName, senderOf, storedFiles, svGroups, type SvItem, svItems, writeSvFile } from './svFiles.ts'
import { markOf, titleOf } from './transport/assign.ts'
import { reaches } from './transport/setup.ts'

const zSettings = z.object({
  accident: z.object({
    office: z.string().trim().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht.'),
    firm: z.string().trim().transform((v) => v.replace(/[\s-]/g, '')).refine((v) => /^(\d{15})?$/.test(v), 'Die Unternehmensnummer hat fünfzehn Ziffern: zwölf und drei für das Unternehmen, meist 001.').refine((v) => v === '' || isFirmNumber(v), 'Diese Unternehmensnummer stimmt nicht, die Prüfziffer passt nicht.'),
    institution: z.string().trim().transform((v) => v.replace(/\s/g, '')).refine((v) => /^(\d{9})?$/.test(v), 'Das Institutionskennzeichen hat neun Ziffern.'),
  }),
  bank: z.object({ iban: z.string().trim().max(42), bic: z.string().trim().max(11), holder: z.string().trim().max(50), way: z.enum(Object.keys(refundWays) as [RefundWay]).optional() }),
})
const zFirm = z.object({
  /** Null: nothing beside what the program finds itself. */
  notice: z.object({ reason: z.enum(Object.keys(firmReasons) as [FirmReason]), date: zDate.nullable() }).nullable(),
  form: z.string().refine((f) => f === '' || firmForms.some((x) => x.key === f)), branch: z.string().trim().regex(/^(\d{5})?$/, 'Die Wirtschaftsunterklasse hat fünf Ziffern.'), payerChange: zDate.nullable(),
  post: z.object({ name: z.string().trim().min(3, 'Bitte den Namen für die Postanschrift eintragen.').max(90), street: z.string().trim().max(42), box: z.string().trim().max(10), zip: z.string().trim().min(1, 'Bitte die Postleitzahl eintragen.').max(10), city: z.string().trim().min(2, 'Bitte den Ort eintragen.').max(34), country: z.string().regex(/^([A-Z]{2})?$/) }).refine((p) => (p.country !== '' && p.country !== 'DE') || /^\d{5}$/.test(p.zip), { error: 'Eine deutsche Postleitzahl hat fünf Ziffern.', path: ['zip'] }).nullable(),
  mandates: z.array(z.object({
    insurer: z.string().refine((id) => insurerRates(id, today()) !== null, 'Bitte die Krankenkasse wählen.'), creditor: z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).refine((v) => /^DE\d{2}[A-Z0-9]{3}\d{11}$/.test(v), 'Die Gläubiger-ID der Kasse hat 18 Stellen und beginnt mit DE.'),
    iban: z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).refine(isIban, 'Die IBAN stimmt nicht. Bitte die Ziffern vergleichen.'), from: zDate, payer: z.boolean().optional(),
  })).refine((list) => new Set(list.map((m) => `${m.insurer} ${m.payer ?? false}`)).size === list.length, 'Je Krankenkasse geht nur ein Lastschriftmandat, für Lohn und Betriebsrenten je eins.'),
})
const lastOf = (l: LastFirm | null) => l && { reason: l.reason, date: l.date, answered: l.answered }
const zProcedure = z.enum(Object.keys(fileProcedures) as [FileProcedure])

/** Fields that are wrong because something was not entered, and where it belongs; those of the XML records have the same names everywhere. */
const [files, wages, firm, staff] = ['Angaben auf dieser Seite', 'Lohneinstellungen', 'Stammdaten', 'Mitarbeiter'] as const
const places: Record<string, [name: string, place: string]> = {
  'VOSZ ABSN': ['Betriebsnummer des Absenders', files], 'VOSZ ABSN-AS': ['Betriebsnummer des Absenders', files],
  'DSKO NAME-AP': ['Ansprechpartner', files], 'DSKO TEL-AP': ['Telefon des Ansprechpartners', files], 'DSKO EMAIL-AP': ['E-Mail des Ansprechpartners', files], 'DSKO PLZ': ['Postleitzahl des Absenders', firm], 'DSKO ORT': ['Ort des Absenders', firm],
  'DSER TEL-AA': ['Telefon des Ansprechpartners', files], 'DSER NAME-AA': ['Ansprechpartner', files], 'DSLW NAME-AP': ['Ansprechpartner', files], 'DSLW TEL-AP': ['Telefon des Ansprechpartners', files], 'DSLW EMAIL-AP': ['E-Mail des Ansprechpartners', files],
  'BW02 PLZ': ['Postleitzahl des Mandanten', firm], 'BW02 ORT': ['Ort des Mandanten', firm], 'BW02 NAME1': ['Name des Mandanten', firm], 'DSLW PLZ': ['Postleitzahl', firm], 'DSLW ORT': ['Ort', firm],
  'DSME ST-AG': ['Steuernummer des Mandanten', firm], 'DSME IDNR-AN': ['Steuer-Identifikationsnummer', staff], 'DSME TTSC': ['Tätigkeitsschlüssel', staff], 'DSME GTST': ['Gefahrtarifstelle', staff], 'DSME PLZ': ['Postleitzahl', staff], 'DSME ORT': ['Wohnort', staff], 'DSME VSNR': ['Versicherungsnummer', staff],
  'DSME GBOT': ['Geburtsort', staff], 'DSME GBLD': ['Geburtsland', staff], 'DSME GBDT': ['Geburtsdatum', staff], 'DSER GEBDA': ['Geburtsdatum', staff], 'DSLW GEBURTSDAT': ['Geburtsdatum', staff], 'DSER GE': ['Geschlecht', staff], 'DSME SASC': ['Staatsangehörigkeit', staff],
  'DSAB PLZ': ['Postleitzahl', staff], 'DSAB ORT': ['Wohnort', staff], 'DSNE PLZ': ['Postleitzahl', staff], 'DSNE ORT': ['Wohnort', staff], 'DSEU PLZ': ['Postleitzahl', staff], 'DSEU ORT': ['Wohnort', staff], 'DXBD Unternehmensnummer': ['Unternehmensnummer', files], 'DXBD Wirtschaftsunterklasse': ['Wirtschaftsunterklasse', files],
  Vsnr: ['Versicherungsnummer', staff], Versicherungsnummer: ['Versicherungsnummer', staff], Geburtsort: ['Geburtsort', staff], Geburtsland: ['Geburtsland', staff],
  'DSLN UNRS': ['Unternehmensnummer', files], 'DSAS UNRS': ['Unternehmensnummer', files], 'DSLN PIN': ['PIN für den Lohnnachweis', wages], 'DSAS PIN': ['PIN für den Lohnnachweis', wages], 'DSLN GTST': ['Gefahrtarifstelle', staff], 'DSLN BBNRUV': ['Unfallversicherung', files], 'DSAS BBNRUV': ['Unfallversicherung', files],
  'DSME UNRS': ['Unternehmensnummer', files], 'DSME BBNRUV': ['Unfallversicherung', files], 'BW03 BBNRZA': ['Zahlstellennummer', wages], 'DSVZ BBNRVU': ['Zahlstellennummer', wages], 'DSZK BBNRVU': ['Zahlstellennummer', wages], 'DSVZ AZVU': ['Aktenzeichen der Betriebsrente', staff], 'DSVZ PLZ': ['Postleitzahl', staff], 'DSVZ ORT': ['Wohnort', staff],
  'DSAK NAME-AP': ['Ansprechpartner', files], 'DSAK TEL-AP': ['Telefon des Ansprechpartners', files], 'DSAK EMAIL-AP': ['E-Mail des Ansprechpartners', files], 'DSAK PLZ': ['Postleitzahl', firm], 'DSAK ORT': ['Ort', firm],
  'DSZK NAME-AP': ['Ansprechpartner', files], 'DSZK TEL-AP': ['Telefon des Ansprechpartners', files], 'DSZK EMAIL-AP': ['E-Mail des Ansprechpartners', files], 'DSZK PLZ': ['Postleitzahl', firm], 'DSZK ORT': ['Ort', firm],
}

export const svFilesApi = {
  /** Records for the social security bodies: what is ready, what lacks something, and the files written so far. */
  svFiles: client('lohn:read', { month: zMonth }, (c, { month }) => {
    const created = localTime()
    const { companyNumber, payerNumber } = payrollSettings(c.client)
    // Somebody who only pays pensions has a Zahlstellennummer and no Betriebsnummer.
    const items = companyNumber || payerNumber ? svItems(c.db, c.client, month, created) : []
    const stored = storedFiles(c.db, c.clientId)
    const written = new Map(stored.toReversed().flatMap((f) => (f.content ?? []).map((r) => [r.id, f] as const)))
    const names = new Map(c.db.all<{ number: number; name: string }>("SELECT number, firstName || ' ' || lastName AS name FROM employees WHERE clientId = ?", [c.clientId]).map((e) => [String(e.number), e.name]))
    const reached = reaches(c.db)
    const label = (f: RecordFinding) => {
      const [name, place] = places[`${f.record} ${f.field}`] ?? places[f.field] ?? [f.field.replaceAll('_', ' '), null]
      return { ...f, who: names.get(f.who ?? '') ?? f.who, label: name, place }
    }
    const groups = svGroups(c.db, c.client, items, created)
    const waits = ({ id, procedure, who, title, claim }: SvItem, gaps: string[]) => ({ id, what: fileProcedures[procedure].title, who, title, gaps, claim: claim ?? null })
    return {
      companyNumber, payer: payerNumber !== '', settings: svFileSettings(c.client), contact: eubpSettings(c.db, c.client).contact, sender: eubpSettings(c.db, c.client).sender, offices: accidentOffices, sources: [...svSources, ...xmlSources], firmLast: companyNumber ? lastOf(lastFirm(c.db, c.client, companyNumber)) : null, firmDue: created >= firmSince, forms: firmForms.map((f) => ({ value: f.key, label: f.name })),
      groups: groups.map(({ text, findings, held: _, items: list, ...g }) => {
        const last = list.map((i) => written.get(i.id)).filter((f) => f !== undefined).sort((a, b) => b.id - a.id)[0]
        return { ...g, reached: reached(g.receiver), size: text.length, items: list, findings: findings.slice(0, 100).map(label), written: last && list.every((i) => written.has(i.id)) ? { number: last.number, on: formatDate(last.createdAt.slice(0, 10)) } : null }
      }),
      waiting: [
        ...items.filter((i) => i.gaps.length).map((i) => waits(i, i.gaps)),
        ...groups.flatMap((g) => g.held).map((h) => waits(h.item, h.findings.map(label).map((f) => `${f.label} ${f.text}${f.place ? ` (${f.place})` : ''}`))),
      ],
      stored: stored.map((f) => ({ id: f.id, title: titleOf(f.procedure), receiverName: receiverName(f.receiver), reached: reached(f.receiver), number: f.number, count: f.content?.length ?? null, createdAt: f.createdAt })),
    }
  }),
  writeSvFile: client('lohn:write', { month: zMonth, procedure: zProcedure, receiver: z.string().max(15), id: z.string().max(40).nullish() }, (c, { month, procedure, receiver, id: item }) => {
    const id = writeSvFile(c.db, c.client, month, { procedure, receiver, id: item }, c.user.id)
    c.audit('create', 'payFile', id, { procedure, receiver })
    return id
  }),
  /** Sender and contact are the same as for the audit of the pension insurance. */
  saveSvFileSettings: client('lohn:write', { settings: zSettings, sender: z.string().trim().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht.'), contact: z.object({ sex: z.enum(['M', 'W']), name: z.string().trim().max(30), phone: z.string().trim().max(20), email: z.email('Diese E-Mail-Adresse stimmt nicht.').or(z.literal('')) }) }, (c, i) => {
    const [old, next] = [reportNumbers(c.client), reportNumbers(c.client, undefined, i.settings.accident.firm)]
    mustBeFree(c, next, old)
    saveClientSetting(c.db, c.clientId, 'svFiles', { ...svFileSettings(c.client), ...i.settings })
    const before = eubpSettings(c.db, c.client)
    saveClientSetting(c.db, c.clientId, 'eubp', { ...before, sender: i.sender, contact: i.contact })
    const changed = { ...changedNumbers(old, next), ...(before.sender === i.sender ? {} : { sender: { before: before.sender, after: i.sender } }) }
    c.audit('update', 'svFileSettings', c.clientId, Object.keys(changed).length ? changed : undefined)
  }),
  /** The data of the firm for the Bundesagentur and the accounts with the insurers. */
  saveFirmData: client('lohn:write', zFirm.shape, (c, { notice, ...i }) => {
    const before = svFileSettings(c.client)
    // An answer to the Bundesagentur keeps what it answers.
    if (notice && notice.reason !== before.firm?.reason && !ownReasons.includes(notice.reason as (typeof ownReasons)[number])) throw new AppError('Das gibt es nur als Antwort auf eine Rückmeldung der Bundesagentur.', 'notice')
    const same = notice && before.firm?.reason === notice.reason ? { ...before.firm, date: notice.date } : notice
    saveClientSetting(c.db, c.clientId, 'svFiles', { ...before, ...i, firm: same })
    c.audit('update', 'firmData', c.clientId, { before: { form: before.form, branch: before.branch, post: before.post, mandates: before.mandates }, after: { form: i.form, branch: i.branch, post: i.post, mandates: i.mandates } })
  }),
  /** Another program or the portal has reported the data of today already. */
  firmKnown: client('lohn:write', {}, (c) => {
    const { frame, firm } = senderOf(c.db, c.client)
    const facts = firmFacts(c.client, { firm, contact: eubpSettings(c.db, c.client).contact })
    const known = Object.fromEntries(placesOf(c.client, { ...frame, created: localTime() }, firm).map((p) => [p.x.company, firmData(p.x, { ...facts, firm: p.firm }, facts)]))
    saveClientSetting(c.db, c.clientId, 'svFiles', { ...svFileSettings(c.client), known })
    c.audit('update', 'firmKnown', c.clientId)
  }),
  saveClaimNote: client('lohn:write', { employeeId: zId, month: zMonth, kind: z.enum(['sick', 'ban', 'maternity']), start: zDate, note: zNote }, (c, { employeeId, month, kind, start, note }) => {
    employee(c.db, c.clientId, employeeId)
    c.db.run('INSERT INTO payClaimNotes (employeeId, clientId, month, kind, start, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (employeeId, month, kind, start) DO UPDATE SET data = excluded.data', [employeeId, c.clientId, start.slice(0, 7), kind, start, JSON.stringify(note)])
    c.audit('update', 'payClaimNote', employeeId, { month, kind, start })
  }),
}

export const svFileRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/sv-file/:id': (c) => {
    const client = clientOf(c)
    const id = zId.safeParse(Number(c.params.id))
    const row = id.success ? c.db.one<{ procedure: string; receiver: string; number: number; text: string; createdAt: string }>('SELECT procedure, receiver, number, text, createdAt FROM payFiles WHERE id = ? AND clientId = ?', [id.data, client.id]) : null
    if (!row) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    if (row.procedure === 'auditBooks') c.requireClient(client.id, 'rewe:read')
    const xml = row.text.startsWith('<?xml')
    return fileResponse(latin1Bytes(row.text), `${markOf(row.procedure) ?? 'Datei'}_${row.receiver}_${String(row.number).padStart(6, '0')}.${xml ? 'xml' : 'txt'}`, `${xml ? 'application/xml' : 'text/plain'}; charset=iso-8859-1`)
  },
}
