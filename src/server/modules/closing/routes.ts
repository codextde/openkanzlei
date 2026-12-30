import type { TaxonomyVersion } from '../../../core/closing/ebilanz/taxonomy.ts'
import { releases } from '../../../core/closing/ebilanz/taxonomy.ts'
import { xml } from '../../../core/xml.ts'
import { formatCents } from '../../../core/money.ts'
import { AppError, fileResponse, type Permission, type RouteCtx } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { typeOf } from '../documents/mime.ts'
import { saveDocument } from '../files/service.ts'
import { requireStaff } from '../portal/service.ts'
import { fileName } from '../reports/package.ts'
import { csv } from '../system/csv.ts'
import { entriesCsv } from '../taxes/entries.ts'
import { disclosed, publicationXhtml, webValues } from './disclosure.ts'
import { yearNames } from './statement.ts'
import { ebilanzOf, instanceOf } from './ebilanz.ts'
import { ebilanzPdf } from './ebilanzView.ts'
import { partnerEbilanz, partnerRecord } from './partnerEbilanz.ts'
import { filledAnnexes } from './eur/filing.ts'
import { eurPdf } from './eur/pdf.ts'
import { eurReturn } from './eur/return.ts'
import { scopeOf } from './helpers/frame.ts'
import { scalePdf } from './scalePdf.ts'
import { installTaxonomy } from './taxonomy.ts'
import { closingPdf, type VersionKind, versionKinds, versionName } from './versions.ts'

const pdf = 'application/pdf'
function yearOf(c: RouteCtx, permission: Permission = 'abschluss:read') {
  requireStaff(c.user)
  const client = c.requireClient(Number(c.params.clientId), permission)
  return { client, fy: fiscalYear(c.db, client.id, Number(c.params.yearId)) }
}
function recordOf(c: RouteCtx) {
  const { client, fy } = yearOf(c)
  const record = partnerRecord(c.db, client, fy, Number(c.params.shareholderId), c.params.kind === 'supplement' ? 'supplement' : 'special')
  return { client, fy, record, report: partnerEbilanz(c.db, client, fy, record) }
}

export const closingRoutes = {
  /** Preview, always a draft: nothing is filed. */
  'GET /closing/:clientId/:yearId/pdf/:kind': async (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    const kind = c.params.kind as VersionKind
    if (!(kind in versionKinds)) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
    return fileResponse(await closingPdf(c.db, client, fy, kind, true), fileName([versionName(kind, client), fy.name, client.name, 'Entwurf'], 'pdf'), pdf, true)
  },
  'GET /closing/:clientId/:yearId/ebilanz.pdf': async (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(await ebilanzPdf(c.db, client, fy, 'Lesefassung zur Prüfung'), fileName(['E-Bilanz', fy.name, client.name], 'pdf'), pdf, true)
  },
  'GET /closing/:clientId/:yearId/ebilanz.xbrl': (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(xml(instanceOf(ebilanzOf(c.db, client, fy))), fileName(['E-Bilanz', fy.name, client.name], 'xbrl'), 'application/xml')
  },
  /** A partner's own balance sheet; `kind` is special or supplement. */
  'GET /closing/:clientId/:yearId/partner/:shareholderId/:kind/ebilanz.pdf': async (c: RouteCtx) => {
    const { client, fy, record, report } = recordOf(c)
    return fileResponse(await ebilanzPdf(c.db, client, fy, 'Lesefassung zur Prüfung', report, `E-Bilanz, ${record.title}`), fileName(['E-Bilanz', record.title], 'pdf'), pdf, true)
  },
  'GET /closing/:clientId/:yearId/partner/:shareholderId/:kind/ebilanz.xbrl': (c: RouteCtx) => {
    const { record, report } = recordOf(c)
    return fileResponse(xml(instanceOf(report)), fileName(['E-Bilanz', record.title], 'xbrl'), 'application/xml')
  },
  'GET /closing/:clientId/:yearId/zinsstaffel.pdf': async (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(await scalePdf(scopeOf(c.db, client, fy)), fileName(['Zinsstaffel', fy.name, client.name], 'pdf'), pdf, true)
  },
  /** The annexes EÜR, AVEÜR and SZ to look at and to type into Mein ELSTER. */
  'GET /closing/:clientId/:yearId/euer.pdf': async (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(await eurPdf(c.db, client, fy), fileName(['Anlage EÜR', fy.name, client.name], 'pdf'), pdf, true)
  },
  'GET /closing/:clientId/:yearId/euer.csv': (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(entriesCsv(filledAnnexes(eurReturn(c.db, client, fy))), fileName(['Anlage EÜR', fy.name, client.name], 'csv'), 'text/csv; charset=utf-8')
  },
  'GET /closing/:clientId/:yearId/publication.xhtml': (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    return fileResponse(publicationXhtml(c.db, client, fy), fileName(['Offenlegung', fy.name, client.name], 'xhtml'), 'application/xhtml+xml')
  },
  'GET /closing/:clientId/:yearId/publication.csv': (c: RouteCtx) => {
    const { client, fy } = yearOf(c)
    const [head, ...rows] = webValues(disclosed(c.db, client, fy), yearNames(c.db, fy)).flatMap((t) => [[t.title, ...t.years.filter((y) => y !== null)], ...t.rows.map((r) => [`${r.no} ${r.label}`.trim(), ...[r.amount, ...(t.years[1] ? [r.previous] : [])].map(formatCents)]), []])
    return fileResponse(csv(head!, rows), fileName(['Offenlegung', fy.name, client.name], 'csv'), 'text/csv; charset=utf-8')
  },
  /** A paper for the working file or the proof of a publication. */
  'POST /closing/:clientId/:yearId/file': async (c: RouteCtx) => {
    const { client, fy } = yearOf(c, 'abschluss:write')
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File) || file.size === 0) throw new AppError('Es ist keine Datei angekommen.')
    if (file.size > 40_000_000) throw new AppError('Die Datei ist größer als 40 MB.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const id = c.db.tx(() => saveDocument(c.db, { clientId: client.id, name: file.name, mime: typeOf(file.name, bytes), bytes, kind: 'report', folder: 'Abschluss', status: 'filed', title: file.name, date: fy.end, source: 'closing', userId: c.user.id }))
    c.audit('upload', 'closingFile', id, { name: file.name })
    return Response.json({ id, name: file.name })
  },
  /** For computers without access to the internet: the official ZIP, loaded elsewhere. */
  'POST /closing/:clientId/taxonomy/:version': async (c: RouteCtx) => {
    requireStaff(c.user)
    c.requireClient(Number(c.params.clientId), 'abschluss:write')
    const version = c.params.version as TaxonomyVersion
    const file = (await c.req.formData()).get('file')
    if (!(version in releases) || !(file instanceof File)) throw new AppError('Bitte das ZIP der Taxonomie wählen.')
    if (file.size > 10_000_000) throw new AppError('Die Datei ist zu groß für das amtliche Paket.')
    installTaxonomy(c.db, version, new Uint8Array(await file.arrayBuffer()))
    c.audit('upload', 'taxonomy', version)
    return Response.json({ ok: true })
  },
}
