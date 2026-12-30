import { useState } from 'react'
import { ListChecks, Pencil } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Progress, Sheet, Spinner, Table, TextInput } from '../../../kit/index.ts'
import { PlanForm } from './PlanForm.tsx'
import { ProjectForm } from './ProjectForm.tsx'
import { stateBadge } from './Projects.tsx'
import { percentText } from './shared.tsx'

export type Project = Out<'industry', 'buildProject'>
type Step = Project['steps'][number]
type Supplement = Project['supplements'][number]
const states = { planned: ['plain', 'Geplant'], draft: ['accent', 'Entwurf'], open: ['warn', 'Offen'], partial: ['warn', 'Teilweise bezahlt'], paid: ['good', 'Bezahlt'], missing: ['bad', 'Nicht gebucht'] } as const

export function ProjectSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const mayInvoice = useCan('auftrag:write') && mayWrite
  const [editing, setEditing] = useState<'project' | 'plan' | Supplement | 'supplement' | null>(null)
  const { data: p } = api.industry.buildProject.use({ clientId: client.id, id })
  const advance = api.industry.buildDraftAdvance.useMutation({ success: 'Entwurf liegt unter Rechnungen' })
  const final = api.industry.buildDraftFinal.useMutation({ success: 'Schlussrechnung liegt als Entwurf unter Rechnungen' })
  const remove = api.industry.buildRemoveProject.useMutation({ success: 'Projekt gelöscht', onSuccess: onClose })
  if (!p) return <Sheet open size="lg" title="Projekt" onClose={onClose}><Spinner /></Sheet>
  const next = p.steps.find((s) => s.bill.state === 'planned')
  const finalOpen = p.acceptedOn && (!p.final || p.final.state === 'planned')
  const link = (docId: number | null, label: React.ReactNode) => (docId ? <Link className="text-accent" href={`/m/${client.id}/rechnungen/${docId}`}>{label}</Link> : label)
  return (
    <Sheet
      open size="lg" title={p.name} hint={<span className="inline-flex items-center gap-2">{p.nr}{p.partner && `, ${p.partner}`} {stateBadge(p)}</span>} onClose={onClose}
      footer={mayWrite && (
        <>
          <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `Projekt ${p.nr} löschen?`, text: 'Zahlungsplan und Nachträge gehen verloren. Der Kostenträger und alle Buchungen bleiben.', action: 'Löschen' })) && remove.mutate({ clientId: client.id, id })}>Löschen</Button>
          <Button icon={Pencil} onClick={() => setEditing('project')}>Ändern</Button>
          {mayInvoice && finalOpen && <Button look="primary" busy={final.isPending} onClick={() => final.mutate({ clientId: client.id, id })}>Schlussrechnung schreiben</Button>}
          {mayInvoice && !finalOpen && !p.acceptedOn && next && <Button look="primary" busy={advance.isPending} onClick={() => advance.mutate({ clientId: client.id, stepId: next.id })}>Nächsten Abschlag schreiben</Button>}
        </>
      )}
    >
      <div className="grid gap-4">
        {p.result !== null && p.result < 0 && !p.acceptedOn && <Callout tone="bad" title={`Erwarteter Verlust ${formatEuro(-p.result)}`}>Am Jahresende kürzt er den Bestand, der Rest wird eine Rückstellung. Mehr dazu unter Bewertung.</Callout>}
        {Boolean(p.consumer) && !p.acceptedOn && p.advanceShare > p.cap && <Callout tone="warn" title={`Abschläge bei ${percentText(p.advanceShare)}`}>Vor der Abnahme dürfen Sie von Verbrauchern höchstens {p.cap} % verlangen (§ 650m Abs. 1 BGB).</Callout>}
        <Card>
          <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
            <Facts items={[['Vertrag', <Money cents={p.contract} />], ['Beauftragte Nachträge', <Money cents={p.agreed} blankZero />], ['Auftragssumme', <strong><Money cents={p.orderValue} /></strong>], ['Geleistet', p.earned !== null && <Money cents={p.earned} />], ['Berechnet', <Money cents={p.billedNet} />], [(p.unbilled ?? 0) < 0 ? 'Vorab berechnet' : 'Noch nicht berechnet', p.unbilled !== null && <Money cents={Math.abs(p.unbilled)} />]]} />
            <Facts items={[['Material', <Money cents={p.cost.material} />], ['Löhne', <Money cents={p.cost.wages} />], ['Übrige Einzelkosten', <Money cents={p.cost.other} />], ['Gemeinkosten', <Money cents={p.cost.overhead} />], ['Kosten bisher', <strong><Money cents={p.costTotal} /></strong>], ['Erwartetes Ergebnis', p.result !== null && <Money cents={p.result} signed />]]} />
          </div>
          {p.completion !== null && <div className="mt-4"><div className="flex justify-between text-sm text-muted mb-1.5"><span>{p.percentDone === null ? 'Fertig nach Kosten' : 'Fertig nach Ihrer Angabe'}</span><span>{percentText(p.completion)}</span></div><Progress value={p.completion / 100} tone={p.costTotal > p.estimate && p.estimate > 0 ? 'warn' : 'accent'} /></div>}
        </Card>

        <Card flush title="Zahlungsplan" actions={mayWrite && <Button onClick={() => setEditing('plan')}>{p.steps.length ? 'Plan ändern' : 'Plan anlegen'}</Button>}>
          <Table<Step>
            rows={p.steps} rowKey={(s) => s.id} empty={<Empty icon={ListChecks} title="Noch kein Zahlungsplan">Legen Sie fest, wann der Kunde welchen Teil der Auftragssumme zahlt.</Empty>}
            columns={[
              { key: 'text', label: 'Abschlag', sortable: false, render: (s) => <span className="block py-1.5">{s.text}<span className="block text-sm text-muted">{[percentText(s.percent), s.bill.doc1, s.dueDate && `fällig ${formatDate(s.dueDate)}`].filter(Boolean).join(', ')}</span></span> },
              { key: 'net', label: 'Netto', type: 'money', value: (s) => s.bill.net, total: true },
              { key: 'paid', label: 'Eingegangen', type: 'money', wide: true, value: (s) => s.bill.paid, render: (s) => <Money cents={s.bill.paid} blankZero />, total: true },
              { key: 'state', label: 'Stand', sortable: false, render: (s) => link(s.docId, <Badge tone={states[s.bill.state][0]}>{states[s.bill.state][1]}</Badge>) },
            ]}
          />
          {p.steps.some((s) => s.bill.state === 'missing') && <p className="px-4 py-3 text-muted">„Nicht gebucht“: Die Rechnungsnummer aus dem Plan gibt es auf dem Kundenkonto nicht.</p>}
        </Card>

        {p.taxMonths.length > 0 && !p.reverse && (
          <Card title="Umsatzsteuer auf Abschläge">
            <p className="text-muted mb-2">Sie entsteht in dem Monat, in dem das Geld kommt (§ 13 Abs. 1 Nr. 1 a UStG).</p>
            <Facts items={p.taxMonths.map((m) => [formatMonth(m.month), <span><Money cents={m.tax} /> <span className="text-muted">aus {formatEuro(m.paid)}</span></span>])} />
          </Card>
        )}

        <Card flush title="Nachträge" actions={mayWrite && <Button onClick={() => setEditing('supplement')}>Nachtrag anlegen</Button>}>
          <Table<Supplement>
            rows={p.supplements} rowKey={(s) => s.id} onRow={mayWrite ? setEditing : undefined} empty={<p className="px-4 py-6 text-muted text-center">Keine Nachträge.</p>}
            columns={[{ key: 'text', label: 'Leistung' }, { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'agreedOn', label: 'Stand', render: (s) => (s.agreedOn ? <Badge tone="good">Beauftragt</Badge> : <Badge tone="warn">Angeboten</Badge>) }, { key: 'amount', label: 'Netto', type: 'money', total: true }]}
          />
        </Card>

        {p.acceptedOn && <FinalCheck p={p} number={p.final?.docId ? link(p.final.docId, p.final.doc1 ?? 'Entwurf') : p.final?.doc1} />}
        {p.note && <Card title="Notiz"><p className="whitespace-pre-line">{p.note}</p></Card>}
      </div>
      {editing === 'project' && <ProjectForm project={p} onClose={() => setEditing(null)} />}
      {editing === 'plan' && <PlanForm project={p} onClose={() => setEditing(null)} />}
      {editing && typeof editing === 'object' && <SupplementForm projectId={p.id} row={editing} onClose={() => setEditing(null)} />}
      {editing === 'supplement' && <SupplementForm projectId={p.id} row={null} onClose={() => setEditing(null)} />}
    </Sheet>
  )
}

