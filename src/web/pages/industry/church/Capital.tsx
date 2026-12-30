import { useState } from 'react'
import { Landmark, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { type CapitalKind, capitalKindIds, capitalKinds } from '~/core/industry/church/capital.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, Progress, Select, Spinner, Stat, Stats, Switch, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { ChurchSettings } from './Overview.tsx'

type Data = Out<'industry', 'churchCapital'>
type Movement = Data['movements'][number]
type Draft = Pick<Movement, 'date' | 'kind' | 'amount' | 'giver' | 'note'> & { id?: number; booked: boolean }

export function Capital({ settings, openSettings }: { settings: ChurchSettings; openSettings: () => void }) {
  const range = useRange()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.churchCapital.use({ clientId: range.clientId, fiscalYearId: range.fiscalYearId, to: range.to })
  const [editing, setEditing] = useState<Draft | null>(null)
  if (!data) return <Spinner />
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing({ date: range.from, kind: data.movements.length ? 'zustiftung' : 'stiftung', amount: 0, giver: null, note: null, booked: false })}>Bewegung erfassen</Button>
  const none = data.movements.length === 0
  return (
    <>
      {!none && <Preservation data={data} openSettings={mayWrite ? openSettings : undefined} />}
      {data.consumption && <Consumption data={data} until={settings.until!} />}
      <Card flush title="Entwicklung des Grundstocks" actions={!none && add}>
        <Table<Movement>
          rows={data.movements} rowKey={(m) => m.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={Landmark} title="Noch kein Grundstockvermögen" action={add}>Erfassen Sie zuerst das gewidmete Vermögen aus dem Stiftungsgeschäft, dann jede Zustiftung. Daraus ergibt sich, was erhalten bleiben muss.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 },
            { key: 'label', label: 'Art', render: (m) => <span className="block py-1"><span className="inline-flex flex-wrap items-center gap-2">{m.label}{m.late && <Badge tone="bad">Nach der Frist</Badge>}{m.booked && <Badge tone="good">Gebucht</Badge>}</span>{(m.giver || m.note) && <span className="block text-sm text-muted">{[m.giver, m.note].filter(Boolean).join(', ')}</span>}</span> },
            { key: 'amount', label: 'Betrag', type: 'money', value: (m) => m.sign * m.amount, render: (m) => <Money cents={m.sign * m.amount} signed /> },
          ]}
        />
      </Card>
      {data.window && !none && <p className="text-sm text-muted">{data.day <= data.window.to ? `Überschüsse dürfen bis ${formatDate(data.window.to)} dem Vermögen zugeführt werden` : `Die Frist für Zuführungen aus Überschüssen endete am ${formatDate(data.window.to)}`} (§ 62 Abs. 4 AO). Erbschaften und Zuwendungen für das Vermögen gehen jederzeit (§ 62 Abs. 3 AO).</p>}
      {editing && <MovementDialog draft={editing} year={year} onClose={() => setEditing(null)} />}
    </>
  )
}

function Preservation({ data, openSettings }: { data: Data; openSettings?: () => void }) {
  const real = data.goal === 'real'
  const goal = real ? (data.real ?? data.estimate?.real ?? null) : data.nominal
  return (
    <>
      {!data.nominalKept
        ? <Callout tone="bad" title="Das Grundstockvermögen ist angegriffen">Das Eigenkapital von {formatEuro(data.equity)} liegt unter dem Grundstock von {formatEuro(data.nominal)}. Er ist ungeschmälert zu erhalten (§ 83c Abs. 1 BGB).</Callout>
        : real && data.realGap !== null && data.realGap > 0
          ? <Callout tone="warn" title={`Zum realen Erhalt fehlen ${formatEuro(data.realGap)}`} actions={data.estimate && openSettings && <Button size="sm" onClick={openSettings}>Index eintragen</Button>}>Nominal ist das Grundstockvermögen erhalten. Der Ausgleich gelingt über die Kapitalerhaltungsrücklage oder Umschichtungsergebnisse.{data.estimate && ` Gerechnet mit dem Index ${data.estimate.year}, der Wert für ${data.missing[0]} fehlt noch.`}</Callout>
          : real && data.missing.length > 0
            ? <Callout tone="warn" title={`Preisindex fehlt für ${data.missing.join(', ')}`} actions={openSettings && <Button size="sm" onClick={openSettings}>Eintragen</Button>}>Nominal ist das Grundstockvermögen erhalten. {data.estimate ? `Bis der Jahreswert vorliegt, rechnet die Übersicht mit ${data.estimate.year}.` : 'Der reale Wert braucht den Jahresdurchschnitt des Preisindex.'}</Callout>
            : <Callout tone="good" title="Grundstockvermögen erhalten">{real ? 'Nominal und mit Preisindex.' : 'Das Eigenkapital deckt den Grundstock.'}</Callout>}
      {data.owed > 0 && <Callout tone="warn" title={`${formatEuro(data.owed)} wieder aufzustocken`}>Verbrauchter Grundstock ist in absehbarer Zeit zu ersetzen (§ 83c Abs. 2 BGB).</Callout>}
      <Stats>
        <Stat label="Grundstock, nominal" value={formatEuro(data.nominal)} delta={data.difference === 0 ? 'Wie in den Büchern' : `Bücher: ${formatEuro(data.stock)}`} tone={data.difference === 0 ? 'plain' : 'warn'} />
        {real && <Stat label="Grundstock mit Preisindex" value={goal === null ? 'Offen' : formatEuro(goal)} delta={data.estimate ? `Mit dem Index ${data.estimate.year}` : goal === null ? 'Index fehlt' : `${formatEuro(goal - data.nominal)} Geldentwertung`} />}
        <Stat label="Aus Umschichtungen" value={formatEuro(data.shifts)} />
        <Stat label="Rücklage Kapitalerhalt" value={formatEuro(data.preservation)} />
        <Stat label="Eigenkapital" value={formatEuro(data.equity)} delta={`Davon Ergebnis ${formatEuro(data.result)}`} />
      </Stats>
      {goal !== null && goal > 0 && (
        <Card title={real ? 'Realer Kapitalerhalt' : 'Nominaler Kapitalerhalt'}>
          <Progress value={data.kept / goal} tone={data.kept >= goal ? 'good' : 'warn'} />
          <p className="text-sm text-muted mt-2">{formatEuro(data.kept)} von {formatEuro(goal)}: Stiftungskapital, Umschichtungsergebnisse und Kapitalerhaltungsrücklage zum {formatDate(data.day)}.</p>
        </Card>
      )}
    </>
  )
}

