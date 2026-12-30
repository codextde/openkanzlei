import { Copy, FileText, Gavel, Plus, Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { type AssessmentInput, type AssessmentKind, assessmentKinds, assess } from '~/core/legal/assessment.ts'
import { titleKinds, type TitleKind } from '~/core/legal/labels.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, MoneyInput, NumberInput, Segmented, Select, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'

type Fee = Out<'legal', 'fees'>[number]
type Row = Out<'legal', 'assessments'>[number]
const states = { draft: ['Entwurf', 'warn'], filed: ['gestellt', 'accent'], decided: ['entschieden', 'good'] } as const

export function Assessments({ matter, mayWrite, fees }: { matter: MatterData; mayWrite: boolean; fees: Fee[] }) {
  const { data } = api.legal.assessments.use({ matterId: matter.id })
  const { data: account } = api.legal.account.use({ matterId: matter.id })
  const [open, setOpen] = useState<Row | 'new' | null>(null)
  const [step, setStep] = useState<Row | null>(null)
  const remove = api.legal.removeAssessment.useMutation({ success: 'Gelöscht' })
  const pdf = (r: Row, part: string) => fileUrl(`legal/matters/${matter.id}/assessments/${r.id}/${part}`)
  return (
    <Card title="Kostenfestsetzung" flush actions={mayWrite && <Button size="sm" icon={Plus} disabled={!fees.length} onClick={() => setOpen('new')}>Antrag</Button>}>
      <Table<Row>
        rows={data} rowKey={(r) => r.id} onRow={mayWrite ? (r) => (r.status === 'draft' ? setOpen(r) : r.status === 'filed' && setStep(r)) : undefined}
        empty={<Empty title="Noch kein Antrag">{fees.length ? 'Aus einer Gebührenberechnung entsteht der Antrag an das Gericht: gegen die Gegenseite, den eigenen Mandanten oder die Staatskasse.' : 'Bitte zuerst oben die Gebühren berechnen. Daraus entsteht der Antrag an das Gericht.'}</Empty>}
        columns={[
          { key: 'title', label: 'Antrag', render: (r) => <span className="block py-1"><span className="font-medium">{r.title}</span><span className="block text-sm text-muted">{r.basis ? `${titleKinds[r.basis.kind]} vom ${formatDate(r.basis.date)}` : 'ohne Entscheidung'}</span></span> },
          { key: 'claim', label: 'Festzusetzen', type: 'money', value: (r) => r.amount ?? r.result.claim },
          { key: 'status', label: 'Stand', wide: true, render: (r) => <Badge tone={states[r.status][1]}>{states[r.status][0]}</Badge> },
          { key: 'do', label: '', sortable: false, width: 230, render: (r) => <span className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Menu trigger={(p) => <Button {...p} size="sm" icon={FileText}>Schriftsatz</Button>} items={[{ label: 'Antrag als PDF', icon: FileText, onSelect: () => window.open(pdf(r, 'antrag'), '_blank') }, { label: 'Berechnung als PDF', icon: FileText, onSelect: () => window.open(pdf(r, 'berechnung'), '_blank') }, { label: 'Text kopieren', icon: Copy, onSelect: () => void navigator.clipboard.writeText(r.text).then(() => toast('Text kopiert')) }]} />
            {mayWrite && r.status === 'draft' && <><Button size="sm" icon={Send} onClick={() => setStep(r)}>Gestellt</Button><Button size="sm" look="quiet" icon={Trash2} aria-label="Antrag löschen" onClick={async () => (await confirm({ title: 'Diesen Entwurf löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id: r.id })} /></>}
            {mayWrite && r.status === 'filed' && <Button size="sm" icon={Gavel} onClick={() => setStep(r)}>Beschluss</Button>}
            {r.claimId && <Button size="sm" href={`/akten/${matter.id}?bereich=forderungen&forderung=${r.claimId}`}>Forderung</Button>}
          </span> },
        ]}
      />
      {open && <AssessmentDialog matter={matter} fees={fees} row={open === 'new' ? null : open} outlays={account?.outlayRows ?? []} onClose={() => setOpen(null)} />}
      {step?.status === 'draft' && <FileDialog row={step} onClose={() => setStep(null)} />}
      {step?.status === 'filed' && <DecideDialog row={step} onClose={() => setStep(null)} />}
    </Card>
  )
}

function AssessmentDialog({ matter, fees, row, outlays, onClose }: { matter: MatterData; fees: Fee[]; row: Row | null; outlays: Out<'legal', 'account'>['outlayRows']; onClose: () => void }) {
  const [form, setForm] = useState(() => {
    const first = fees.find((f) => f.kind === 'rvg' && /"no":3[12]/.test(f.input)) ?? fees[0]!
    return row ? { ...row.input } : { feeId: first.id, kind: 'opponent' as AssessmentKind, credit: false, vat: !matter.deducts, court: outlays.filter((o) => o.direction === 'out').map((o) => ({ text: o.text, amount: o.amount })), quota: 100, others: 0, paid: 0, consent: false }
  })
  const [basis, setBasis] = useState(row?.basis ?? { kind: 'judgment' as TitleKind, date: today() as string, ref: null as string | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveAssessment.useMutation({ success: 'Antrag ist gespeichert', onSuccess: onClose })
  const fee = fees.find((f) => f.id === form.feeId)
  const source = fee && ({ kind: fee.kind, input: JSON.parse(fee.input) } as AssessmentInput['source'])
  const r = source && assess({ ...form, source, vatRate: matter.firmVat })
  const business = source?.kind === 'rvg' && source.input.positions.some((p) => p.no >= 2300 && p.no < 2400)
  const costs = [...form.court, { text: '', amount: 0 }]
  const putCost = (n: number, change: Partial<{ text: string; amount: number }>) => set({ court: costs.map((x, i) => (i === n ? { ...x, ...change } : x)).filter((x) => x.text || x.amount) })
  const ready = Boolean(r) && form.court.every((x) => x.text.trim().length > 1 && x.amount > 0) && Boolean(basis.date)
  return (
    <Dialog open size="xl" onClose={onClose} title="Kostenfestsetzung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!ready} onClick={() => save.mutate({ id: row?.id, matterId: matter.id, feeId: form.feeId, kind: form.kind, credit: form.credit, vat: form.vat, court: form.court, quota: form.quota, others: form.others, paid: form.paid, consent: form.consent, basis })}>Speichern</Button></>}>
      <div className="grid gap-4 items-start lg:grid-cols-[minmax(0,430px)_minmax(0,1fr)]">
        <div className="grid gap-4">
          <Card title="Grundlage">
            <div className="grid gap-4">
              <Segmented label="Gegen wen" value={form.kind} onChange={(kind) => set({ kind, credit: kind === 'client' && Boolean(business) })} items={(Object.keys(assessmentKinds) as AssessmentKind[]).map((k) => ({ value: k, label: { opponent: 'Gegenseite', client: 'Mandant', treasury: 'Staatskasse' }[k] }))} />
              <Field label="Gebührenberechnung"><Select value={form.feeId} onChange={(feeId) => set({ feeId })} options={fees.map((f) => ({ value: f.id, label: `${f.title}, ${formatEuro(f.total)}` }))} /></Field>
              <Fields><Field label="Entscheidung"><Select value={basis.kind} onChange={(kind) => setBasis({ ...basis, kind })} options={(Object.keys(titleKinds) as TitleKind[]).filter((k) => k !== 'costOrder' && k !== 'deed').map((k) => ({ value: k, label: titleKinds[k] }))} /></Field><Field label="Vom"><DateInput value={basis.date} onChange={(date) => date && setBasis({ ...basis, date })} /></Field></Fields>
            </div>
          </Card>
          <Card title="Angaben">
            {form.kind === 'opponent' && <>
              <Switch checked={form.vat} onChange={(vat) => set({ vat })} label="Mandant kann die Umsatzsteuer nicht abziehen" hint="Nur dann muss die Gegenseite sie erstatten (§ 104 Abs. 2 S. 3 ZPO)" />
              <Fields>
                <Field label="Gegenseite trägt in %"><NumberInput min={0} max={100} value={form.quota} onChange={(v) => set({ quota: v ?? 100 })} /></Field>
                {form.quota < 100 && <Field label="Kosten der Gegenseite" hint="Leer lassen, wenn sie noch nicht vorliegen"><MoneyInput value={form.others || null} onChange={(v) => set({ others: v ?? 0 })} /></Field>}
              </Fields>
              {matter.area === 'labour' && <Callout tone="warn">In erster Instanz vor dem Arbeitsgericht werden Anwaltskosten nicht erstattet (§ 12a Abs. 1 ArbGG).</Callout>}
            </>}
            {business && form.kind !== 'treasury' && <Switch checked={form.credit} onChange={(credit) => set({ credit })} label="Geschäftsgebühr anrechnen" hint={form.kind === 'opponent' ? 'Wenn die Gegenseite sie bezahlt hat oder dafür ein Titel besteht (§ 15a Abs. 3 RVG)' : 'Wenn sie schon berechnet ist (§ 15a Abs. 1 RVG)'} />}
            {form.kind !== 'opponent' && <Field label={form.kind === 'client' ? 'Schon gezahlt' : 'Erhaltene Zahlungen ohne Umsatzsteuer'}><MoneyInput value={form.paid || null} onChange={(v) => set({ paid: v ?? 0 })} /></Field>}
            {form.kind === 'client' && source?.kind === 'frame' && <Switch checked={form.consent} onChange={(consent) => set({ consent })} label="Mandant hat der Höhe zugestimmt" hint="Sonst setzt das Gericht nur die Mindestgebühren fest (§ 11 Abs. 8 RVG)" />}
          </Card>
          <Card title="Verauslagte Gerichtskosten">
            <div className="grid gap-2">{costs.map((x, n) => <div key={n} className="grid grid-cols-[minmax(0,1fr)_120px] gap-2"><TextInput aria-label={`Auslage ${n + 1}`} placeholder="Gerichtskosten, Zeugen, Gutachten" value={x.text} onChange={(text) => putCost(n, { text })} /><MoneyInput aria-label={`Betrag der Auslage ${n + 1}`} value={x.amount || null} onChange={(v) => putCost(n, { amount: v ?? 0 })} /></div>)}</div>
          </Card>
        </div>
        {r && <Card title="Festzusetzen" actions={<span className="text-lg font-semibold">{formatEuro(r.claim)}</span>}>
          <table className="w-full"><tbody>
            {[...r.lines.map((l) => [l.label, l.law, l.amount] as const), ...(r.vat ? [[`Umsatzsteuer ${matter.firmVat} %`, 'Nr. 7008 VV RVG', r.vat] as const] : []), ...form.court.map((x) => [x.text, 'verauslagt', x.amount] as const)].map(([label, law, amount], n) => <tr key={n} className="border-t border-line first:border-0 align-top"><td className="py-1.5 pr-3"><span className="block">{label}</span><span className="text-sm text-muted">{law}</span></td><td className="py-1.5 text-right whitespace-nowrap">{formatCents(amount)}</td></tr>)}
            <tr className="border-t border-line-strong font-semibold"><td className="py-1.5">Kosten zusammen</td><td className="text-right">{formatCents(r.total)}</td></tr>
            {form.kind === 'opponent' && form.quota < 100 && form.others > 0 && <><tr><td className="py-1 text-muted">{form.quota.toLocaleString('de-DE')} % der Kosten beider Seiten</td><td className="text-right">{formatCents(r.claim + form.others)}</td></tr><tr><td className="py-1 text-muted">Kosten der Gegenseite</td><td className="text-right">{formatCents(-form.others)}</td></tr></>}
            {r.deducted > 0 && <tr><td className="py-1 text-muted">Erhaltene Zahlungen</td><td className="text-right">{formatCents(r.claim - r.total)}</td></tr>}
          </tbody></table>
          {r.claim < 0 && <p className="text-warn mt-2">Nach dem Ausgleich hat die Gegenseite einen Anspruch über {formatEuro(-r.claim)}.</p>}
          {r.warnings.map((w) => <p key={w} className="text-warn mt-2">{w}</p>)}
          {form.kind !== 'treasury' && <p className="text-sm text-muted mt-3">Dazu kommen Zinsen: 5 Prozentpunkte über dem Basiszinssatz ab Eingang des Antrags (§ 104 Abs. 1 S. 2 ZPO).</p>}
        </Card>}
      </div>
    </Dialog>
  )
}

function FileDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const [filedOn, setFiledOn] = useState<string | null>(today())
  const file = api.legal.fileAssessment.useMutation({ success: 'Antrag und Berechnung liegen in der Akte', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Antrag ist bei Gericht" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="file" busy={file.isPending} disabled={!filedOn}>Eintragen</Button></>}>
      <Form id="file" onSubmit={() => filedOn && file.mutate({ id: row.id, filedOn })} className="grid gap-4">
        <Field label="Eingang bei Gericht" hint="Ab diesem Tag laufen die Zinsen"><DateInput value={filedOn} onChange={setFiledOn} /></Field>
        <p className="text-muted">Gesendet wird der Antrag über Ihr beA. OpenKanzlei legt beide PDF in die Akte und hält den Tag fest.</p>
      </Form>
    </Dialog>
  )
}

function DecideDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const [form, setForm] = useState({ decidedOn: today() as string | null, amount: Math.max(0, row.result.claim) as number | null, ref: null as string | null })
  const decide = api.legal.decideAssessment.useMutation({ success: 'Beschluss eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Festsetzung eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="decide" busy={decide.isPending} disabled={!form.decidedOn || form.amount === null}>Eintragen</Button></>}>
      <Form id="decide" onSubmit={() => form.decidedOn && form.amount !== null && decide.mutate({ id: row.id, decidedOn: form.decidedOn, amount: form.amount, ref: form.ref })} className="grid gap-4">
        <Fields><Field label="Beschluss vom"><DateInput value={form.decidedOn} onChange={(decidedOn) => setForm({ ...form, decidedOn })} /></Field><Field label="Festgesetzt"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field></Fields>
        <Field label="Aktenzeichen, falls abweichend"><TextInput value={form.ref} onChange={(ref) => setForm({ ...form, ref: ref || null })} /></Field>
        {row.input.kind === 'opponent' && <p className="text-muted">Daraus entsteht ein Forderungskonto mit Titel, Zinsen ab Eingang des Antrags und dreißig Jahren Verjährung.</p>}
      </Form>
    </Dialog>
  )
}