function FinalCheck({ p, number }: { p: Project; number: React.ReactNode }) {
  const c = p.check
  return (
    <Card title="Schlussrechnung">
      <Facts items={[['Abnahme', formatDate(p.acceptedOn!)], ['Rechnung', number], ['Leistung netto', <Money cents={c.net} />], ['Umsatzsteuer', <Money cents={c.tax} blankZero />], ['Erhaltene Abschläge netto', c.deductedNet > 0 && <Money cents={-c.deductedNet} />], ['Steuer darauf', c.deductedTax > 0 && <Money cents={-c.deductedTax} />], ['Rest vom Kunden', <strong><Money cents={c.rest} /></strong>]]} />
      <p className="text-muted mt-3">Die Rechnung zeigt die ganze Leistung und zieht jeden erhaltenen Abschlag mit seiner Steuer ab. Fehlt der Abzug, schulden Sie die Steuer doppelt (§ 14 Abs. 5 Satz 2 UStG).</p>
      {c.unpaid.length > 0 && <Callout tone="warn" title={`Noch offen: ${c.unpaid.join(', ')}`}>Unbezahlte Abschläge zieht die Schlussrechnung nicht ab. Stornieren Sie die Abschlagsrechnung, damit der Kunde nicht zweimal aufgefordert wird.</Callout>}
    </Card>
  )
}

