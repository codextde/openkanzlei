import { z } from 'zod'
import { formatDate, localTime } from '../../../core/dates.ts'
import { isCompanyNumber, isFirmNumber, isSenderNumber } from '../../../core/payroll/checks.ts'
import { type RecordFinding, latin1Bytes } from '../../../core/payroll/recordFormat.ts'
import { accidentOffices } from '../../../core/payroll/svBuild.ts'
import { svSources } from '../../../core/payroll/svRecords.ts'
import { firmReasons } from '../../../core/payroll/firmReasons.ts'
import { firmForms, xmlSources } from '../../../core/payroll/svXml.ts'
import { AppError, client, fileResponse, type Module, zDate, zId, zMonth } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { eubpSettings } from './eubp.ts'
import { clientOf } from './files.ts'
import { employee } from './service.ts'
import { payrollSettings, svFileSettings } from './settings.ts'
import { zNote } from './stored.ts'
import { type FileProcedure, fileProcedures, receiverName, storedFiles, svGroups, svItems, writeSvFile } from './svFiles.ts'

const zSettings = z.object({
  accident: z.object({
    office: z.string().trim().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht.'),
    firm: z.string().trim().transform((v) => v.replace(/[\s-]/g, '')).refine((v) => /^(\d{15})?$/.test(v), 'Die Unternehmensnummer hat fünfzehn Ziffern: zwölf und drei für das Unternehmen, meist 001.').refine((v) => v === '' || isFirmNumber(v), 'Diese Unternehmensnummer stimmt nicht, die Prüfziffer passt nicht.'),
    institution: z.string().trim().transform((v) => v.replace(/\s/g, '')).refine((v) => /^(\d{9})?$/.test(v), 'Das Institutionskennzeichen hat neun Ziffern.'),
  }),
  bank: z.object({ iban: z.string().trim().max(42), bic: z.string().trim().max(11), holder: z.string().trim().max(50) }),
  payerChange: zDate.nullable(),
  dvka: z.string().trim().refine((nr) => nr === '' || isSenderNumber(nr), 'Diese Absendernummer stimmt nicht.'),
  firm: z.object({ reason: z.enum(Object.keys(firmReasons) as [keyof typeof firmReasons]), date: zDate.nullable(), form: z.string().refine((f) => f === '' || firmForms.some((x) => x.key === f)), branch: z.string().trim().regex(/^(\d{5})?$/, 'Die Wirtschaftsunterklasse hat fünf Ziffern.') }).nullable(),
})
/** An import may bring a procedure that does not exist. */
const kindOf = (procedure: string) => (Object.hasOwn(fileProcedures, procedure) ? fileProcedures[procedure as FileProcedure] : undefined)
const zProcedure = z.enum(Object.keys(fileProcedures) as [FileProcedure])

