import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useLocation } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { watchKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Select, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'

type Data = Out<'practice', 'watch'>
type Item = Data['items'][number]
type Kind = keyof typeof watchKinds

/** What needs a look before it costs money or a deadline. */
export function Watch() {
  const me = useMe()
  const [, navigate] = useLocation()
  const { data } = api.practice.watch.use()
  const [kind, setKind] = useState<Kind | ''>('')
  const [hiding, setHiding] = useState<Item | null>(null)
  const [settings, setSettings] = useState(false)
  const show = api.practice.unmuteWarning.useMutation({ success: 'Steht wieder in der Liste.' })
  if (!data) return <Spinner />
  const rows = data.items.filter((w) => !kind || w.kind === kind)
  const count = (k: Kind) => data.items.filter((w) => w.kind === k).length
  return (
    <>
      <Toolbar>
        <Select aria-label="Bereich" className="w-56!" value={kind || undefined} empty={`Alle Bereiche (${data.items.length})`} onChange={(k) => setKind(k as Kind | '')} options={(Object.keys(watchKinds) as Kind[]).filter(count).map((k) => ({ value: k, label: `${watchKinds[k]} (${count(k)})` }))} />
        <Spacer />
        {me.chief && <Button onClick={() => setSettings(true)}>Grenzwerte</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(w) => w.key} onRow={(w) => navigate(w.href)} empty={<Empty icon={ShieldCheck} title="Nichts zu tun">Stunden, Rechnungen, Fristen und Ertrag liegen im Rahmen.</Empty>} columns={[
          { key: 'title', label: 'Was', sortable: false, render: (w) => <span className="flex items-start gap-2.5 py-1"><span aria-label={w.level === 'bad' ? 'Dringend' : 'Hinweis'} className={cx('mt-1.5 size-2 rounded-full shrink-0', w.level === 'bad' ? 'bg-bad' : 'bg-warn')} /><span className="min-w-0"><span className="block truncate max-w-[min(56ch,60vw)]">{w.title}</span><span className="block text-sm text-muted whitespace-normal">{w.detail}</span><span className="md:hidden block text-sm text-muted">{w.client}</span></span></span> },
          { key: 'client', label: 'Mandant', wide: true, render: (w) => <span className="block truncate max-w-[28ch]">{w.client}</span> }, { key: 'kind', label: 'Bereich', wide: true, width: 160, render: (w) => <Badge>{watchKinds[w.kind]}</Badge> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 120, wide: true },
          { key: 'mute', label: '', width: 110, wide: true, sortable: false, render: (w) => <span onClick={(e) => e.stopPropagation()}><Button size="sm" look="quiet" onClick={() => setHiding(w)}>Ausblenden</Button></span> },
        ]} />
      </Card>
      {data.muted.length > 0 && (
        <Card title="Ausgeblendet">
          <ul>{data.muted.map((w) => <li key={w.key} className="flex items-center gap-3 py-2 border-b border-line last:border-0"><span className="min-w-0 flex-1"><span className="block truncate">{w.client}: {w.title}</span><span className="block text-sm text-muted">bis {formatDate(w.until)}, {w.reason}</span></span><Button size="sm" onClick={() => show.mutate({ key: w.key })}>Wieder zeigen</Button></li>)}</ul>
        </Card>
      )}
      {hiding && <MuteDialog item={hiding} onClose={() => setHiding(null)} />}
      {settings && <SettingsDialog initial={data.settings} onClose={() => setSettings(false)} />}
    </>
  )
}

function MuteDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const [until, setUntil] = useState<string | null>(addDays(today(), 30))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.practice.muteWarning.useMutation({ success: 'Ausgeblendet.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Warnung ausblenden" hint={`${item.client}: ${item.title}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="mute" look="primary" busy={save.isPending}>Ausblenden</Button></>}>
      <Form id="mute" className="grid gap-3.5" onSubmit={() => (until ? save.mutate({ key: item.key, until, reason }) : setError({ field: 'until', message: 'Bis wann?' }))}>
        <Field label="Warum?" error={error && error.field !== 'until' && error.message}><TextInput autoFocus value={reason} onChange={(v) => (setReason(v), setError(null))} placeholder="Ist mit dem Mandanten besprochen" /></Field>
        <Field label="Bis" error={error?.field === 'until' && error.message}><DateInput value={until} onChange={(v) => (setUntil(v), setError(null))} /></Field>
      </Form>
    </Dialog>
  )
}

function SettingsDialog({ initial, onClose }: { initial: Data['settings']; onClose: () => void }) {
  const [form, setForm] = useState(initial)
  const [error, setError] = useState('')
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(''))
  const save = api.practice.saveWatch.useMutation({ success: 'Grenzwerte gespeichert.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const number = (key: 'budget' | 'unbilledDays' | 'feeDays' | 'deadlineDays' | 'margin') => <NumberInput digits={0} value={form[key]} onChange={(n) => set({ [key]: n ?? initial[key] })} />
  return (
    <Dialog open onClose={onClose} title="Grenzwerte der Frühwarnung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="watch" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="watch" className="grid gap-3.5" onSubmit={() => save.mutate(form)}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Fields>
          <Field label="Stunden ab … % des Budgets" hint="Monatliche Arbeit wird am abgelaufenen Teil des Jahres gemessen.">{number('budget')}</Field>
          <Field label="Arbeit nicht abgerechnet nach … Tagen">{number('unbilledDays')}</Field>
          <Field label="Rechnung überfällig seit … Tagen">{number('feeDays')}</Field>
          <Field label="Fristen in den nächsten … Tagen">{number('deadlineDays')}</Field>
          <Field label="Ertrag unter … % des Honorars" hint={`Honorar minus Kosten der Stunden, über zwölf Monate. Beispiel: ${formatEuro(100_000)} Honorar und ${formatEuro(80_000)} Kosten sind 20 %.`}>{number('margin')}</Field>
        </Fields>
        <Switch checked={form.tell} onChange={(tell) => set({ tell })} label="Morgens über neue dringende Punkte informieren" hint="Geht als Mitteilung an die Kanzleileitung." />
      </Form>
    </Dialog>
  )
}
