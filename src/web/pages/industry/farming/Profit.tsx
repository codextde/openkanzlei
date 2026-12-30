import { Check, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { profitMethods } from '~/core/industry/farming/year.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Callout, Card, cx, DateInput, Dialog, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Select, Spacer, Spinner, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { CopyButton, EditFooter, Tools, useYear } from './shared.tsx'
import { YearDialog } from './YearDialog.tsx'

type View = Out<'industry', 'farmProfit'>
type Manual = View['manual']
type Gain = View['gains'][number]
type Share = View['shares'][number]

export default function Profit() {
  const { clientId, fiscalYearId } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmProfit.use({ clientId, fiscalYearId })
  const [open, setOpen] = useState<'figures' | 'year' | Gain | 'gain' | null>(null)
  const close = () => setOpen(null)
  if (!data) return <Spinner />
  return (
    <>
      <Toolbar><p className="text-muted">Einkünfte aus Land- und Forstwirtschaft</p><Spacer /><Tools report="gewinn" />{mayWrite && <Button onClick={() => setOpen('year')}>Wirtschaftsjahr ändern</Button>}</Toolbar>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Average data={data} onEdit={mayWrite ? () => setOpen('figures') : undefined} />
        <Shares data={data} mayWrite={mayWrite} onGain={(g) => setOpen(g ?? 'gain')} />
      </div>
      {open === 'figures' && <FiguresDialog data={data} onClose={close} />}
      {open === 'year' && <YearDialog onClose={close} />}
      {open && open !== 'figures' && open !== 'year' && <GainDialog gain={open === 'gain' ? null : open} onClose={close} />}
    </>
  )
}

const Average = ({ data, onEdit }: { data: View; onEdit?: () => void }) => {
  const a = data.average
  return (
    <Card title="Durchschnittssätze nach § 13a EStG" actions={<><Badge tone={a.allowed ? 'good' : 'warn'}>{a.allowed ? 'Möglich' : 'Nicht möglich'}</Badge>{onEdit && <Button size="sm" look="quiet" onClick={onEdit}>Angaben</Button>}</>}>
      <ul className="grid gap-2">
        {a.conditions.map((c) => (
          <li key={c.key} className="flex items-start gap-2">
            {c.ok ? <Check size={16} className="text-good shrink-0 mt-0.5" aria-label="Erfüllt" /> : <X size={16} className="text-bad shrink-0 mt-0.5" aria-label="Nicht erfüllt" />}
            <div className="min-w-0">{c.label}<div className={cx('text-sm', c.ok ? 'text-muted' : 'text-bad')}>{c.text}</div></div>
          </li>
        ))}
      </ul>
      <div className="border-t border-line mt-4 pt-3 grid gap-2">
        {a.lines.map((l) => <div key={l.key} className="flex justify-between gap-4"><div className="min-w-0">{l.label}{l.detail && <div className="text-sm text-muted">{l.detail}</div>}</div><Money cents={l.amount} /></div>)}
        <div className="flex justify-between gap-4 font-semibold border-t border-line pt-2"><span>Gewinn nach Durchschnittssätzen</span><Money cents={a.profit} /></div>
      </div>
      {!a.allowed && <p className="text-sm text-muted mt-3">Die Rechnung dient hier nur zum Vergleich. Wer bisher Durchschnittssätze nutzt, bleibt dabei bis zum Ende des Wirtschaftsjahres, in dem das Finanzamt auf den Wegfall hinweist (§ 13a Abs. 1 Satz 4 EStG).</p>}
      {data.partnership && data.otherSales === 0 && <p className="text-sm text-muted mt-3">Führt eine Personengesellschaft daneben ein Gewerbe, zum Beispiel einen Laden mit zugekaufter Ware, gelten alle Einkünfte als gewerblich (§ 15 Abs. 3 Nr. 1 EStG). Dann gehört der Gewinn nicht in die Anlage L.</p>}
    </Card>
  )
}

function Shares({ data, mayWrite, onGain }: { data: View; mayWrite: boolean; onGain: (gain?: Gain) => void }) {
  const { clientId, fiscalYearId, year } = useYear()
  const save = api.industry.farmSaveAverage.useMutation({ success: 'Gespeichert' })
  const pick = (method: View['method']) => save.mutate({ clientId, fiscalYearId, method, manual: data.manual })
  const one = data.shares.length === 1
  const trade = data.partnership && data.otherSales !== 0
  return (
    <div className="grid gap-4 min-w-0">
      {trade ? <Callout tone="warn" title="Voraussichtlich kein Fall für die Anlage L">Die Gesellschaft verkauft auch für {formatEuro(data.otherSales)} außerhalb der Landwirtschaft. Ist das ein Gewerbe, gelten alle Einkünfte als gewerblich (§ 15 Abs. 3 Nr. 1 EStG).</Callout>
        : data.method === 'books' && data.otherSales !== 0 && <Callout tone="warn" title="Der Gewinn enthält mehr als die Landwirtschaft">Andere Verkäufe: {formatEuro(data.otherSales)}. Für die Anlage L zählt nur der Teil der Landwirtschaft. Wählen Sie dafür eine andere Grundlage.</Callout>}
      <Card title={`Gewinn ${year.name}`}>
        <Field label="Grundlage"><Select disabled={!mayWrite} value={data.method} onChange={pick} options={profitMethods} /></Field>
        {data.method === 'manual' && <ManualProfit key={fiscalYearId} data={data} mayWrite={mayWrite} />}
        <div className="mt-3">
          <Facts items={[
            [<b className="text-text">Gewinn</b>, data.profit === null ? 'Noch keine Zahlen' : <b><Money cents={data.profit} /></b>],
            ['Quelle', data.method === 'books' ? data.booked?.source : null],
            ['Ganze Buchführung', data.method !== 'books' && data.booked ? <Money cents={data.booked.profit} /> : null],
            ['Nur Konten der Landwirtschaft', data.method !== 'alone' ? <Money cents={data.alone} /> : null],
          ]} />
          {data.method === 'alone' && <p className="text-sm text-muted mt-3">Ohne Abschreibungen, Zinsen und gemeinsame Kosten. Buchen Sie den Anteil der Landwirtschaft auf ihre Konten oder tragen Sie einen eigenen Wert ein.</p>}
        </div>
      </Card>
      <Card flush title={one ? (trade ? 'Anteil der Landwirtschaft' : 'Für die Steuererklärung') : 'Verteilt auf die Kalenderjahre'}>
        <Table<Share>
          rows={data.shares} rowKey={(s) => s.year}
          columns={[
            { key: 'year', label: 'Jahr', sortable: false, render: (s) => <div className="py-1.5">{s.year}{!s.complete && <> <Badge tone="warn">unvollständig</Badge></>}{!one && s.parts.map((p) => <div key={p.start} className="text-sm text-muted">{p.months} von {p.of} Monaten: {formatEuro(p.amount)}</div>)}{s.gains !== 0 && <div className="text-sm text-muted">Veräußerung: {formatEuro(s.gains)}</div>}</div> },
            { key: 'total', label: 'Gewinn', type: 'money', sortable: false, render: (s) => <span className="inline-flex items-center gap-1"><Money cents={s.total} /><CopyButton text={formatCents(s.total)} label={`Gewinn ${s.year} kopieren`} /></span> },
          ]}
        />
        <p className="px-4 py-3 text-sm text-muted border-t border-line">{one ? '' : 'Verteilt nach Monaten (§ 4a Abs. 2 Nr. 1 EStG). '}{trade ? 'Der Anteil der Landwirtschaft dient hier zum Vergleich.' : 'Der Betrag steht in der Steuererklärung unter Land- und Forstwirtschaft (Anlage L).'}</p>
      </Card>
      <Card flush title="Veräußerungsgewinne (§ 14 EStG)" actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => onGain()}>Eintragen</Button>}>
        <Table<Gain>
          rows={data.gains} rowKey={(g) => g.id} onRow={mayWrite ? onGain : undefined}
          empty={<p className="px-4 pb-4 text-muted">Verkauf oder Aufgabe des Betriebs oder eines Teilbetriebs. Diese Gewinne zählen im Kalenderjahr, in dem sie entstehen.</p>}
          columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'name', label: 'Bezeichnung' }, { key: 'amount', label: 'Betrag', type: 'money' }]}
        />
      </Card>
    </div>
  )
}

