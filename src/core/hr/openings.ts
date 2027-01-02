import { type IsoDate, localDay } from '../dates.ts'
import { el, escapeXml, xml } from '../xml.ts'

export const employments = { full: 'Vollzeit', part: 'Teilzeit', fullOrPart: 'Vollzeit oder Teilzeit', minijob: 'Minijob', temporary: 'Befristet', apprentice: 'Ausbildung', intern: 'Praktikum oder Werkstudium' } as const
export type Employment = keyof typeof employments
export const salaryUnits = { hour: 'je Stunde', month: 'im Monat', year: 'im Jahr' } as const
export type SalaryUnit = keyof typeof salaryUnits

/** What the public sees of an opening. */
export interface Opening {
  id: number
  title: string
  text: string
  employment: Employment
  street: string | null
  zip: string | null
  city: string | null
  /** Only from home. */
  remote: boolean
  /** Cents gross. */
  salaryFrom: number | null
  salaryTo: number | null
  salaryUnit: SalaryUnit
  start: IsoDate | null
  until: IsoDate | null
  publishedAt: string
  employer: string
}

export type Block = { lines: string[] } | { items: string[] }
/** Paragraphs, and lists of the lines that begin with a dash. */
export function blocks(text: string): Block[] {
  return text.trim().split(/\n\s*\n/).flatMap((part) => {
    const out: Block[] = []
    for (const line of part.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const item = line.match(/^[-–•*]\s+(.+)$/)?.[1]
      const last = out.at(-1)
      if (item) last && 'items' in last ? last.items.push(item) : out.push({ items: [item] })
      else last && 'lines' in last ? last.lines.push(line) : out.push({ lines: [line] })
    }
    return out
  })
}
export const toHtml = (text: string): string =>
  blocks(text).map((b) => ('items' in b ? `<ul>${b.items.map((i) => `<li>${escapeXml(i)}</li>`).join('')}</ul>` : `<p>${b.lines.map(escapeXml).join('<br>')}</p>`)).join('')

// Values of schema.org/employmentType as search engines read them.
const kinds: Record<Employment, string | string[]> = { full: 'FULL_TIME', part: 'PART_TIME', fullOrPart: ['FULL_TIME', 'PART_TIME'], minijob: 'PART_TIME', temporary: 'TEMPORARY', apprentice: 'OTHER', intern: 'INTERN' }

/** schema.org/JobPosting. */
export function jobPosting(o: Opening, url: string | null): Record<string, unknown> {
  const pay = o.salaryFrom ?? o.salaryTo
  return {
    '@context': 'https://schema.org', '@type': 'JobPosting', title: o.title, description: toHtml(o.text), datePosted: localDay(o.publishedAt), ...(o.until && { validThrough: `${o.until}T23:59:59` }), employmentType: kinds[o.employment],
    hiringOrganization: { '@type': 'Organization', name: o.employer }, identifier: { '@type': 'PropertyValue', name: o.employer, value: String(o.id) },
    ...(o.remote ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'DE' } }
      : { jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', ...(o.street && { streetAddress: o.street }), ...(o.zip && { postalCode: o.zip }), ...(o.city && { addressLocality: o.city }), addressCountry: 'DE' } } }),
    ...(pay && { baseSalary: { '@type': 'MonetaryAmount', currency: 'EUR', value: { '@type': 'QuantitativeValue', ...(o.salaryFrom && o.salaryTo ? { minValue: o.salaryFrom / 100, maxValue: o.salaryTo / 100 } : { value: pay / 100 }), unitText: o.salaryUnit.toUpperCase() } } }),
    ...(o.start && { jobStartDate: o.start }), directApply: true, ...(url && { url }),
  }
}

const money = (cents: number) => (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })
export const salaryText = (o: Pick<Opening, 'salaryFrom' | 'salaryTo' | 'salaryUnit'>): string | null =>
  o.salaryFrom && o.salaryTo ? `${money(o.salaryFrom)} bis ${money(o.salaryTo)} € brutto ${salaryUnits[o.salaryUnit]}` : o.salaryFrom || o.salaryTo ? `${o.salaryTo && !o.salaryFrom ? 'bis ' : 'ab '}${money((o.salaryFrom ?? o.salaryTo)!)} € brutto ${salaryUnits[o.salaryUnit]}` : null

/** List of openings with the element names most job boards take. */
export function jobFeedXml(publisher: string, list: (Opening & { url: string })[], at: string): string {
  return xml(el('source', null, el('publisher', null, publisher), el('lastBuildDate', null, new Date(at).toUTCString()), list.map((o) => el('job', null,
    el('title', null, o.title), el('date', null, new Date(o.publishedAt).toUTCString()), el('referencenumber', null, o.id), el('url', null, o.url), el('company', null, o.employer), o.city && el('city', null, o.city), o.zip && el('postalcode', null, o.zip), el('country', null, 'DE'),
    o.remote && el('remotetype', null, 'Fully remote'), el('jobtype', null, employments[o.employment]), salaryText(o) && el('salary', null, salaryText(o)), o.until && el('expirationdate', null, o.until), el('description', null, toHtml(o.text)),
  ))), 'utf-8')
}
