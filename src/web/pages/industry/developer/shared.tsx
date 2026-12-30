import { formatDate } from '~/core/dates.ts'
import type { Out } from '../../../api.ts'

export type SiteRow = Out<'industry', 'devSites'>[number]
export type UnitRow = SiteRow['units'][number]

export const file = (clientId: number, path: string): string => `/api/industry/developer/${clientId}/${path}`
export const saleNames = { exempt: 'Steuerfrei', option: 'Mit Umsatzsteuer (Option)' } as const
export const day = (date: string | null) => (date ? formatDate(date) : 'fehlt')
export const billed = (u: UnitRow) => u.stages.filter((s) => ['open', 'partial', 'paid'].includes(s.bill.state)).length
/** The next instalment that may be asked for today. */
export const nextStage = (u: UnitRow) => (u.contractOn && !u.open.length && u.final === null ? u.stages.find((s) => s.bill.state === 'planned' && (s.reachedOn !== null || u.guaranteed)) : undefined)