function ManualProfit({ data, mayWrite }: { data: View; mayWrite: boolean }) {
  const { clientId, fiscalYearId } = useYear()
  const [value, setValue] = useState(data.manual.profit)
  const save = api.industry.farmSaveAverage.useMutation({ success: 'Gespeichert' })
  return (
    <Form onSubmit={() => save.mutate({ clientId, fiscalYearId, method: 'manual', manual: { ...data.manual, profit: value } })} className="flex items-end gap-2 mt-3">
      <Field label="Gewinn des Wirtschaftsjahres" className="flex-1"><MoneyInput disabled={!mayWrite} value={value} onChange={setValue} /></Field>
      {mayWrite && value !== data.manual.profit && <Button type="submit" busy={save.isPending}>Speichern</Button>}
    </Form>
  )
}

function FiguresDialog({ data, onClose }: { data: View; onClose: () => void }) {
  const { clientId, fiscalYearId, year } = useYear()
  const [m, setM] = useState<Manual>(data.manual)
  const save = api.industry.farmSaveAverage.useMutation({ success: 'Angaben gespeichert', onSuccess: onClose })
  const money = (key: 'wood' | 'standingWood' | 'replanting' | 'services' | 'gains' | 'rent' | 'capital', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={m[key]} onChange={(n) => setM({ ...m, [key]: n ?? 0 })} /></Field>
  return (
    <Dialog open size="lg" title={`Angaben für ${year.name}`} hint="Flächen und Tiere kommen aus den Verzeichnissen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="farm-figures" busy={save.isPending}>Speichern</Button></>}>
      <Form id="farm-figures" className="grid gap-5" onSubmit={() => save.mutate({ clientId, fiscalYearId, method: data.method, manual: m })}>
        <Fields columns={3}>
          {money('wood', 'Verkauf von geschlagenem Holz', '55 % Ausgaben werden abgezogen')}
          {money('standingWood', 'Verkauf von Holz auf dem Stamm', '20 % Ausgaben werden abgezogen')}
          {money('replanting', 'Kosten der Wiederaufforstung')}
          {money('services', 'Dienste für andere', 'Einnahmen mit Steuer, 60 % Ausgaben werden abgezogen')}
          {money('gains', 'Sondergewinne', 'Verkauf von Boden, Gebäuden und Maschinen, Entschädigungen, aufgelöste Rücklagen; nach Abzug der Kosten')}
          {money('rent', 'Miete und Pacht', 'Ohne Abzug von Ausgaben')}
          {money('capital', 'Kapitalerträge des Betriebs')}
        </Fields>
        <Fields columns={3}>
          {data.extraUses.map((u) => <Field key={u.key} label={u.label} hint={`${u.unit}, Grenze ${u.limit.toLocaleString('de-DE')}`}><NumberInput digits={0} value={m[u.key as 'bees']} onChange={(n) => setM({ ...m, [u.key]: n ?? 0 })} /></Field>)}
        </Fields>
      </Form>
    </Dialog>
  )
}

function GainDialog({ gain, onClose }: { gain: Gain | null; onClose: () => void }) {
  const { clientId, year } = useYear()
  const [f, setF] = useState({ date: gain?.date ?? year.end, amount: gain?.amount ?? null as number | null, name: gain?.name ?? '' })
  const save = api.industry.farmSaveGain.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveGain.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Dialog open title="Veräußerungsgewinn" onClose={onClose} footer={<EditFooter form="farm-gain" busy={save.isPending} onClose={onClose} what="Eintrag" onDelete={gain ? () => remove.mutate({ clientId, id: gain.id }) : undefined} />}>
      <Form id="farm-gain" className="grid gap-4" onSubmit={() => save.mutate({ clientId, ...(gain ? { id: gain.id } : {}), gain: { ...f, amount: f.amount ?? 0 } })}>
        <Field label="Bezeichnung"><TextInput autoFocus required maxLength={80} value={f.name} onChange={(name) => setF({ ...f, name })} /></Field>
        <Fields>
          <Field label="Datum" hint={`Muss im Gewinn des Wirtschaftsjahres enthalten sein, das am ${formatDate(year.end)} endet, oder in einem Nachbarjahr.`}><DateInput required value={f.date} onChange={(date) => setF({ ...f, date: date ?? '' })} /></Field>
          <Field label="Gewinn"><MoneyInput required value={f.amount} onChange={(amount) => setF({ ...f, amount })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
