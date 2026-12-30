import { useState } from 'react'
import { FileLock2, Lock, LockKeyhole, Route, ShieldAlert, Stamp, type LucideIcon } from 'lucide-react'
import { useSearchParams } from 'wouter'
import type { DocumentKind } from '~/server/modules/files/service.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, cx, Form, TextArea } from '../../kit/index.ts'

export type Item = Out<'documents', 'list'>['rows'][number]
export type Detail = Out<'documents', 'get'>
export type Status = Item['status']

export const kinds: Record<DocumentKind, string> = {
  invoice_in: 'Rechnungseingang', invoice_out: 'Rechnungsausgang', receipt: 'Quittung', cash: 'Kasse', bank: 'Kontoauszug', contract: 'Vertrag', payroll: 'Lohn', tax: 'Steuer', assessment: 'Bescheid', report: 'Auswertung', letter: 'Schriftverkehr', other: 'Sonstiges',
}
export const vouchers = ['invoice_in', 'invoice_out', 'receipt', 'cash']

const when = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })
export const atTime = (iso: string) => when.format(new Date(iso))
export const titleOf = (d: Pick<Item, 'partnerName' | 'title' | 'name'>) => d.partnerName ?? d.title ?? d.name

const tones = { new: 'accent', checked: 'accent', approval: 'warn', approved: 'good', rejected: 'bad', booked: 'good', filed: 'plain' } as const
const firmWords: Record<Status, string> = { new: 'neu', checked: 'geprüft', approval: 'in Freigabe', approved: 'freigegeben', rejected: 'abgelehnt', booked: 'gebucht', filed: 'abgelegt' }
const clientWords: Record<Status, string> = { new: 'eingegangen', checked: 'in Bearbeitung', approval: 'wartet auf Freigabe', approved: 'freigegeben', rejected: 'abgelehnt', booked: 'gebucht', filed: 'abgelegt' }
export function StatusBadge({ status }: { status: Status }) {
  const outside = useMe().kind === 'client'
  return <Badge tone={tones[status]}>{(outside ? clientWords : firmWords)[status]}</Badge>
}

/** Waits for the client to look at the data. */
export const isOpen = (d: Pick<Item, 'status' | 'readState' | 'clientDone' | 'touched'>) => d.status === 'new' && d.readState !== 'waiting' && !d.clientDone && !d.touched

export type Light = Out<'documents', 'suggestions'>[number]['light']
const lights = { green: ['good', 'bereit'], yellow: ['warn', 'prüfen'], red: ['bad', 'klären'] } as const
export const LightBadge = ({ light }: { light: Light }) => <Badge tone={lights[light][0]}>{lights[light][1]}</Badge>

/** Questions and answers about one document; notes stay inside the firm. */
export function Thread({ doc }: { doc: Pick<Detail, 'id' | 'messages'> }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [text, setText] = useState('')
  const write = api.documents.write.useMutation({ onSuccess: () => setText('') })
  const close = api.documents.closeQuestion.useMutation({ success: 'Frage erledigt' })
  const waiting = doc.messages.findLast((m) => m.kind === 'question' && m.open)
  const mine = waiting && (waiting.side === 'client') === staff
  const submit = (note: boolean) => text.trim() && write.mutate({ clientId: client.id, id: doc.id, text, note })
  return (
    <section className="flex flex-col gap-2.5">
      {doc.messages.map((m) => (
        <div key={m.id} className={cx('rounded-lg px-3 py-2 max-w-[92%]', m.kind === 'note' ? 'bg-warn-soft self-stretch max-w-none' : (m.side === 'firm') === staff ? 'bg-accent-soft self-end' : 'bg-sunken self-start')}>
          <div className="text-xs text-muted flex items-center gap-1.5">{m.kind === 'note' && <Lock size={11} />}{m.kind === 'note' ? 'Notiz, nur Kanzlei' : m.name}, {atTime(m.at)}</div>
          <div className="whitespace-pre-wrap break-words">{m.text}</div>
        </div>
      ))}
      <Form onSubmit={() => submit(false)} className="flex flex-col gap-2">
        <TextArea rows={2} value={text} onChange={setText} aria-label={mine ? 'Antwort' : 'Frage'} placeholder={mine ? 'Antwort schreiben' : staff ? 'Frage an den Mandanten' : 'Frage an Ihre Kanzlei'} />
        <div className="flex flex-wrap gap-2 justify-end">
          {staff && waiting && !mine && <Button size="sm" look="quiet" onClick={() => close.mutate({ clientId: client.id, id: doc.id })}>Frage erledigt</Button>}
          {staff && <Button size="sm" look="quiet" disabled={!text.trim() || write.isPending} onClick={() => submit(true)}>Als Notiz</Button>}
          <Button size="sm" type="submit" disabled={!text.trim()} busy={write.isPending}>{mine ? 'Antworten' : 'Fragen'}</Button>
        </div>
      </Form>
    </section>
  )
}