/** Fields that are wrong because something was not entered, and where it belongs. */
const [files, wages, firm, staff] = ['Angaben auf dieser Seite', 'Lohneinstellungen', 'Stammdaten', 'Mitarbeiter'] as const
const places: Record<string, [name: string, place: string]> = {
  'DSKO NAME-AP': ['Ansprechpartner', files], 'DSKO TEL-AP': ['Telefon des Ansprechpartners', files], 'DSKO EMAIL-AP': ['E-Mail des Ansprechpartners', files], 'DSKO PLZ': ['Postleitzahl des Absenders', firm], 'DSKO ORT': ['Ort des Absenders', firm],
  'DSER TEL-AA': ['Telefon des Ansprechpartners', files], 'DSER NAME-AA': ['Ansprechpartner', files], 'DSLW NAME-AP': ['Ansprechpartner', files], 'DSLW TEL-AP': ['Telefon des Ansprechpartners', files], 'DSLW EMAIL-AP': ['E-Mail des Ansprechpartners', files],
  'BW02 PLZ': ['Postleitzahl des Mandanten', firm], 'BW02 ORT': ['Ort des Mandanten', firm], 'BW02 NAME1': ['Name des Mandanten', firm], 'DSLW PLZ': ['Postleitzahl', firm], 'DSLW ORT': ['Ort', firm],
  'DSME ST-AG': ['Steuernummer des Mandanten', firm], 'DSME IDNR-AN': ['Steuer-Identifikationsnummer', staff], 'DSME TTSC': ['Tätigkeitsschlüssel', staff], 'DSME GTST': ['Gefahrtarifstelle', staff], 'DSME PLZ': ['Postleitzahl', staff], 'DSME ORT': ['Wohnort', staff], 'DSME VSNR': ['Versicherungsnummer', staff],
  'DSME GBOT': ['Geburtsort', staff], 'DSME GBLD': ['Geburtsland', staff], 'DSME GBDT': ['Geburtsdatum', staff], 'DSER GEBDA': ['Geburtsdatum', staff], 'DSLW GEBURTSDAT': ['Geburtsdatum', staff], 'DSER GE': ['Geschlecht', staff], 'DSME SASC': ['Staatsangehörigkeit', staff],
  'DSAB PLZ': ['Postleitzahl', staff], 'DSAB ORT': ['Wohnort', staff], 'DSNE PLZ': ['Postleitzahl', staff], 'DSNE ORT': ['Wohnort', staff], 'DXBD Unternehmensnummer': ['Unternehmensnummer', files], 'DXBD Wirtschaftsunterklasse': ['Wirtschaftsunterklasse', files],
  'DXEB Vsnr': ['Versicherungsnummer', staff], 'A1_Antrag_Entsendung Geburtsort': ['Geburtsort', staff], 'A1_Antrag_Entsendung Geburtsland': ['Geburtsland', staff], 'A1_Ausnahmevereinbarung_Arbeitgeber Geburtsort': ['Geburtsort', staff], 'A1_Ausnahmevereinbarung_Arbeitgeber Geburtsland': ['Geburtsland', staff],
  'DSLN UNRS': ['Unternehmensnummer', files], 'DSAS UNRS': ['Unternehmensnummer', files], 'DSLN PIN': ['PIN für den Lohnnachweis', wages], 'DSAS PIN': ['PIN für den Lohnnachweis', wages], 'DSLN GTST': ['Gefahrtarifstelle', staff], 'DSLN BBNRUV': ['Unfallversicherung', files], 'DSAS BBNRUV': ['Unfallversicherung', files],
  'DSME UNRS': ['Unternehmensnummer', files], 'DSME BBNRUV': ['Unfallversicherung', files], 'BW03 BBNRZA': ['Zahlstellennummer', wages], 'DSVZ BBNRVU': ['Zahlstellennummer', wages], 'DSZK BBNRVU': ['Zahlstellennummer', wages], 'DSVZ AZVU': ['Aktenzeichen der Betriebsrente', staff], 'DSVZ PLZ': ['Postleitzahl', staff], 'DSVZ ORT': ['Wohnort', staff],
  'DSZK NAME-AP': ['Ansprechpartner', files], 'DSZK TEL-AP': ['Telefon des Ansprechpartners', files], 'DSZK EMAIL-AP': ['E-Mail des Ansprechpartners', files], 'DSZK PLZ': ['Postleitzahl', firm], 'DSZK ORT': ['Ort', firm],
}

