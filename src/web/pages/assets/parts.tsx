import type { ReactNode } from 'react'
import { useLocation } from 'wouter'
import { ownBooks, type OwnBook } from '~/core/assets/ownValuation.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Page, Segmented, Tabs } from '../../kit/index.ts'

export type Line = Out<'assets', 'list'>[number]
export type Detail = Out<'assets', 'asset'>
export type EntryView = Detail['sources'][number]
export type Book = 'hgb' | 'tax' | 'calc' | 'ifrs' | OwnBook

export const useMainBook = (): 'hgb' | 'tax' => (useClient().profitMethod === 'bilanz' ? 'hgb' : 'tax')
export const useAssetSettings = () => api.assets.settings.use({ clientId: useClient().id }).data
/** Names of the valuations, with the ones the firm gave to its own. */
export function useBookNames(): Record<Book, string> {
  const own = useAssetSettings()?.own
  return { hgb: 'Handelsrecht', tax: 'Steuerrecht', calc: 'Kalkulatorisch', ifrs: 'IFRS', own1: own?.own1?.name ?? 'Eigene Bewertung 1', own2: own?.own2?.name ?? 'Eigene Bewertung 2' }
}
/** Clients with a balance sheet see both laws, and IFRS when it is switched on; the others only the tax side. Then come the valuations of the firm. */
export function useBooks(): Book[] {
  const main = useMainBook()
  const settings = useAssetSettings()
  return [...(main === 'hgb' ? ['hgb' as const] : []), 'tax', ...(main === 'hgb' && settings?.ifrs ? ['ifrs' as const] : []), 'calc', ...ownBooks.filter((b) => settings?.own[b])]
}
/** Choice between the valuations; more than three scroll on a phone. */
export function BookSwitch({ value, onChange, books }: { value: Book; onChange: (book: Book) => void; books: Book[] }) {
  const names = useBookNames()
  return <div className="max-w-full overflow-x-auto"><Segmented<Book> label="Rechnungslegung" value={value} onChange={onChange} items={books.map((b) => ({ value: b, label: names[b] }))} /></div>
}

export const methodNames = {
  linear: 'Linear', declining: 'Degressiv', units: 'Nach Leistung', immediate: 'GWG, sofort', digital: 'Digital, ein Jahr', pool: 'Sammelposten', electricCar: 'E-Fahrzeug 75 %', building: 'Gebäude linear', buildingDeclining: 'Gebäude degressiv 5 %', monument: 'Denkmal oder Sanierungsgebiet', none: 'Keine Abschreibung',
} as const
export type MethodKind = keyof typeof methodNames
export const typeNames = { movable: 'Bewegliches Wirtschaftsgut', intangible: 'Immateriell', goodwill: 'Geschäfts- oder Firmenwert', building: 'Gebäude', land: 'Grund und Boden', financial: 'Finanzanlage' } as const
export const stateBadge = (state: Line['state']): ReactNode => (state === 'construction' ? <Badge tone="warn">im Bau</Badge> : state === 'disposed' ? <Badge>abgegangen</Badge> : null)
export const lifeText = (months: number | null): string => (months === null ? '' : months % 12 === 0 ? `${months / 12} J.` : `${months} Mon.`)
/** Life from a table line, which may be a range. */
export const lifeYears = ({ years, yearsTo }: { years: number; yearsTo: number | null }): string => `${years.toLocaleString('de-DE')}${yearsTo && yearsTo > years ? ` bis ${yearsTo.toLocaleString('de-DE')}` : ''} Jahre`

const views = [
  { value: '/anlagen', label: 'Verzeichnis' },
  { value: '/anlagen/erfassen', label: 'Erfassen und abstimmen' },
  { value: '/anlagen/abschreibung', label: 'Abschreibung' },
  { value: '/anlagen/auswertungen', label: 'Anlagenspiegel und Listen' },
  { value: '/anlagen/7g', label: '§ 7g, § 6b und Zuschüsse' },
  { value: '/anlagen/kaufpreis', label: 'Kaufpreisaufteilung' },
  { value: '/anlagen/inventur', label: 'Inventur' },
]
/** Frame of all pages about fixed assets. */
export function AssetsFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const client = useClient()
  const [location, go] = useLocation()
  const waiting = api.assets.open.use({ clientId: client.id }).data?.postings.length
  return (
    <Page title="Anlagen" actions={actions}>
      <Tabs value={location} onChange={(v) => go(v)} items={views.map((v) => (v.value === '/anlagen/erfassen' ? { ...v, count: waiting || undefined } : v))} />
      {children}
    </Page>
  )
}

/** Entries as journal lines: what will be booked, or what was. */
export function Entries({ entries, dense }: { entries: EntryView[]; dense?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <tbody>
          {entries.map((e, n) => (
            <EntryRows key={e.id} entry={e} gap={n > 0} dense={dense} />
          ))}
        </tbody>
      </table>
    </div>
  )
}
const EntryRows = ({ entry, gap, dense }: { entry: EntryView; gap: boolean; dense?: boolean }) => (
  <>
    <tr className={gap ? 'border-t border-line' : ''}>
      <td colSpan={3} className={dense ? 'pt-1.5 text-muted' : 'pt-2.5 text-muted'}>
        {formatDate(entry.date)} · {entry.text}
        {entry.book !== 'all' && <span className="ml-2"><Badge tone="accent">{entry.book === 'calc' ? 'nur Kostenrechnung' : entry.book === 'tax' ? 'nur Steuerbilanz' : 'nur Handelsbilanz'}</Badge></span>}
      </td>
    </tr>
    {entry.lines.map((l, i) => (
      <tr key={i} className={i === entry.lines.length - 1 ? '[&>td]:pb-1.5' : ''}>
        <td className="pr-3 w-full max-w-0 truncate" title={`${l.account} ${l.name}`}><span className="font-medium">{l.account}</span> {l.name}{l.cost1 && <span className="text-faint"> · Kost. {l.cost1}</span>}</td>
        <td className="pl-3 text-right whitespace-nowrap min-w-20">{l.debit ? formatCents(l.debit) : ''}</td>
        <td className="pl-3 text-right whitespace-nowrap min-w-20">{l.credit ? formatCents(l.credit) : ''}</td>
      </tr>
    ))}
  </>
)

/** The box below a form that shows the entries before anything is booked. */
export function Outcome({ data, error, empty, children }: { data?: { entries: EntryView[] }; error?: ApiError | null; empty: string; children?: ReactNode }) {
  return (
    <div className="mt-4 pt-3 border-t border-line">
      <div className="text-sm font-medium text-muted mb-1">Buchungen</div>
      {error ? <p className="text-bad text-sm">{error.message}</p> : !data ? <p className="text-faint text-sm">{empty}</p> : <>{children}{data.entries.length ? <Entries entries={data.entries} /> : <p className="text-sm text-muted">Es wird nichts gebucht.</p>}</>}
    </div>
  )
}
export const reportUrl = (clientId: number, name: string, yearId: number, book: Book, excel = false) => `/api/assets/${clientId}/reports/${name}?year=${yearId}&book=${book}${excel ? '&format=xlsx' : ''}`
