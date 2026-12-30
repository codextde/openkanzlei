import type { ChartName } from '../../ledger/types.ts'
import type { PackAccount } from '../types.ts'
import type { Sphere } from './spheres.ts'

export type Role = 'dues' | 'entry' | 'levy' | 'gift' | 'goods' | 'waiver' | 'toAssets' | 'sport' | 'ads' | 'food' | 'trainer' | 'office'
interface Own {
  /** Place inside the block of the pack: 5000 + n in SKR03, 8000 + n in SKR04. */
  n: number
  name: string
  like: [skr03: string, skr04: string]
  sphere?: Sphere
  role?: Role
  props?: PackAccount['props']
}
/** Income that is no turnover. */
const free: Own['props'] = { eur: 'ein.103' }
const plain: Own['like'] = ['8200', '4200']
const r7: Own['like'] = ['8300', '4300']
const r19: Own['like'] = ['8400', '4400']
const exempt: Own['like'] = ['8110', '4110']
const cost: Own['like'] = ['4900', '6300']
const reserve: Own['like'] = ['0855', '2960']

/** Places of the accounts other parts of the pack book on. */
export const at = { dues: 0, entry: 1, levy: 2, gift: 5, goods: 6, waiver: 7, toAssets: 8, bequest: 9, trainer: 60, office: 61, project: 100, working: 101, replacement: 102, freeReserve: 103, shares: 104, capital: 105, toReserve: 108, fromReserve: 109 } as const

