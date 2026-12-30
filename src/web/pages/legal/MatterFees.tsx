import { useState } from 'react'
import { ChevronDown, Clock, Coins, FileText, Gavel, Receipt, Scale, Trash2 } from 'lucide-react'
import { today } from '~/core/dates.ts'
import type { RvgInput } from '~/core/fees/rvg.ts'
import type { CostRiskInput } from '~/core/legal/costs.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, NumberInput, Segmented, Switch, Table, TextInput } from '../../kit/index.ts'
import { type FrameInput } from '~/core/legal/frameFees.ts'
import { Assessments } from './Assessments.tsx'
import { FrameForm, FrameResult, newFrame } from './FrameForm.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { newRisk, RiskForm, RiskResult } from './RiskForm.tsx'
import { newRvg, RvgForm, RvgResult } from './RvgForm.tsx'

type Fee = Out<'legal', 'fees'>[number]
type Time = MatterData['times'][number]
const hours = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`

export function MatterFees({ matter, mayWrite }: TabProps) {
  const { data } = api.legal.fees.use({ matterId: matter.id })
  const [open, setOpen] = useState<Fee | Fee['kind'] | null>(null)
  const [invoicing, setInvoicing] = useState<Fee | null>(null)
  const [timing, setTiming] = useState(false)
  const remove = api.legal.removeFee.useMutation({ success: 'Gelöscht' })
  return (
    <>
      <Card title="Gebühren und Kostenrisiko" flush actions={mayWrite && <Menu trigger={(p) => <Button {...p} size="sm" look="primary" icon={ChevronDown}>Berechnen</Button>} items={[{ label: 'Gebühren nach Gegenstandswert', icon: Coins, onSelect: () => setOpen('rvg') }, { label: 'Rahmengebühren: Strafsache, Bußgeld, Sozialrecht', icon: Gavel, onSelect: () => setOpen('frame') }, { label: 'Kostenrisiko in drei Instanzen', icon: Scale, onSelect: () => setOpen('risk') }]} />}>
        <Table<Fee>
          rows={data} rowKey={(f) => f.id} onRow={mayWrite ? (f) => !f.invoiceId && setOpen(f) : undefined} empty={<Empty title="Noch nichts berechnet">Aus einer Berechnung wird mit einem Klick eine Vorschuss- oder Schlussrechnung.</Empty>}
          columns={[
            { key: 'title', label: 'Berechnung', render: (f) => <span className="block py-1"><span className="font-medium">{f.title}</span><span className="block text-sm text-muted">{f.kind === 'rvg' ? 'Gebühren nach Gegenstandswert' : f.kind === 'frame' ? 'Rahmengebühren' : 'Kostenrisiko, erste Instanz verloren'}</span></span> },
            { key: 'total', label: 'Betrag', type: 'money' },
            { key: 'invoice', label: 'Rechnung', wide: true, sortable: false, render: (f) => f.invoiceId && <Badge tone={f.invoiceStatus === 'issued' ? 'good' : 'warn'}>{f.invoiceStatus === 'issued' ? f.invoiceNumber : 'Entwurf'}</Badge> },
            { key: 'do', label: '', sortable: false, width: 200, render: (f) => <span className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" icon={FileText} aria-label="PDF" href={fileUrl(`legal/matters/${matter.id}/fees/${f.id}/pdf`)} />
              {f.kind !== 'risk' && !isAppointed(f) && (f.invoiceId ? <Button size="sm" href="/honorare">Rechnung öffnen</Button> : mayWrite && <Button size="sm" icon={Receipt} onClick={() => setInvoicing(f)}>Abrechnen</Button>)}
              {mayWrite && !f.invoiceId && <Button size="sm" look="quiet" icon={Trash2} aria-label="Löschen" onClick={async () => (await confirm({ title: `„${f.title}“ löschen?`, action: 'Löschen', danger: true })) && remove.mutate({ id: f.id })} />}
            </span> },
          ]}
        />
      </Card>
      <Assessments matter={matter} mayWrite={mayWrite} fees={data?.filter((f) => f.kind !== 'risk') ?? []} />
      <Card title={`Zeiten${matter.times.length ? `, zusammen ${hours(sum(matter.times.map((t) => t.minutes)))}` : ''}`} flush actions={mayWrite && <Button size="sm" icon={Clock} onClick={() => setTiming(true)}>Zeit</Button>}>
        <Table<Time> rows={matter.times} rowKey={(t) => t.id} empty={<Empty title="Noch keine Zeiten" />} columns={[
          { key: 'date', label: 'Tag', type: 'date', width: 110 }, { key: 'text', label: 'Tätigkeit', value: (t) => t.text?.replace(`${matter.number}: `, '') }, { key: 'userName', label: 'Wer', wide: true }, { key: 'minutes', label: 'Dauer', width: 90, render: (t) => hours(t.minutes) },
          { key: 'billable', label: 'Abrechnung', wide: true, render: (t) => <Badge tone={t.invoiceId ? 'good' : 'plain'}>{t.invoiceId ? 'abgerechnet' : t.billable ? 'offen' : 'ohne Berechnung'}</Badge> },
        ]} />
      </Card>
      {open && <FeeSheet matter={matter} fee={typeof open === 'string' ? null : open} kind={typeof open === 'string' ? open : open.kind} onClose={() => setOpen(null)} />}
      {invoicing && <InvoiceDialog fee={invoicing} onClose={() => setInvoicing(null)} />}
      {timing && <TimeDialog matter={matter} onClose={() => setTiming(false)} />}
    </>
  )
}

/** Paid by the treasury, so there is no invoice. */
const isAppointed = (f: Fee) => f.kind === 'frame' && (JSON.parse(f.input) as FrameInput).appointed
const names = { rvg: 'Gebühren nach Gegenstandswert', frame: 'Rahmengebühren nach RVG', risk: 'Kostenrisiko' } as const

function FeeSheet({ matter, fee, kind, onClose }: { matter: MatterData; fee: Fee | null; kind: Fee['kind']; onClose: () => void }) {
  const stored: unknown = fee && JSON.parse(fee.input)
  const [title, setTitle] = useState(fee?.title ?? { rvg: 'Außergerichtliche Vertretung', frame: 'Verteidigung', risk: 'Kostenrisiko' }[kind])
  const [input, setInput] = useState(() => (kind === 'rvg' && !stored ? newRvg(matter.value) : (stored as RvgInput)))
  const [frame, setFrame] = useState(() => (kind === 'frame' && !stored ? newFrame(matter.area === 'criminal' ? 'criminal' : 'social') : (stored as FrameInput)))
  const [risk, setRisk] = useState(() => (kind === 'risk' && !stored ? newRisk(matter.value, { vatOwn: matter.costVat, labour: matter.area === 'labour' }) : (stored as CostRiskInput)))
  const save = api.legal.saveFee.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const calculation = kind === 'rvg' ? { kind, input } : kind === 'frame' ? { kind, input: frame } : { kind, input: risk }
  const ready = title.trim().length > 1 && (calculation.kind === 'risk' ? risk.value > 0 : calculation.input.positions.length > 0 && (calculation.kind === 'frame' || input.value > 0))
  return (
    <Dialog open size="xl" onClose={onClose} title={names[kind]} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!ready} onClick={() => save.mutate({ id: fee?.id, matterId: matter.id, title, calculation })}>Speichern</Button></>}>
      <div className="max-w-[430px] mb-4"><Field label="Name der Berechnung"><TextInput value={title} onChange={setTitle} /></Field></div>
      <div className="grid gap-4 items-start lg:grid-cols-[minmax(0,430px)_minmax(0,1fr)]">
        {kind === 'rvg' ? <><RvgForm input={input} onChange={setInput} /><RvgResult input={input} /></> : kind === 'frame' ? <><FrameForm input={frame} onChange={setFrame} /><FrameResult input={frame} /></> : <><RiskForm input={risk} onChange={setRisk} /><RiskResult input={risk} /></>}
      </div>
    </Dialog>
  )
}

function InvoiceDialog({ fee, onClose }: { fee: Fee; onClose: () => void }) {
  const [advance, setAdvance] = useState<'no' | 'yes'>('no')
  const [date, setDate] = useState<string | null>(today())
  const make = api.legal.invoiceFee.useMutation({ success: 'Entwurf liegt bei den Honoraren', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={`${formatEuro(fee.total)} abrechnen`} hint={fee.title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="invoice" busy={make.isPending} disabled={!date}>Entwurf erstellen</Button></>}>
      <Form id="invoice" onSubmit={() => date && make.mutate({ id: fee.id, advance: advance === 'yes', date })} className="grid gap-4">
        <Segmented label="Art" value={advance} onChange={setAdvance} items={[{ value: 'no', label: 'Rechnung' }, { value: 'yes', label: 'Vorschuss (§ 9 RVG)' }]} />
        <Field label="Datum"><DateInput value={date} onChange={setDate} /></Field>
        <p className="text-muted">Die Rechnung nennt jede Gebühr mit Nummer, Satz und Wert (§ 10 RVG). Prüfen, freigeben und versenden Sie sie unter Honorare.</p>
      </Form>
    </Dialog>
  )
}

function TimeDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const [form, setForm] = useState({ date: today() as string, minutes: null as number | null, text: '', billable: false })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const add = api.legal.addTime.useMutation({ success: 'Zeit eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zeit eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="time" busy={add.isPending} disabled={!form.minutes || form.text.trim().length < 2}>Eintragen</Button></>}>
      <Form id="time" onSubmit={() => form.minutes && add.mutate({ matterId: matter.id, ...form, minutes: form.minutes })} className="grid gap-4">
        <Field label="Tätigkeit"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        <Fields><Field label="Minuten"><NumberInput digits={0} value={form.minutes} onChange={(minutes) => set({ minutes })} /></Field><Field label="Tag"><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field></Fields>
        <Switch checked={form.billable} onChange={(billable) => set({ billable })} label="Nach Stunden abrechnen" hint="Nur bei Vergütungsvereinbarung; Gebühren nach RVG laufen unabhängig davon" />
      </Form>
    </Dialog>
  )
}