export const svFilesApi = {
  /** Records for the social security bodies: what is ready, what lacks something, and the files written so far. */
  svFiles: client('lohn:read', { month: zMonth }, (c, { month }) => {
    const created = localTime()
    const companyNumber = payrollSettings(c.client).companyNumber
    const items = companyNumber ? svItems(c.db, c.client, month, created) : []
    const stored = storedFiles(c.db, c.clientId)
    const written = new Map(stored.toReversed().flatMap((f) => (f.content ?? []).map((r) => [r.id, f] as const)))
    const names = new Map(c.db.all<{ number: number; name: string }>("SELECT number, firstName || ' ' || lastName AS name FROM employees WHERE clientId = ?", [c.clientId]).map((e) => [String(e.number), e.name]))
    const label = (f: RecordFinding) => {
      const [name, place] = places[`${f.record} ${f.field}`] ?? [f.field.replaceAll('_', ' '), null]
      return { ...f, who: names.get(f.who ?? '') ?? f.who, label: name, place }
    }
    return {
      companyNumber, payer: payrollSettings(c.client).payerNumber !== '', settings: svFileSettings(c.client), contact: eubpSettings(c.db, c.client).contact, sender: eubpSettings(c.db, c.client).sender, offices: accidentOffices, sources: [...svSources, ...xmlSources], forms: firmForms.map((f) => ({ value: f.key, label: f.name })),
      groups: svGroups(c.db, c.client, items, created).map(({ text, findings, items: list, ...g }) => {
        const last = list.map((i) => written.get(i.id)).filter((f) => f !== undefined).sort((a, b) => b.id - a.id)[0]
        return { ...g, size: text.length, items: list, findings: findings.slice(0, 100).map(label), written: last && list.every((i) => written.has(i.id)) ? { number: last.number, on: formatDate(last.createdAt.slice(0, 10)) } : null }
      }),
      waiting: items.filter((i) => i.gaps.length).map(({ id, procedure, who, title, gaps, claim }) => ({ id, what: fileProcedures[procedure].title, who, title, gaps, claim: claim ?? null })),
      stored: stored.map((f) => ({ id: f.id, title: kindOf(f.procedure)?.title ?? 'Datei', receiverName: receiverName(f.receiver), number: f.number, count: f.content?.length ?? null, createdAt: f.createdAt })),
    }
  }),
  writeSvFile: client('lohn:write', { month: zMonth, procedure: zProcedure, receiver: z.string().max(15), id: z.string().max(40).nullish() }, (c, { month, procedure, receiver, id: item }) => {
    const id = writeSvFile(c.db, c.client, month, { procedure, receiver, id: item }, c.user.id)
    c.audit('create', 'payFile', id, { procedure, receiver })
    return id
  }),
  /** Sender and contact are the same as for the audit of the pension insurance. */
  saveSvFileSettings: client('lohn:write', { settings: zSettings, sender: z.string().trim().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht.'), contact: z.object({ sex: z.enum(['M', 'W']), name: z.string().trim().max(30), phone: z.string().trim().max(20), email: z.email('Diese E-Mail-Adresse stimmt nicht.').or(z.literal('')) }) }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'svFiles', i.settings)
    saveClientSetting(c.db, c.clientId, 'eubp', { ...eubpSettings(c.db, c.client), sender: i.sender, contact: i.contact })
    c.audit('update', 'svFileSettings', c.clientId)
  }),
  saveClaimNote: client('lohn:write', { employeeId: zId, month: zMonth, kind: z.enum(['sick', 'ban', 'maternity']), note: zNote }, (c, { employeeId, month, kind, note }) => {
    employee(c.db, c.clientId, employeeId)
    c.db.run('INSERT INTO payClaimNotes (employeeId, clientId, month, kind, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (employeeId, month, kind) DO UPDATE SET data = excluded.data', [employeeId, c.clientId, month, kind, JSON.stringify(note)])
    c.audit('update', 'payClaimNote', employeeId, { month, kind })
  }),
}

export const svFileRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/sv-file/:id': (c) => {
    const client = clientOf(c)
    const id = zId.safeParse(Number(c.params.id))
    const row = id.success ? c.db.one<{ procedure: FileProcedure; receiver: string; number: number; text: string; createdAt: string }>('SELECT procedure, receiver, number, text, createdAt FROM payFiles WHERE id = ? AND clientId = ?', [id.data, client.id]) : null
    if (!row) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    const xml = row.text.startsWith('<?xml')
    return fileResponse(latin1Bytes(row.text), `${kindOf(row.procedure)?.mark ?? 'Datei'}_${row.receiver}_${String(row.number).padStart(6, '0')}.${xml ? 'xml' : 'txt'}`, `${xml ? 'application/xml' : 'text/plain'}; charset=iso-8859-1`)
  },
}
