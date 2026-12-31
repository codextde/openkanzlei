import { year as yearOf } from '../../../core/dates.ts'
import { type ReliefId } from '../../../core/tax/reliefs/energy.ts'
import { AppError, defineModule, fileResponse, type RouteCtx } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { reliefDemo } from './demo.ts'
import { certificateApi, certificateForm, certificateNote, loadCertificate } from './certificate.ts'
import { dutiesPdf, dutyApi } from './duties.ts'
import { reportApi } from './dutyReports.ts'
import { readSellerFile } from './sellerFile.ts'
import { dutySheet, matrixCsv, sellerTemplate } from './dutySheets.ts'
import { drinkApi, drinkNote, drinkSheet } from './drinks.ts'
import { energyApi, energyForm, energyNote, loadEnergy, sheetsOf } from './energy.ts'
import { sheetNote } from './energySheets.ts'
import { formCsv, formPdf } from './form.ts'
import { intrastatApi, intrastatFile } from './intrastat.ts'
import { quantityApi, quantityForm, zQuantityKind } from './quantities.ts'
import { loadResearch, loadSheet, researchApi } from './research.ts'
import { researchForm, researchNote, sheetPdf } from './researchForm.ts'
import { reliefSchema } from './schema.ts'

const open = (c: RouteCtx) => c.requireClient(Number(c.params.clientId), 'steuern:read')
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, `${name}.pdf`, 'application/pdf', true)
const csvFile = (text: string, name: string) => fileResponse(text, `${name}.csv`, 'text/csv; charset=utf-8')

const researchOf = (c: RouteCtx) => {
  const owner = open(c)
  const data = loadResearch(c.db, owner, c.params.end)
  return { owner, name: `Forschungszulage ${data.period.name.replace('/', '-')}`, data, sections: researchForm(c.db, owner, data) }
}
const energyOf = (c: RouteCtx) => {
  const owner = open(c)
  const data = loadEnergy(c.db, owner, Number(c.params.year))
  const [id, part] = c.params.relief!.split('-') as [ReliefId, string?]
  const relief = data.reliefs.find((r) => r.id === id && r.part === Number(part ?? 0))
  if (!relief) throw new AppError('Für diese Entlastung gibt es keine Mengen.', undefined, 404)
  const span = `${relief.span} ${data.year}`
  return { owner, relief, span, name: `${relief.title} ${relief.part ? span : data.year}`, sections: energyForm(owner, data, relief) }
}
const sheetOf = (c: RouteCtx) => {
  const owner = open(c)
  const sheet = sheetsOf(c.db, owner, loadEnergy(c.db, owner, yearParam(c))).find((s) => s.key === c.params.sheet)
  if (!sheet) throw new AppError('Diese Erklärung ist nicht nötig.', undefined, 404)
  return { owner, sheet, name: `${sheet.title.replace(/[„“]/g, '')} ${sheet.year}` }
}

const certificateOf = (c: RouteCtx) => {
  const owner = open(c)
  const data = loadCertificate(c.db, owner, Number(c.params.project))
  return { owner, title: data.project.title, name: `Bescheinigung ${data.project.title.replace(/[^\p{L}\p{N} -]/gu, '').slice(0, 60)}`, sections: certificateForm(owner, data) }
}
const yearParam = (c: RouteCtx) => {
  const year = Number(c.params.year)
  if (!Number.isInteger(year) || year < 2023 || year > 2100) throw new AppError('Dieses Jahr gibt es nicht.', undefined, 404)
  return year
}
/** Reports to the authorities are prepared by the firm: the portal of the client never sees them. */
const openStaff = (c: RouteCtx) => {
  requireStaff(c.user)
  return open(c)
}
const quantitiesOf = (c: RouteCtx) => {
  const owner = openStaff(c)
  const kind = zQuantityKind.safeParse(c.params.kind)
  if (!kind.success) throw new AppError('Diese Übersicht gibt es nicht.', undefined, 404)
  const year = yearParam(c)
  const title = kind.data === 'plastic' ? 'Einwegkunststoff' : 'Verpackungen'
  return { owner, year, title, name: `Mengen ${title} ${year}`, sections: quantityForm(c.db, owner.id, kind.data, year) }
}

