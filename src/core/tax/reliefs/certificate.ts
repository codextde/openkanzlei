import data from '../../../data/steuer/zulagen-forschung.json' with { type: 'json' }
import { type IsoDate, year as yearOf } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'

/** Answers for the certificate of the BSFZ, in the order of its portal. Everything is typed in there: the BSFZ publishes no data format. */
export const certificateLaw = data.certificate
export interface Outside {
  id: string
  name: string
  /** Relation to the applicant, or the kind of institution. */
  kind: string
  legalForm: string
  country: string
  address: string
}
export interface Contractor extends Outside {
  /** Not chosen yet: only the country and the costs count. */
  unknown: boolean
  work: string
  costs: Record<number, Cents>
}
export interface WorkPackage {
  title: string
  /** "2026-02" */
  from: string
  to: string
  /** "own" for the applicant, else the id of a contractor. */
  by: string[]
  months: number
  hours: number
}
export interface CertificateAsset {
  name: string
  maker: string
  model: string
  count: number
  why: string
  /** Of one piece. */
  price: Cents
  year: number
  packages: string[]
}
export interface CertificateYear {
  year: number
  pay: Cents
  /** Months of scientific, technical and other staff. */
  science: number
  technical: number
  other: number
  /** Hours of owners and partners. */
  ownHours: number
  material: Cents
  misc: Cents
  /** Costs that other grants cover. */
  aidPay: Cents
  aidContracts: Cents
}
export interface Certificate {
  field: string
  /** Project that was decided on before, and why it comes again. */
  previous: string
  reasons: string
  own: boolean
  contract: 'none' | 'part' | 'all'
  cooperation: boolean
  common: string
  goal: string
  state: string
  work: string
  risk: string
  use: string
  keywords: string[]
  contractors: Contractor[]
  partners: Outside[]
  packages: WorkPackage[]
  assets: CertificateAsset[]
  years: CertificateYear[]
}
export const emptyCertificate = (): Certificate => ({
  field: '', previous: '', reasons: '', own: true, contract: 'none', cooperation: false, common: '', goal: '', state: '', work: '', risk: '', use: '', keywords: [], contractors: [], partners: [], packages: [], assets: [], years: [],
})
export const emptyCertificateYear = (year: number): CertificateYear => ({ year, pay: 0, science: 0, technical: 0, other: 0, ownHours: 0, material: 0, misc: 0, aidPay: 0, aidContracts: 0 })
export const staffMonths = (y: CertificateYear): number => y.science + y.technical + y.other
export const contractCosts = (c: Certificate, year: number): Cents => (c.contract === 'none' ? 0 : sum(c.contractors.map((x) => x.costs[year] ?? 0)))

export type QuestionKey = 'common' | 'goal' | 'state' | 'work' | 'risk'
export const questionsOf = (c: Pick<Certificate, 'cooperation'>): { key: QuestionKey; label: string; hint: string; limit: number }[] =>
  certificateLaw.questions.filter((q) => q.key !== 'common' || c.cooperation).map((q) => ({ ...q, key: q.key as QuestionKey }))

interface Frame {
  title: string
  start: IsoDate
  end: IsoDate | null
}
export const certificateYears = (p: Pick<Frame, 'start' | 'end'>, today: IsoDate): number[] => {
  const last = yearOf(p.end ?? today)
  return Array.from({ length: Math.max(1, last - yearOf(p.start) + 1) }, (_, n) => yearOf(p.start) + n)
}

const hundredths = (list: number[]) => sum(list.map((n) => Math.round(n * 100)))

/** What the portal would refuse or the examiners would miss. */
export function certificateGaps(c: Certificate, p: Frame, today: IsoDate): string[] {
  const contracts = c.contract === 'none' ? [] : c.contractors
  const gaps: (string | false)[] = [
    !p.end && 'Das voraussichtliche Ende des Vorhabens',
    p.end !== null && yearOf(p.end) > yearOf(today) + certificateLaw.yearsAhead && `Das Ende liegt weiter als drei volle Jahre in der Zukunft. So lange gilt eine Bescheinigung nicht.`,
    !c.field && 'Der Forschungszweig mit Unterkategorie',
    c.previous !== '' && !c.reasons && 'Die Gründe für die erneute Einreichung',
    !c.own && c.contract === 'none' && !c.cooperation && 'Die Tätigkeitsform',
    ...questionsOf(c).map((q) => (!c[q.key].trim() ? `Antwort: ${q.label}` : c[q.key].length > q.limit && `${q.label} Die Antwort ist ${c[q.key].length - q.limit} Zeichen zu lang.`)),
    c.contract !== 'none' && !contracts.length && 'Mindestens ein Auftragnehmer',
    ...contracts.flatMap((x) => {
      const name = x.name || 'Auftragnehmer'
      return [
        !x.unknown && (!x.name || !x.kind || !x.legalForm || !x.address) && `${name}: Name, Art, Rechtsform und Anschrift`,
        !x.work.trim() ? `${name}: Beschreibung der Arbeiten` : x.work.length > certificateLaw.contractorLimit && `${name}: Die Beschreibung ist ${x.work.length - certificateLaw.contractorLimit} Zeichen zu lang.`,
        c.packages.length > 0 && !c.packages.some((w) => w.by.includes(x.id)) && `${name} fehlt im Arbeitsplan`,
      ]
    }),
    c.cooperation && !c.partners.length && 'Mindestens ein Kooperationspartner',
    !c.use && 'Wie die Ergebnisse verwertet werden',
    c.keywords.length < certificateLaw.keywords && 'Mindestens drei Schlagworte',
    !c.packages.length && 'Ein Arbeitsplan mit mindestens einem Arbeitspaket',
    c.own && c.packages.length > 0 && !c.packages.some((w) => w.by.includes('own')) && 'Das Unternehmen selbst fehlt im Arbeitsplan',
    ...c.packages.map((w) => (w.from < p.start.slice(0, 7) || (p.end !== null && w.to > p.end.slice(0, 7)) || w.to < w.from) && `Arbeitspaket „${w.title}“ liegt außerhalb der Laufzeit`),
    c.own && !c.years.some((y) => (y.pay > 0 && staffMonths(y) > 0) || y.ownHours > 0) && 'Personal: Kosten und Personenmonate, oder Stunden der Eigenleistung, in mindestens einem Jahr',
    ...c.years.flatMap((y) => [y.pay > 0 && staffMonths(y) === 0 && `${y.year}: Personenmonate zu den Personalkosten`, y.pay === 0 && staffMonths(y) > 0 && `${y.year}: Personalkosten zu den Personenmonaten`]),
    c.packages.length > 0 && c.years.length > 0 && c.years.every((y) => y.pay > 0 === staffMonths(y) > 0) && hundredths(c.packages.map((w) => w.months)) !== hundredths(c.years.map(staffMonths)) && 'Die Personenmonate im Arbeitsplan und in der Kostentabelle stimmen nicht überein',
    ...c.assets.flatMap((a) => [
      a.price <= certificateLaw.assetOver * 100 && `${a.name}: Zählt nur, wenn ein Stück mehr als 800 € kostet`,
      a.year < certificateLaw.assetFrom && `${a.name}: Zählt nur bei Anschaffung nach dem 27.03.2024`,
      !a.why && `${a.name}: Begründung, warum das Vorhaben es braucht`,
    ]),
  ]
  return gaps.filter((g) => g !== false)
}
