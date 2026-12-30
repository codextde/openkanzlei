import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { computePeriod, periodRule } from '~/core/legal/periods.ts'
import { api, type ApiError, upload } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Checkbox, DateInput, Dialog, DropZone, Field, Fields, Form, Select, toast } from '../../kit/index.ts'
import { StaffSelect } from '../practice/parts.tsx'
import type { MatterData } from './Matter.tsx'
import { time } from './Matters.tsx'
import type { Received } from './Messages.tsx'

interface Found {
  key: string
  /** Another message has the same id: the number of its matter, or empty when it is in this upload. */
  twin: string | null
  sender: string | null
  theirRef: string | null
  ourRef: string | null
  title: string
  at: string | null
  urgent: boolean
  receipt: boolean
  files: string[]
  matterId: number | null
  known: boolean
}
/** Files messages exported from the beA. Opened from a matter, that one is the proposal where the message names none. */
export function ReceiveMessages({ matterId, onClose }: { matterId?: number; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [found, setFound] = useState<Found[] | null>(null)
  const { data: matters } = api.legal.matters.use({ state: 'open' })
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    await work().catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  const read = (list: File[]) => run(async () => {
    const { messages } = await upload<{ messages: Found[] }>('/legal/messages', list)
    setFiles(list)
    setFound(messages.map((m) => ({ ...m, matterId: m.matterId ?? matterId ?? null })))
  })
  const plan = Object.fromEntries((found ?? []).flatMap((m) => (m.matterId && !m.known ? [[m.key, m.matterId]] : [])))
  const count = Object.keys(plan).length
  const file = () => run(async () => {
    const { filed, known } = await upload<{ filed: { matterNumber: string }[]; known: number }>('/legal/messages', files, { matters: JSON.stringify(plan) })
    toast(filed.length === 1 ? `Nachricht liegt in der Akte ${filed[0]!.matterNumber}` : filed.length ? `${filed.length} Nachrichten abgelegt` : known ? 'Diese Nachrichten lagen schon in der Akte' : 'Nichts abgelegt')
    onClose()
  })
  const place = (key: string, id: number | null) => setFound(found!.map((m) => (m.key === key ? { ...m, matterId: id, known: false } : m)))
  return (
    <Dialog open size="lg" onClose={onClose} title="Eingang aus dem beA ablegen" footer={<><Button onClick={onClose}>Abbrechen</Button>{found && <Button look="primary" busy={busy} disabled={!count} onClick={() => void file()}>{count > 1 ? `${count} Nachrichten ablegen` : 'In die Akte legen'}</Button>}</>}>
      {!found ? (
        <>
          <p className="text-muted mb-4">Im beA die Nachricht öffnen oder mehrere markieren und auf „Exportieren“ klicken. Die ZIP-Datei legen Sie hier ab, ohne sie zu entpacken. OpenKanzlei liest Absender, Aktenzeichen, Dokumente und Termine aus dem Strukturdatensatz.</p>
          <DropZone accept=".zip,application/zip" busy={busy} onFiles={(f) => void read(f)}>Exportierte ZIP-Datei hierher ziehen oder wählen</DropZone>
        </>
      ) : (
        <ul className="grid gap-4">
          {found.map((m) => (
            <li key={m.key} className="grid gap-2 border-t border-line pt-4 first:border-0 first:pt-0">
              <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span className="font-medium">{m.title}</span>{m.urgent && <Badge tone="warn">eilt</Badge>}{m.receipt && <Badge tone="warn">Empfangsbekenntnis verlangt</Badge>}{m.known && <Badge>liegt schon in der Akte</Badge>}</p>
              <p className="text-sm text-muted">{[m.sender ?? 'Ohne Strukturdatensatz', m.theirRef, m.ourRef && `an Ihr Zeichen ${m.ourRef}`, m.at && `vom ${formatDate(m.at)}`].filter(Boolean).join(', ')}{m.files.length > 0 && <span className="block">{m.files.slice(0, 6).join(' · ')}{m.files.length > 6 && ` und ${m.files.length - 6} weitere`}</span>}</p>
              {m.twin !== null && <Callout tone="warn">{m.twin ? `In der Akte ${m.twin} liegt` : 'In dieser Datei steckt'} eine zweite Nachricht mit derselben Kennung und anderem Inhalt. Das kann ein zweiter Export sein. Vergleichen Sie Absender und Dokumente, bevor Sie sie ablegen.</Callout>}
              <Field label="Akte"><Select value={m.matterId ?? undefined} empty="Nicht ablegen" options={(matters ?? []).map((x) => ({ value: x.id, label: `${x.number} ${x.title}, ${x.clientName}` }))} onChange={(id) => place(m.key, Number(id) || null)} /></Field>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}

/** The day of service, with the periods and hearings that hang on it. */
export function Serve({ matter, message, onClose }: { matter: MatterData; message: Received; onClose: () => void }) {
  const me = useMe()
  const [day, setDay] = useState<string | null>(today())
  const [rules, setRules] = useState<string[]>(message.periods.slice(0, 1))
  const [hearings, setHearings] = useState(message.hearings.map((_, n) => n))
  const [userId, setUserId] = useState<number | null>(matter.userId ?? me.id)
  const [error, setError] = useState<ApiError | null>(null)
  const serve = api.legal.serve.useMutation({ success: (r) => (r.periods ? `Zustellung und ${r.periods === 1 ? 'eine Frist' : `${r.periods} Fristen`} eingetragen` : 'Zustellung eingetragen'), onSuccess: onClose, onError: (e) => (setError(e), e.field === 'day') })
  const toggle = <T,>(list: T[], item: T, on: boolean) => (on ? [...list, item] : list.filter((x) => x !== item))
  return (
    <Dialog open onClose={onClose} title="Zustellung eintragen" hint={`${message.sender}: ${message.title}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="serve" busy={serve.isPending} disabled={!day}>Eintragen</Button></>}>
      <Form id="serve" onSubmit={() => day && serve.mutate({ id: message.id, day, rules, hearings, userId })} className="grid gap-5">
        <Fields>
          <Field label="Zugestellt am" hint={message.receipt ? 'Tag, den Sie im Empfangsbekenntnis angeben' : 'Tag, an dem Sie das Schriftstück angenommen haben'} error={error?.field === 'day' ? error.message : undefined}><DateInput value={day} onChange={setDay} /></Field>
          <Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field>
        </Fields>
        <section>
          <h3 className="font-semibold mb-1">Fristen</h3>
          {message.periods.length === 0 && <p className="text-muted">Zu diesen Dokumenten kennt OpenKanzlei keine Frist aus dem Gesetz.</p>}
          {message.periods.map((key) => periodRule(key)!).map((rule) => {
            const linked = rule.with ? periodRule(rule.with) : undefined
            return (
              <div key={rule.key} className="py-1">
                <Checkbox checked={rules.includes(rule.key)} onChange={(on) => setRules(toggle(rules, rule.key, on))} label={rule.label} />
                {day && <p className="text-sm text-muted ml-7">{rule.law}: bis {formatDate(computePeriod(rule, day, matter.state).due)}{linked && `, ${linked.label.toLowerCase().includes('begründen') ? 'Begründung' : linked.label} bis ${formatDate(computePeriod(linked, day, matter.state).due)}`}</p>}
              </div>
            )
          })}
          <p className="text-sm text-muted mt-2">Das ist ein Vorschlag nach der Art der Dokumente. Rechtsmittelbelehrung und Fristen, die das Gericht im Text setzt, gehen vor; tragen Sie diese unter „Fristen und Termine“ ein.</p>
        </section>
        {message.hearings.length > 0 && <section><h3 className="font-semibold mb-1">Termine</h3>{message.hearings.map((h, n) => <Checkbox key={h.at} checked={hearings.includes(n)} onChange={(on) => setHearings(toggle(hearings, n, on))} label={`${h.label}, ${time(h.at)}${h.place ? `, ${h.place}` : ''}`} />)}</section>}
      </Form>
    </Dialog>
  )
}
