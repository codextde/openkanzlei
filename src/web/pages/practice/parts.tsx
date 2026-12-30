import { type ReactNode, useMemo, useState } from 'react'
import { useSearchParams } from 'wouter'
import { diffDays, formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Combobox, cx, Select } from '../../kit/index.ts'

export const weekdays = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

/** A client by number or name. */
export function ClientInput({ value, onChange, none, disabled, 'aria-label': label }: { value: number | null; onChange: (id: number | null) => void; /** Text while nothing is chosen. */ none?: string; disabled?: boolean; 'aria-label'?: string }) {
  const { data } = api.clients.list.use()
  const options = useMemo(() => (data ?? []).map((c) => ({ value: String(c.number), label: c.name, note: c.city ?? undefined })), [data])
  return <Combobox aria-label={label} disabled={disabled} placeholder={none ?? 'Mandant suchen'} options={options} value={data?.find((c) => c.id === value)?.number.toString() ?? ''} onChange={(nr) => onChange(data?.find((c) => String(c.number) === nr)?.id ?? null)} />
}

export const useStaff = () => api.system.staff.use().data ?? []
export function StaffSelect({ value, onChange, empty = 'Niemand', className, 'aria-label': label }: { value: number | null; onChange: (id: number | null) => void; empty?: string; className?: string; 'aria-label'?: string }) {
  const staff = useStaff()
  return <Select aria-label={label} className={className} value={value ?? undefined} empty={empty} options={staff.map((s) => ({ value: s.id, label: s.name }))} onChange={(id) => onChange(Number(id) || null)} />
}

/** Engagements of a client; the current year first. */
export function EngagementSelect({ clientId, value, onChange }: { clientId: number | null; value: number | null; onChange: (id: number | null) => void }) {
  const { data } = api.practice.engagements.use(clientId ? { clientId } : false)
  return <Select disabled={!clientId} value={value ?? undefined} empty="Kein Auftrag" options={(clientId ? (data ?? []) : []).map((e) => ({ value: e.id, label: e.title }))} onChange={(id) => onChange(Number(id) || null)} />
}

/** Filter "mine, all, or one person" that remembers itself per page. */
export function usePerson(page: string) {
  const me = useMe()
  const key = `practice:${page}:person`
  const [value, setValue] = useState(() => sessionStorage.getItem(key) ?? 'all')
  const set = (next: string) => (sessionStorage.setItem(key, next), setValue(next))
  return { value, set, userId: value === 'all' ? undefined : value === 'me' ? me.id : Number(value) }
}
export function PersonFilter({ value, set }: ReturnType<typeof usePerson>) {
  const me = useMe()
  const staff = useStaff()
  return <Select aria-label="Person" className="w-40!" value={value} onChange={set} options={[{ value: 'all', label: 'Alle Personen' }, { value: 'me', label: 'Nur meine' }, ...staff.filter((s) => s.id !== me.id).map((s) => ({ value: String(s.id), label: s.name }))]} />
}

export function useParam(name: string): [string | null, (value: string | null) => void] {
  const [params, setParams] = useSearchParams()
  return [params.get(name), (value) => setParams((old) => (value === null ? old.delete(name) : old.set(name, value), old), { replace: true })]
}

/** "heute", "morgen", "in 5 Tagen", "3 Tage überfällig". */
export function relative(date: string): string {
  const days = diffDays(today(), date)
  return days === 0 ? 'heute' : days === 1 ? 'morgen' : days === -1 ? '1 Tag überfällig' : days < 0 ? `${-days} Tage überfällig` : days < 14 ? `in ${days} Tagen` : formatDate(date)
}
export const Due = ({ date, done }: { date: string | null; done?: boolean }) =>
  !date ? <span className="text-faint">ohne Termin</span> : <span title={formatDate(date)} className={cx('whitespace-nowrap', !done && date < today() ? 'text-bad font-medium' : !done && date === today() ? 'text-warn font-medium' : '')}>{formatDate(date)}</span>

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

/** What happened to a record, newest last. */
export const History = ({ entries }: { entries: { id: number; at: string; name: string | null; text: ReactNode; note?: string | null }[] }) => (
  <ol className="grid gap-2.5">
    {entries.map((e) => (
      <li key={e.id} className="grid grid-cols-[112px_minmax(0,1fr)] gap-3">
        <span className="text-sm text-muted">{when(e.at)}</span>
        <span className="min-w-0">
          {e.text}
          <span className="text-muted">{e.name ? `, ${e.name}` : ''}</span>
          {e.note && <span className="block text-muted break-words">{e.note}</span>}
        </span>
      </li>
    ))}
  </ol>
)
export const Heading = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
  <div className="flex items-center justify-between gap-3 mt-6 mb-2 min-h-7">
    <h3 className="font-semibold">{children}</h3>
    {actions}
  </div>
)

/** Client name with its number, or the firm. */
export const ClientName = ({ name, number, none = 'Kanzlei' }: { name: string | null; number?: number | null; none?: string }) => (name ? <span className="block truncate"><span className="text-muted mr-2 max-md:hidden">{number}</span>{name}</span> : <span className="text-muted">{none}</span>)

/** Buttons at the foot of a sheet; on phones they go over two lines. */
export const Actions = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap justify-end gap-2">{children}</div>

export const Initials = ({ name }: { name: string | null }) =>
  name ? <span title={name} className="grid place-items-center size-6 rounded-full bg-sunken text-muted text-xs font-semibold shrink-0">{name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</span> : null