export default defineModule({
  migrations: reliefSchema,
  api: { ...researchApi, ...certificateApi, ...energyApi, ...drinkApi, ...dutyApi, ...reportApi, ...intrastatApi, ...quantityApi },
  routes: {
    'GET /reliefs/:clientId/research/:end/entry-aid.pdf': async (c) => {
      const { owner, data, name, sections } = researchOf(c)
      return pdf(await formPdf(c.db, owner, { title: 'Eingabehilfe Forschungszulage', subtitle: `Wirtschaftsjahr ${data.period.name}`, note: researchNote, sections }), `Eingabehilfe ${name}`)
    },
    'GET /reliefs/:clientId/research/:end/entry-aid.csv': (c) => {
      const { name, sections } = researchOf(c)
      return csvFile(formCsv(sections), `Eingabehilfe ${name}`)
    },
    'GET /reliefs/:clientId/certificate/:project/sheet.pdf': async (c) => {
      const { owner, name, title, sections } = certificateOf(c)
      return pdf(await formPdf(c.db, owner, { title: 'Antrag auf Bescheinigung', subtitle: title, note: certificateNote, sections, prose: true }), name)
    },
    'GET /reliefs/:clientId/certificate/:project/sheet.csv': (c) => {
      const { name, sections } = certificateOf(c)
      return csvFile(formCsv(sections), name)
    },
    'GET /reliefs/:clientId/time-sheet/:person/:project/sheet.pdf': async (c) => {
      const owner = open(c)
      const sheet = loadSheet(c.db, owner, Number(c.params.person), Number(c.params.project))
      return pdf(await sheetPdf(c.db, owner, sheet), `Stundenzettel ${sheet.person.name} ${yearOf(sheet.period.end)}`)
    },
    'GET /reliefs/:clientId/energy/:year/:relief/entry-aid.pdf': async (c) => {
      const { owner, relief, span, name, sections } = energyOf(c)
      return pdf(await formPdf(c.db, owner, { title: `Eingabehilfe ${relief.law}`, subtitle: `${relief.title}, ${span}`, note: energyNote, sections }), `Eingabehilfe ${name}`)
    },
    'GET /reliefs/:clientId/energy/:year/:relief/entry-aid.csv': (c) => {
      const { name, sections } = energyOf(c)
      return csvFile(formCsv(sections), `Eingabehilfe ${name}`)
    },
    'GET /reliefs/:clientId/energy-sheets/:year/:sheet/sheet.pdf': async (c) => {
      const { owner, sheet, name } = sheetOf(c)
      return pdf(await formPdf(c.db, owner, { title: sheet.title, subtitle: `Kalenderjahr ${sheet.year}`, note: sheetNote, sections: sheet.sections }), name)
    },
    'GET /reliefs/:clientId/energy-sheets/:year/:sheet/sheet.csv': (c) => {
      const { sheet, name } = sheetOf(c)
      return csvFile(formCsv(sheet.sections), name)
    },
    'GET /reliefs/:clientId/drinks/:month/:way/sheet.pdf': async (c) => {
      const owner = open(c)
      const { title, name, sections } = drinkSheet(c.db, owner, c.params.month!, c.params.way!)
      return pdf(await formPdf(c.db, owner, { title, subtitle: c.params.month!.split('-').reverse().join('/'), note: drinkNote, sections }), name)
    },
    'GET /reliefs/:clientId/drinks/:month/:way/sheet.csv': (c) => {
      const { name, sections } = drinkSheet(c.db, open(c), c.params.month!, c.params.way!)
      return csvFile(formCsv(sections), name)
    },
    'GET /reliefs/:clientId/duties/:year/check.pdf': async (c) => {
      const owner = open(c)
      const year = yearParam(c)
      return pdf(await dutiesPdf(c.db, owner, year), `Meldepflichten ${year}`)
    },
    'GET /reliefs/:clientId/duty-files/:id': (c) => {
      const owner = openStaff(c)
      const file = c.db.one<{ name: string; content: string }>('SELECT name, content FROM dutyFiles WHERE id = ? AND clientId = ?', [Number(c.params.id), owner.id])
      if (!file) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
      return fileResponse(file.content, file.name, 'application/xml')
    },
    'GET /reliefs/:clientId/duty-sheets/:kind/:year/sheet.pdf': async (c) => {
      const id = Number(c.url.searchParams.get('id')) || null
      return pdf(await dutySheet(c.db, openStaff(c), c.params.kind!, yearParam(c), id), `Übersicht ${c.params.kind} ${c.params.year}`)
    },
    'GET /reliefs/:clientId/duty-sheets/platform/:year/vorlage.csv': (c) => { openStaff(c); return csvFile(sellerTemplate(), 'Vorlage Anbieter') },
    'POST /reliefs/:clientId/platform-sellers': readSellerFile,
    'GET /reliefs/:clientId/duty-sheets/matrix/:year/matrix.csv': (c) => csvFile(matrixCsv(c.db, openStaff(c), yearParam(c)), `Transaktionsmatrix ${c.params.year}`),
    'GET /reliefs/:clientId/intrastat/:month/:format': (c) => {
      const file = intrastatFile(c.db, openStaff(c), c.params.month!, c.params.format!)
      return fileResponse(file.text, file.name, file.mime)
    },
    'GET /reliefs/:clientId/quantities/:kind/:year/sheet.pdf': async (c) => {
      const { owner, year, title, name, sections } = quantitiesOf(c)
      return pdf(await formPdf(c.db, owner, { title: `Mengenregister ${title}`, subtitle: `Kalenderjahr ${year}`, note: 'Zum Eintippen im Portal der Behörde. Die Monatszeilen sind der Nachweis für die Prüfung.', sections }), name)
    },
    'GET /reliefs/:clientId/quantities/:kind/:year/sheet.csv': (c) => {
      const { name, sections } = quantitiesOf(c)
      return csvFile(formCsv(sections), name)
    },
  },
  demo: reliefDemo,
})