function Consumption({ data, until }: { data: Data; until: number }) {
  const c = data.consumption!
  return c.tooShort
    ? <Callout tone="bad" title="Laufzeit unter zehn Jahren">Eine Verbrauchsstiftung braucht mindestens zehn Jahre (§ 82 Satz 2 BGB).</Callout>
    : <Callout title={`Verbrauchsvermögen ${formatEuro(data.consumable.register)}`}>{c.perYear === null ? 'Die Laufzeit ist zu Ende.' : `Bis ${until} bleiben ${c.years} Jahre, gleichmäßig verteilt ${formatEuro(c.perYear)} im Jahr.`}</Callout>
}

function MovementDialog({ draft, year, onClose }: { draft: Draft; year: { start: string; end: string }; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const [book, setBook] = useState(false)
  const [money, setMoney] = useState('')
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.industry.churchSaveCapital.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.churchRemoveCapital.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  const kind = capitalKinds[form.kind]
  const inYear = form.date >= year.start && form.date <= year.end
  const gift = (['stiftung', 'zustiftung', 'verbrauchsvermoegen'] as CapitalKind[]).includes(form.kind)
  const drop = async () => (await confirm({ title: 'Bewegung löschen?', text: draft.booked ? 'Die Buchung wird zurückgenommen, eine festgeschriebene storniert.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: draft.id! })
  return (
    <Dialog
      open title={draft.id ? kind.label : 'Bewegung erfassen'} onClose={onClose}
      footer={
        <>
          {draft.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => void drop()}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="church-capital" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="church-capital" onSubmit={() => save.mutate({ clientId, id: draft.id, date: form.date, kind: form.kind, amount: form.amount, giver: form.giver, note: form.note, book: book && inYear, money: money || null })}>
        <Fields>
          <Field label="Art" className="sm:col-span-2" hint={kind.hint}><Select value={form.kind} disabled={draft.booked} onChange={(k) => set({ kind: k })} options={capitalKindIds.map((value) => ({ value, label: capitalKinds[value].label }))} /></Field>
          <Field label="Datum" error={error('date')}><DateInput disabled={draft.booked} value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label="Betrag" error={error('amount')}><MoneyInput disabled={draft.booked} value={form.amount || null} onChange={(n) => set({ amount: n ?? 0 })} /></Field>
          {gift && <Field label="Zuwendender"><TextInput value={form.giver} onChange={(giver) => set({ giver })} /></Field>}
          <Field label="Bemerkung" className={gift ? undefined : 'sm:col-span-2'}><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
        {!draft.booked && inYear && (
          <div className="mt-3">
            <Switch checked={book} onChange={setBook} label="Auch buchen" hint="Ausgeschaltet lassen, wenn die Buchung schon vorhanden ist." />
            {book && gift && <div className="mt-3"><Field label="Eingegangen auf" error={error('money')}><AccountInput only="ledger" value={money} onChange={setMoney} /></Field></div>}
          </div>
        )}
      </Form>
    </Dialog>
  )
}