/** Steps of the approval with who decided what and when. */
export function Steps({ steps }: { steps: Detail['steps'] }) {
  const words = { waiting: 'folgt', open: 'offen', approved: 'freigegeben', rejected: 'abgelehnt', withdrawn: 'zurückgenommen' }
  const colours = { waiting: 'plain', open: 'warn', approved: 'good', rejected: 'bad', withdrawn: 'plain' } as const
  const latest = steps[0]?.round
  const absent = (s: Detail['steps'][number]) => s.people.filter((p) => !s.votes.some((v) => (v.forUserId ?? v.userId) === p.id))
  return (
    <ol className="flex flex-col gap-2.5">
      {steps.map((s) => (
        <li key={s.id} className={cx(s.round !== latest && 'opacity-60')}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{s.name}{s.round !== latest && <span className="font-normal text-muted">, {s.round}. Runde</span>}</span>
            <Badge tone={colours[s.status]}>{words[s.status]}</Badge>
          </div>
          {s.votes.map((v) => <p key={v.userId} className="text-sm text-muted">{v.name}{v.forName && ` für ${v.forName}`} hat am {atTime(v.at)} {v.vote === 'yes' ? 'freigegeben' : 'abgelehnt'}{v.comment && <span className="text-text">: {v.comment}</span>}</p>)}
          {s.status === 'open' && <p className="text-sm text-muted">Wartet auf {absent(s).map((p) => p.name).join(' oder ')}{s.needed === 2 && ', vier Augen'}</p>}
        </li>
      ))}
    </ol>
  )
}

/** In euro; what is printed in another currency comes first. */
export const amountOf = (d: Pick<Item, 'amount' | 'currency' | 'fxAmount'>) => {
  const printed = d.fxAmount !== null ? `${formatCents(d.fxAmount)} ${d.currency}` : ''
  return printed ? (d.amount === null ? printed : `${printed} (${formatEuro(d.amount)})`) : d.amount === null ? '' : formatEuro(d.amount)
}

/** For columns: euro, and the printed amount only while there is no rate. The rest on demand. */
export const EuroAmount = ({ doc: d }: { doc: Pick<Item, 'amount' | 'currency' | 'fxAmount'> }) => <span title={d.fxAmount !== null && d.amount !== null ? amountOf(d) : undefined}>{d.amount === null ? amountOf(d) : formatCents(d.amount)}</span>

/** What is special about a document, as small signs beside its name. */
export function Signs({ doc }: { doc: Pick<Item, 'limited' | 'lockedBy' | 'finalAt' | 'hold' | 'run'> }) {
  const signs: [unknown, LucideIcon, string][] = [
    [doc.limited, FileLock2, 'Nur für bestimmte Personen'], [doc.lockedBy, LockKeyhole, 'Ausgecheckt'], [doc.finalAt, Stamp, 'Festgeschrieben'], [doc.hold, ShieldAlert, `Löschsperre: ${doc.hold}`], [doc.run, Route, `Im Umlauf: ${doc.run}`],
  ]
  return signs.filter(([on]) => on).map(([, Icon, label]) => <span key={label} title={label} className="shrink-0 text-muted"><Icon size={15} strokeWidth={1.8} aria-label={label} /></span>)
}

/** A value that lives in the address, so that a link leads to it. */
export function useParam(name: string): [string | null, (value: string | null) => void] {
  const [params, setParams] = useSearchParams()
  return [params.get(name), (value) => setParams((old) => (value === null ? old.delete(name) : old.set(name, value), old), { replace: true })]
}
export const sizeOf = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('de-DE')} KB` : bytes < 1e9 ? `${(bytes / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${(bytes / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`)
/** Most orders carry their year in the title. */
export const orderName = (o: { title: string; year: number }): string => (o.title.includes(String(o.year)) ? o.title : `${o.title} ${o.year}`)
