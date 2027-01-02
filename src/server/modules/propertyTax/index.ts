import { today, year } from '../../../core/dates.ts'
import { defineModule, fileResponse, type RouteCtx } from '../../module.ts'
import { FIRST_YEAR } from '../../../core/tax/property/tables.ts'
import { demo } from './demo.ts'
import { landPriceApi } from './landPrices.ts'
import { moneyApi } from './money.ts'
import { municipalApi, readMunicipalFile } from './municipal.ts'
import { calculationPdf, declarationCsv, declarationPdf, registerCsv, remissionLetter, statementOf } from './pdf.ts'
import { registerApi } from './register.ts'
import { propertySchema } from './schema.ts'
import { getProperty } from './store.ts'

const open = (c: RouteCtx) => {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
  return { owner, property: () => getProperty(c.db, owner.id, Number(c.params.id)) }
}
const yearIn = (c: RouteCtx) => Math.max(FIRST_YEAR, Number(c.url.searchParams.get('year')) || year(today()))
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, `${name}.pdf`, 'application/pdf', true)
const csvFile = (text: string, name: string) => fileResponse(text, `${name}.csv`, 'text/csv; charset=utf-8')

export default defineModule({
  migrations: propertySchema,
  api: { ...registerApi, ...moneyApi, ...municipalApi, ...landPriceApi },
  routes: {
    'POST /propertyTax/municipal': readMunicipalFile,
    'GET /propertyTax/:clientId/register.csv': (c) => csvFile(registerCsv(c.db, open(c).owner.id, yearIn(c)), `Grundstücke ${yearIn(c)}`),
    'GET /propertyTax/:clientId/:id/calculation.pdf': async (c) => {
      const { owner, property } = open(c)
      return pdf(await calculationPdf(c.db, owner, property(), yearIn(c)), `Grundsteuer ${yearIn(c)}`)
    },
    'GET /propertyTax/:clientId/:id/statements/:statement/declaration.pdf': async (c) => {
      const { owner, property } = open(c)
      const p = property()
      return pdf(await declarationPdf(c.db, owner, p, statementOf(c.db, p, Number(c.params.statement))), 'Eingabehilfe Grundsteuer')
    },
    'GET /propertyTax/:clientId/:id/statements/:statement/declaration.csv': (c) => {
      const p = open(c).property()
      return csvFile(declarationCsv(p, statementOf(c.db, p, Number(c.params.statement))), 'Eingabehilfe Grundsteuer')
    },
    'GET /propertyTax/:clientId/:id/remissions/:remission/letter.pdf': async (c) => pdf(await remissionLetter(c.db, open(c).owner, Number(c.params.id), Number(c.params.remission)), 'Erlassantrag Grundsteuer'),
  },
  demo,
})