export const own: Own[] = [
  { n: at.dues, name: 'Mitgliedsbeiträge', like: plain, sphere: 'ideell', role: 'dues', props: free },
  { n: at.entry, name: 'Aufnahmegebühren', like: plain, sphere: 'ideell', role: 'entry', props: free },
  { n: at.levy, name: 'Umlagen der Mitglieder', like: plain, sphere: 'ideell', role: 'levy', props: free },
  { n: at.gift, name: 'Geldspenden', like: plain, sphere: 'ideell', role: 'gift', props: free },
  { n: at.goods, name: 'Sachspenden', like: plain, sphere: 'ideell', role: 'goods', props: free },
  { n: at.waiver, name: 'Spenden durch Verzicht auf Aufwandsersatz', like: plain, sphere: 'ideell', role: 'waiver', props: free },
  { n: at.toAssets, name: 'Zuwendungen in das Vermögen', like: plain, sphere: 'ideell', role: 'toAssets', props: free },
  { n: at.bequest, name: 'Erbschaften und Vermächtnisse', like: plain, sphere: 'ideell', role: 'toAssets', props: free },
  { n: 10, name: 'Zuschüsse von Land, Kreis und Gemeinde', like: plain, sphere: 'ideell', props: free },
  { n: 11, name: 'Zuschüsse von Verbänden und Stiftungen', like: plain, sphere: 'ideell', props: free },
  { n: 12, name: 'Übrige Einnahmen ideeller Bereich', like: plain, sphere: 'ideell', props: free },
  { n: 20, name: 'Zinsen und Kapitalerträge des Vereins', like: ['2650', '7100'], sphere: 'vermoegen' },
  { n: 21, name: 'Mieten und Pachten, langfristig', like: ['8105', '4105'], sphere: 'vermoegen' },
  { n: 22, name: 'Verpachtung von Werberechten 7 %', like: r7, sphere: 'vermoegen' },
  { n: 30, name: 'Kursgebühren und Teilnehmerbeiträge, steuerfrei', like: exempt, sphere: 'zweck' },
  { n: 31, name: 'Start- und Meldegelder, steuerfrei', like: exempt, sphere: 'zweck', role: 'sport' },
  { n: 32, name: 'Eintritt Sportveranstaltungen 7 %', like: r7, sphere: 'zweck', role: 'sport' },
  { n: 33, name: 'Eintritt Kulturveranstaltungen 7 %', like: r7, sphere: 'zweck' },
  { n: 34, name: 'Nutzung der Anlagen durch Mitglieder 7 %', like: r7, sphere: 'zweck' },
  { n: 35, name: 'Tombola und Lotterie, genehmigt, 7 %', like: r7, sphere: 'zweck' },
  { n: 36, name: 'Übrige Erlöse Zweckbetrieb 7 %', like: r7, sphere: 'zweck' },
  { n: 40, name: 'Vereinsgaststätte und Feste: Speisen 7 %', like: r7, sphere: 'geschaeft', role: 'food' },
  { n: 41, name: 'Vereinsgaststätte und Feste: Speisen 19 % (bis 2025)', like: r19, sphere: 'geschaeft', role: 'food' },
  { n: 42, name: 'Vereinsgaststätte und Feste: Getränke 19 %', like: r19, sphere: 'geschaeft' },
  { n: 43, name: 'Werbung und Sponsoring 19 %', like: r19, sphere: 'geschaeft', role: 'ads' },
  { n: 44, name: 'Eintritt gesellige Veranstaltungen 19 %', like: r19, sphere: 'geschaeft' },
  { n: 45, name: 'Basare, Flohmarkt und Verkauf 19 %', like: r19, sphere: 'geschaeft' },
  { n: 46, name: 'Überlassung der Anlagen an Nichtmitglieder 19 %', like: r19, sphere: 'geschaeft' },
  { n: 47, name: 'Sportveranstaltungen mit bezahlten Sportlern 19 %', like: r19, sphere: 'geschaeft', role: 'sport' },
  { n: 48, name: 'Übrige Erlöse Geschäftsbetrieb 19 %', like: r19, sphere: 'geschaeft' },
  { n: at.trainer, name: 'Vergütungen Übungsleiter, § 3 Nr. 26 EStG', like: cost, sphere: 'ideell', role: 'trainer' },
  { n: at.office, name: 'Vergütungen Ehrenamt, § 3 Nr. 26a EStG', like: cost, sphere: 'ideell', role: 'office' },
  { n: 62, name: 'Abgaben an Verbände', like: ['4380', '6420'], sphere: 'ideell' },
  { n: 63, name: 'Sportgeräte und Material', like: cost, sphere: 'ideell' },
  { n: 64, name: 'Verwaltung des Vereins', like: cost, sphere: 'ideell' },
  { n: 65, name: 'Mitgliederpflege, Ehrungen und Jugend', like: cost, sphere: 'ideell' },
  { n: 66, name: 'Fahrten zu Wettkämpfen', like: cost, sphere: 'ideell' },
  { n: 67, name: 'Versicherungen des Vereins', like: ['4360', '6400'], sphere: 'ideell' },
  { n: 68, name: 'Weitergabe von Mitteln, § 58 Nr. 1 AO', like: cost, sphere: 'ideell' },
  { n: 75, name: 'Kosten der Vermögensverwaltung', like: cost, sphere: 'vermoegen' },
  { n: 76, name: 'Instandhaltung vermieteter Räume', like: cost, sphere: 'vermoegen' },
  { n: 80, name: 'Honorare Kurse und Zweckbetrieb', like: cost, sphere: 'zweck' },
  { n: 81, name: 'Kosten Sportveranstaltungen', like: cost, sphere: 'zweck' },
  { n: 82, name: 'Kosten Kulturveranstaltungen', like: cost, sphere: 'zweck' },
  { n: 84, name: 'Übrige Kosten Zweckbetrieb', like: cost, sphere: 'zweck' },
  { n: 90, name: 'Einkauf Speisen 7 %', like: ['3300', '5300'], sphere: 'geschaeft' },
  { n: 91, name: 'Einkauf Getränke 19 %', like: ['3400', '5400'], sphere: 'geschaeft' },
  { n: 92, name: 'Kosten der Werbung', like: ['4600', '6600'], sphere: 'geschaeft', role: 'ads' },
  { n: 93, name: 'Kosten geselliger Veranstaltungen', like: cost, sphere: 'geschaeft' },
  { n: 95, name: 'Übrige Kosten Geschäftsbetrieb', like: cost, sphere: 'geschaeft' },
  { n: at.project, name: 'Rücklage für Vorhaben, § 62 Abs. 1 Nr. 1 AO', like: reserve },
  { n: at.working, name: 'Betriebsmittelrücklage, § 62 Abs. 1 Nr. 1 AO', like: reserve },
  { n: at.replacement, name: 'Wiederbeschaffungsrücklage, § 62 Abs. 1 Nr. 2 AO', like: reserve },
  { n: at.freeReserve, name: 'Freie Rücklage, § 62 Abs. 1 Nr. 3 AO', like: reserve },
  { n: at.shares, name: 'Rücklage zum Erwerb von Gesellschaftsrechten', like: reserve },
  { n: at.capital, name: 'Vermögen, § 62 Abs. 3 und 4 AO', like: reserve },
  { n: at.toReserve, name: 'Einstellung in Rücklagen nach § 62 AO', like: ['2499', '7780'] },
  { n: at.fromReserve, name: 'Entnahme aus Rücklagen nach § 62 AO', like: ['2799', '7750'] },
]
const first: Record<ChartName, number> = { skr03: 5000, skr04: 8000 }
export const nonprofitNr = (chart: ChartName, n: number): string => String(first[chart] + n)
export const nonprofitAccounts = (chart: ChartName): PackAccount[] => own.map((a) => ({ nr: nonprofitNr(chart, a.n), name: a.name, like: a.like[chart === 'skr03' ? 0 : 1], ...(a.props ? { props: a.props } : {}) }))
const byNr = { skr03: new Map(own.map((a) => [nonprofitNr('skr03', a.n), a])), skr04: new Map(own.map((a) => [nonprofitNr('skr04', a.n), a])) }
/** What an account of the pack stands for, whatever the length of the numbers. */
export const ownAccount = (chart: ChartName, nr: string): Own | undefined => (/^\d{4}0*$/.test(nr) ? byNr[chart].get(nr.slice(0, 4)) : undefined)

/** Standard accounts that only fit one sphere. */
const usual: Record<ChartName, [RegExp, Sphere][]> = {
  skr03: [[/^(26[05]\d|8105)/, 'vermoegen']],
  skr04: [[/^(7[01]\d\d|4105)/, 'vermoegen']],
}
export const usualSphere = (chart: ChartName, nr: string): Sphere | null => ownAccount(chart, nr)?.sphere ?? usual[chart].find(([test]) => test.test(nr))?.[1] ?? null
/** Ranges for the BWA and for reports: "5000-5012". */
export const rangeOf = (chart: ChartName, from: number, to: number): string => `${nonprofitNr(chart, from)}-${nonprofitNr(chart, to)}`
