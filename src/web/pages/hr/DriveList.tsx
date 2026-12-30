import { useState } from 'react'
import { Pencil, Undo2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type DriveKind, driveKinds } from '~/core/hr/logbook.ts'
import { ApiError, type Out } from '../../api.ts'
import { Badge, Button, Callout, cx, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Segmented, TextInput } from '../../kit/index.ts'
import { dayText, moment } from './parts.tsx'

export type Book = Out<'hr', 'logbook'>
export type Drive = Book['rows'][number]
export interface DriveValues {
  day: string
  startKm: number
  endKm: number
  kind: DriveKind
  origin: string | null
  destination: string | null
  purpose: string | null
  partner: string | null
  detour: string | null
  corrects: number | null
  reason: string | null
  cancelled: boolean
}
const km = (n: number) => n.toLocaleString('de-DE')

/** The drives with every earlier version of a corrected line. */
export function DriveList({ book, onEdit }: { book: Book; onEdit?: (drive: Drive, cancel: boolean) => void }) {
  if (book.rows.length === 0) return <Empty title="Keine Fahrten in diesem Zeitraum">Das Finanzamt erkennt ein Fahrtenbuch nur an, wenn jede Fahrt zeitnah und lückenlos drinsteht.</Empty>
  return (
    <ul>
      {[...book.rows].reverse().map((d) => (
        <li key={d.id} className={cx('px-4 py-2.5 border-t border-line first:border-0', d.cancelled > 0 && 'text-faint')}>
          <div className="flex items-start gap-3">
            <span className="w-24 shrink-0 max-sm:w-16"><span className="block">{formatDate(d.day).slice(0, 6)}</span><span className="block text-sm text-muted tabular-nums">{km(d.endKm - d.startKm)} km</span></span>
            <span className="min-w-0 flex-1">
              <span className="block">{d.kind === 'business' ? [d.origin, d.destination].filter(Boolean).join(' – ') : driveKinds[d.kind]}{d.cancelled ? ' (gestrichen)' : ''}</span>
              <span className="block text-sm text-muted">{[d.purpose, d.partner, d.detour && `Umweg: ${d.detour}`].filter(Boolean).join(', ')}</span>
              <span className="block text-sm text-faint tabular-nums">{km(d.startKm)} bis {km(d.endKm)}, eingetragen {moment(d.createdAt)} von {d.createdName}</span>
              {d.before.map((b) => <span key={b.id} className="block text-sm text-faint line-through">{formatDate(b.day)}, {km(b.startKm)} bis {km(b.endKm)}, {[b.destination, b.purpose, b.partner].filter(Boolean).join(', ') || driveKinds[b.kind]}</span>)}
              {d.reason && <span className="block text-sm text-muted">Berichtigt: {d.reason}</span>}
            </span>
            {d.late && <Badge tone="warn">spät eingetragen</Badge>}
            {onEdit && !d.cancelled && <span className="flex"><Button look="quiet" size="sm" icon={Pencil} aria-label="Berichtigen" onClick={() => onEdit(d, false)} /><Button look="quiet" size="sm" icon={Undo2} aria-label="Streichen" onClick={() => onEdit(d, true)} /></span>}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** What the tax office would object to. */
export function BookNotes({ book }: { book: Book }) {
  if (!book.intact) return <Callout tone="bad" title="Die Prüfkette ist unterbrochen">Jemand hat Zeilen außerhalb des Programms verändert. Das Fahrtenbuch ist so nicht mehr verlässlich.</Callout>
  if (!book.gaps.length && !book.late) return null
  return (
    <Callout tone="warn" title="Das könnte das Finanzamt beanstanden">
      {book.gaps.map((g) => <div key={g.date + g.from}>{dayText(g.date)}: {g.to > g.from ? `${km(g.to - g.from)} km fehlen (${km(g.from)} bis ${km(g.to)})` : `Kilometerstand überschneidet sich (${km(g.to)} bis ${km(g.from)})`}</div>)}
      {book.late > 0 && <div>{book.late === 1 ? 'Eine Fahrt wurde' : `${book.late} Fahrten wurden`} später als sieben Tage nach der Fahrt eingetragen.</div>}
    </Callout>
  )
}

export function DriveDialog({ drive, cancel = false, nextKm, onSave, onClose }: { drive?: Drive; cancel?: boolean; nextKm: number; onSave: (v: DriveValues) => Promise<unknown>; onClose: () => void }) {
  const [v, setV] = useState({ kind: drive?.kind ?? ('business' as DriveKind), origin: drive?.origin ?? '', destination: drive?.destination ?? '', purpose: drive?.purpose ?? '', partner: drive?.partner ?? '', detour: drive?.detour ?? '', reason: '' })
  const [day, setDay] = useState<string | null>(drive?.day ?? today())
  const [startKm, setStartKm] = useState<number | null>(drive?.startKm ?? nextKm)
  const [endKm, setEndKm] = useState<number | null>(drive?.endKm ?? null)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const ready = day && startKm !== null && endKm !== null && (!drive || v.reason.trim().length >= 3)
  const save = async () => {
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const text = (s: string) => s.trim() || null
      await onSave({ day, startKm, endKm, kind: v.kind, origin: text(v.origin), destination: text(v.destination), purpose: text(v.purpose), partner: text(v.partner), detour: text(v.detour), corrects: drive?.id ?? null, reason: text(v.reason), cancelled: cancel })
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e : { message: 'Das hat nicht geklappt.' })
    }
    setBusy(false)
  }
  return (
    <Dialog open size={cancel ? 'sm' : 'md'} title={cancel ? 'Fahrt streichen' : drive ? 'Fahrt berichtigen' : 'Fahrt eintragen'} hint={drive ? 'Die alte Zeile bleibt sichtbar. So verlangt es das Finanzamt.' : 'Einmal gespeichert lässt sich eine Fahrt nur noch berichtigen, nicht überschreiben.'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look={cancel ? 'danger' : 'primary'} type="submit" form="drive" busy={busy} disabled={!ready}>{cancel ? 'Streichen' : 'Speichern'}</Button></>}>
      <Form id="drive" onSubmit={save} className="grid grid-cols-1 gap-3.5">
        {!cancel && (
          <>
            <Segmented value={v.kind} onChange={(kind) => set({ kind })} items={Object.entries(driveKinds).map(([value, label]) => ({ value: value as DriveKind, label }))} />
            <Fields columns={3}>
              <Field label="Tag" error={at('day')}><DateInput value={day} onChange={setDay} /></Field>
              <Field label="Kilometer am Anfang" error={at('startKm')}><NumberInput digits={0} value={startKm} onChange={setStartKm} /></Field>
              <Field label="Kilometer am Ende" error={at('endKm')} hint={startKm !== null && endKm !== null && endKm > startKm ? `${km(endKm - startKm)} km` : undefined}><NumberInput autoFocus={!drive} digits={0} value={endKm} onChange={setEndKm} /></Field>
            </Fields>
            {v.kind === 'business' && (
              <Fields>
                <Field label="Start"><TextInput value={v.origin} onChange={(origin) => set({ origin })} placeholder="Büro" /></Field><Field label="Ziel" error={at('destination')}><TextInput value={v.destination} onChange={(destination) => set({ destination })} placeholder="Heilbronn, Allee 4" /></Field>
                <Field label="Zweck" error={at('purpose')}><TextInput value={v.purpose} onChange={(purpose) => set({ purpose })} placeholder="Aufmaß" /></Field><Field label="Besuchter Geschäftspartner" error={at('partner')}><TextInput value={v.partner} onChange={(partner) => set({ partner })} placeholder="Architekturbüro Lenz" /></Field>
                <Field label="Umweg (freiwillig)" hint="Weicht die Strecke ab, bitte den Grund."><TextInput value={v.detour} onChange={(detour) => set({ detour })} /></Field>
              </Fields>
            )}
          </>
        )}
        {drive && <Field label={cancel ? 'Warum wird die Fahrt gestrichen?' : 'Was wird berichtigt?'} error={at('reason')}><TextInput autoFocus value={v.reason} onChange={(reason) => set({ reason })} placeholder="Zahlendreher beim Kilometerstand" /></Field>}
        {error && !['day', 'startKm', 'endKm', 'destination', 'purpose', 'partner', 'reason'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
