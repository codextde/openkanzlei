import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, DateInput, Dialog, Facts, Field, Fields, Form, Select, Sheet, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { ClientInput, Heading, when } from './parts.tsx'

type Case = Out<'practice', 'suspicions'>[number]
const silence = 'Der Mandant und Dritte dürfen davon nichts erfahren (§ 47 GwG).'

export function SuspicionDialog({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ clientId: null as number | null, facts: '', anonymous: false })
  const [error, setError] = useState('')
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(''))
  const send = api.practice.reportSuspicion.useMutation({ success: 'Ihr Hinweis ist angekommen.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title="Verdacht melden" hint={`Geht nur an die zuständige Person in der Kanzlei. ${silence}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="suspicion" look="primary" busy={send.isPending}>Melden</Button></>}>
      <Form id="suspicion" className="grid gap-3.5" onSubmit={() => send.mutate(form)}>
        <Field label="Mandant"><ClientInput value={form.clientId} onChange={(clientId) => set({ clientId })} none="Keiner oder noch keiner" /></Field>
        <Field label="Was ist Ihnen aufgefallen?" error={error}><TextArea autoFocus rows={6} value={form.facts} onChange={(facts) => set({ facts })} placeholder="Wer, wann, welcher Betrag, was passt nicht zum üblichen Geschäft?" /></Field>
        <Switch checked={form.anonymous} onChange={(anonymous) => set({ anonymous })} label="Ohne meinen Namen" hint="Ihr Name wird dann nirgends gespeichert. Rückfragen sind nicht möglich." />
      </Form>
    </Dialog>
  )
}

export function SuspicionSheet({ row, onClose }: { row: Case; onClose: () => void }) {
  const [form, setForm] = useState({ decision: 'reported' as 'reported' | 'closed', reason: '', reportedAt: today() as string | null, reference: '' })
  const [note, setNote] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const [deciding, setDeciding] = useState(row.status === 'open')
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const decide = api.practice.decideSuspicion.useMutation({ success: (o) => (o.holdUntil ? `Eingetragen. Die Transaktion ruht bis zum Ablauf des ${formatDate(o.holdUntil)}.` : 'Eingetragen.'), onSuccess: () => setDeciding(false), onError: (e) => (setError(e), true) })
  const add = api.practice.noteSuspicion.useMutation({ onSuccess: () => setNote('') })
  return (
    <Sheet open size="lg" onClose={onClose} title={`Verdachtsfall ${row.number}`} hint={silence} footer={!deciding && <Button onClick={() => setDeciding(true)}>Neu entscheiden</Button>}>
      <div className="grid gap-4">
        {row.holdUntil && row.holdUntil >= today() && <Callout tone="warn" title={`Transaktion ruht bis zum Ablauf des ${formatDate(row.holdUntil)}`}>Früher nur mit Zustimmung der FIU oder der Staatsanwaltschaft (§ 46 Abs. 1 GwG).</Callout>}
        <Facts items={[['Mandant', row.clientName ?? 'keiner'], ['Hinweis von', row.by ?? 'ohne Namen'], ['Eingegangen', when(row.createdAt)], ['Gemeldet', row.reportedAt && formatDate(row.reportedAt)], ['Aktenzeichen goAML', row.reference], ['Aufbewahren bis', formatDate(row.keepUntil)]]} />
        <p className="whitespace-pre-wrap">{row.facts}</p>
      </div>
      {deciding && (
        <>
          <Heading>Entscheidung</Heading>
          <Form className="grid gap-3.5" onSubmit={() => decide.mutate({ id: row.id, decision: form.decision, reason: form.reason, reportedAt: form.decision === 'reported' ? (form.reportedAt ?? undefined) : undefined, reference: form.reference || undefined })}>
            <Callout>Eine Meldung geht unverzüglich über das Portal goAML der FIU hinaus. Das Portal nimmt nur Eingaben registrierter Kanzleien an, deshalb tragen Sie hier das Ergebnis ein. Was Sie im Rahmen von Rechtsberatung oder Prozessvertretung erfahren haben, ist nur ausnahmsweise zu melden (§ 43 Abs. 2 GwG).</Callout>
            <Fields>
              <Field label="Ergebnis"><Select value={form.decision} onChange={(decision) => set({ decision })} options={{ reported: 'An die FIU gemeldet', closed: 'Kein meldepflichtiger Sachverhalt' }} /></Field>
              {form.decision === 'reported' && <><Field label="Gemeldet am" error={error?.field === 'reportedAt' && error.message}><DateInput value={form.reportedAt} onChange={(reportedAt) => set({ reportedAt })} /></Field><Field label="Aktenzeichen goAML"><TextInput value={form.reference} onChange={(reference) => set({ reference })} /></Field></>}
            </Fields>
            <Field label="Begründung" error={error && error.field !== 'reportedAt' && error.message}><TextArea rows={3} value={form.reason} onChange={(reason) => set({ reason })} /></Field>
            <div><Button type="submit" look="primary" busy={decide.isPending}>Eintragen</Button></div>
          </Form>
        </>
      )}
      <Heading>Verlauf</Heading>
      <ol className="grid gap-2.5">{row.log.map((l, n) => <li key={n}><span className="text-sm text-muted">{when(l.at)}, {l.by}</span><span className="block whitespace-pre-wrap">{l.text}</span></li>)}</ol>
      <Form className="flex gap-2 mt-3" onSubmit={() => note.trim() && add.mutate({ id: row.id, text: note })}><TextInput aria-label="Notiz" value={note} onChange={setNote} placeholder="Notiz" /><Button type="submit" busy={add.isPending}>Hinzufügen</Button></Form>
    </Sheet>
  )
}
