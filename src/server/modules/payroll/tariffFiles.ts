import { AppError, fileResponse, type Module } from '../../module.ts'
import { csv } from '../system/csv.ts'
import { fundNoticeText } from './fundNotice.ts'
import { fundYear } from './tariffApi.ts'

const euro = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')

export const tariffRoutes: NonNullable<Module['routes']> = {
  /** The yearly notice as a file of the DATÜV-ZVE, in ISO 8859-1. */
  'GET /payroll/:clientId/fund-notice': (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'lohn:read')
    const year = Number(c.url.searchParams.get('year'))
    if (!(year >= 2020 && year <= 2100)) throw new AppError('Das Jahr stimmt nicht.')
    const text = fundNoticeText(c.db, client, year)
    return fileResponse(Uint8Array.from(text, (x) => (x.charCodeAt(0) < 256 ? x.charCodeAt(0) : 63)), `ZVE ${year} ${client.name}.txt`.replace(/[/\\]/g, '-'), 'text/plain; charset=iso-8859-1')
  },
  /** Yearly figures for the pension fund, to be typed or read into its portal. */
  'GET /payroll/:clientId/fund': (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'lohn:read')
    const year = Number(c.url.searchParams.get('year'))
    if (!(year >= 2020 && year <= 2100)) throw new AppError('Das Jahr stimmt nicht.')
    const rows = fundYear(c.db, client, year)
    const header = ['Personalnummer', 'Name', 'Versicherungsnummer', 'Von', 'Bis', 'Umlagemonate', 'Zusatzversorgungspflichtiges Entgelt', 'Umlage Arbeitgeber', 'Umlage Mitarbeiter', 'Beitrag Arbeitgeber', 'Beitrag Mitarbeiter', 'Sanierungsgeld']
    const text = csv(header, rows.map((r) => [r.number, r.name, r.svNumber, r.from, r.to, r.months, ...[r.pensionable, r.levy, r.levyOwn, r.capital, r.capitalOwn, r.restructuring].map(euro)]))
    return fileResponse(new TextEncoder().encode(text), `Zusatzversorgung ${year} ${client.name}.csv`.replace(/[/\\]/g, '-'), 'text/csv; charset=utf-8')
  },
}