function SupplementForm({ projectId, row, onClose }: { projectId: number; row: Supplement | null; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ text: row?.text ?? '', date: row?.date ?? (today() as string | null), amount: row?.amount ?? (null as number | null), agreedOn: row?.agreedOn ?? (null as string | null) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.buildSaveSupplement.useMutation({ success: 'Nachtrag gespeichert', onSuccess: onClose })
  const remove = api.industry.buildRemoveSupplement.useMutation({ success: 'Nachtrag gelöscht', onSuccess: onClose })
  return (
    <Dialog open title={row ? 'Nachtrag ändern' : 'Nachtrag anlegen'} onClose={onClose} footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="supplement" busy={save.isPending}>Speichern</Button></>}>
      <Form id="supplement" onSubmit={() => save.mutate({ clientId, id: row?.id, projectId, text: form.text, date: form.date ?? today(), amount: form.amount ?? 0, agreedOn: form.agreedOn })}>
        <Field label="Leistung"><TextInput value={form.text} onChange={(text) => set({ text })} autoFocus /></Field>
        <Fields>
          <Field label="Betrag ohne Umsatzsteuer" className="mt-3.5"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Angeboten am" className="mt-3.5"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        </Fields>
        <div className="mt-3"><Checkbox checked={form.agreedOn !== null} onChange={(on) => set({ agreedOn: on ? today() : null })} label="Vom Kunden beauftragt" /></div>
        {form.agreedOn !== null && <Field label="Beauftragt am" className="mt-2 max-w-60"><DateInput value={form.agreedOn} onChange={(agreedOn) => set({ agreedOn })} /></Field>}
        <p className="text-muted mt-2">Erst ein beauftragter Nachtrag zählt zur Auftragssumme.</p>
      </Form>
    </Dialog>
  )
}
