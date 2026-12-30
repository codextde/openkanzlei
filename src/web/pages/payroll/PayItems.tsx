import { type ReactNode, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate, monthNames } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { claimKinds, planKinds } from '~/core/payroll/kinds.ts'
import { dailyRates, units } from '~/core/payroll/wagetypes.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, confirm, CostInput, DateInput, Dialog, Field, Fields, Form, Money, MoneyInput, NumberInput, Select, Table, TextArea, TextInput } from '../../kit/index.ts'
import { useDebtorStatements } from './DebtorStatement.tsx'
import { type Person, span, useMonth, WageTypeInput } from './parts.tsx'

type Kind = 'recurring' | 'plans' | 'claims' | 'loans'
const names: Record<Kind, string> = { recurring: 'Fester Bezug', plans: 'Vorsorge', claims: 'Pfändung oder Abtretung', loans: 'Darlehen' }

/** What a person gets or loses every month beside the basic pay. */
export function PayItems({ person: p, mayWrite }: { person: Person; mayWrite: boolean }) {
  const client = useClient()
  const [edit, setEdit] = useState<{ kind: Kind; id: number | null } | null>(null)
  const types = api.payroll.wageTypes.use({ clientId: client.id }).data
  const typeName = (nr: string) => types?.find((w) => w.nr === nr)?.name ?? nr
  const done = { success: 'Gelöscht' }
  const removers = { recurring: api.payroll.removeRecurring.useMutation(done), plans: api.payroll.removePlan.useMutation(done), claims: api.payroll.removeClaim.useMutation(done), loans: api.payroll.removeLoan.useMutation(done) }
  const tools = (kind: Kind) => ({
    key: 'tools', label: '', width: 84,
    render: (row: { id: number }): ReactNode => mayWrite && (
      <div className="flex justify-end">
        <Button size="sm" look="quiet" icon={Pencil} aria-label="Ändern" onClick={() => setEdit({ kind, id: row.id })} />
        <Button size="sm" look="quiet" icon={Trash2} aria-label="Löschen" onClick={() => void confirm({ title: `${names[kind]} löschen`, text: 'Schon abgerechnete Monate werden nachgerechnet. Soll der Eintrag nur auslaufen, tragen Sie ein Ende ein.', action: 'Löschen', danger: true }).then((ok) => ok && removers[kind].mutate({ clientId: client.id, id: row.id }))} />
      </div>
    ),
  })
  const add = (kind: Kind, label: string) => mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit({ kind, id: null })}>{label}</Button>
  const empty = (text: string) => <p className="px-4 pb-4 text-muted">{text}</p>
  const statements = useDebtorStatements(p.id)
  return (
    <div className="flex flex-col gap-4">
      <Card title="Feste Bezüge" flush actions={add('recurring', 'Hinzufügen')}>
        <Table rows={p.recurring} rowKey={(r) => r.id} empty={empty('Zulagen, Weihnachtsgeld oder Zuschüsse, die sich wiederholen.')} columns={[
          { key: 'nr', label: 'Lohnart', render: (r) => <><div>{r.nr} {typeName(r.nr)}</div>{r.text && <div className="text-sm text-muted">{r.text}</div>}</> },
          { key: 'months', label: 'Wann', render: (r) => <><div>{r.months ? r.months.split(',').map((m) => monthNames[Number(m) - 1]).join(', ') : 'jeden Monat'}</div><div className="text-sm text-muted">{span(r.start, r.end)}</div></> },
          { key: 'amount', label: 'Betrag', width: 130, type: 'money', render: (r) => (r.amount !== null ? <Money cents={r.amount} /> : `${r.quantity?.toLocaleString('de-DE')} ×${r.rate ? ` ${formatEuro(r.rate)}` : ''}`) }, tools('recurring'),
        ]} />
      </Card>
      <Card title="Betriebliche Altersversorgung und vermögenswirksame Leistungen" flush actions={add('plans', 'Hinzufügen')}>
        <Table rows={p.plans} rowKey={(r) => r.id} empty={empty('Entgeltumwandlung, Zuschuss des Arbeitgebers, VWL.')} columns={[
          { key: 'provider', label: 'Anbieter', render: (r) => <><div>{r.provider}</div><div className="text-sm text-muted">{[planKinds[r.kind], r.fromOnce && 'aus Einmalzahlung', r.taxed && 'mit Riester-Förderung', r.contract, span(r.start, r.end)].filter(Boolean).join(', ')}</div></> },
          { key: 'employee', label: 'Mitarbeiter', type: 'money', width: 120 }, { key: 'employer', label: 'Arbeitgeber', type: 'money', width: 120 }, tools('plans'),
        ]} />
      </Card>
      <Card title="Pfändungen und Abtretungen" flush actions={add('claims', 'Hinzufügen')}>
        <Table rows={p.claims} rowKey={(r) => r.id} empty={empty('Der pfändbare Betrag wird jeden Monat nach der Tabelle zu § 850c ZPO berechnet, bei mehreren Gläubigern nach dem Tag der Zustellung.')} columns={[
          { key: 'creditor', label: 'Gläubiger', render: (r) => <><div>{r.creditor}</div><div className="text-sm text-muted">{[claimKinds[r.kind], r.reference, `zugestellt ${formatDate(r.served)}`, r.dependants ? `${r.dependants} Unterhaltsberechtigte` : ''].filter(Boolean).join(', ')}</div></> },
          { key: 'total', label: 'Forderung', type: 'money', width: 130, render: (r) => (r.total === null ? 'laufend' : <Money cents={r.total} />) }, statements.column, tools('claims'),
        ]} />
      </Card>
      <Card title="Darlehen und Vorschüsse" flush actions={add('loans', 'Hinzufügen')}>
        <Table rows={p.loans} rowKey={(r) => r.id} empty={empty('Die Rate wird vom Netto einbehalten, bis das Darlehen getilgt ist.')} columns={[
          { key: 'text', label: 'Bezeichnung', render: (r) => <><div>{r.text}</div><div className="text-sm text-muted">{span(r.start, null)}</div></> }, { key: 'amount', label: 'Betrag', type: 'money', width: 120 }, { key: 'rate', label: 'Rate', type: 'money', width: 120 }, tools('loans'),
        ]} />
      </Card>
      {edit?.kind === 'recurring' && <RecurringForm person={p} id={edit.id} onClose={() => setEdit(null)} />}
      {edit?.kind === 'plans' && <PlanForm person={p} id={edit.id} onClose={() => setEdit(null)} />}
      {statements.dialog}
      {edit?.kind === 'claims' && <ClaimForm person={p} id={edit.id} onClose={() => setEdit(null)} />}
      {edit?.kind === 'loans' && <LoanForm person={p} id={edit.id} onClose={() => setEdit(null)} />}
    </div>
  )
}

interface FormProps {
  person: Person
  id: number | null
  onClose: () => void
}
const Frame = ({ kind, id, busy, onClose, onSave, children }: { kind: Kind; id: number | null; busy: boolean; onClose: () => void; onSave: () => void; children: ReactNode }) => (
  <Dialog open onClose={onClose} title={`${names[kind]} ${id ? 'ändern' : 'hinzufügen'}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pay-item" busy={busy}>Speichern</Button></>}>
    <Form id="pay-item" onSubmit={onSave} className="flex flex-col gap-4">{children}</Form>
  </Dialog>
)
const useStart = () => `${useMonth()}-01`

function RecurringForm({ person, id, onClose }: FormProps) {
  const client = useClient()
  const start = useStart()
  const types = api.payroll.wageTypes.use({ clientId: client.id }).data
  const known = person.recurring.find((r) => r.id === id)
  const [v, setV] = useState({ nr: known?.nr ?? '', quantity: known?.quantity ?? null, rate: known?.rate ?? null, amount: known?.amount ?? null, months: known?.months ?? null, cost: known?.cost ?? null, text: known?.text ?? null, start: known?.start ?? start, end: known?.end ?? null })
  const save = api.payroll.saveRecurring.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const w = types?.find((t) => t.nr === v.nr)
  const byAmount = !w || w.unit === 'amount'
  const months = v.months?.split(',').map(Number) ?? []
  return (
    <Frame kind="recurring" id={id} busy={save.isPending} onClose={onClose} onSave={() => save.mutate({ clientId: client.id, id: id ?? undefined, row: { employeeId: person.id, ...v } })}>
      <Field label="Lohnart"><WageTypeInput value={v.nr} onChange={(nr) => setV({ ...v, nr })} /></Field>
      <Fields>
        {byAmount ? <Field label="Betrag"><MoneyInput value={v.amount} onChange={(amount) => setV({ ...v, amount })} /></Field> : <><Field label={units[w.unit]} hint={dailyRates[w.nr] ? 'Leer: aus den Fehlzeiten' : undefined}><NumberInput value={v.quantity} onChange={(quantity) => setV({ ...v, quantity })} /></Field>{(!w.counted || dailyRates[w.nr]) && <Field label={dailyRates[w.nr] ?? 'Satz, wenn abweichend'}><MoneyInput value={v.rate} onChange={(rate) => setV({ ...v, rate })} /></Field>}</>}
        <Field label="Kostenstelle, wenn abweichend"><CostInput dimension={1} value={v.cost} onChange={(cost) => setV({ ...v, cost: cost || null })} /></Field>
        <Field label="Von"><DateInput value={v.start} onChange={(d) => d && setV({ ...v, start: d })} /></Field><Field label="Bis"><DateInput value={v.end} onChange={(end) => setV({ ...v, end })} /></Field>
      </Fields>
      <Field label="Monate" hint="Nichts gewählt heißt jeden Monat">
        <div className="grid grid-cols-6 gap-1">
          {monthNames.map((m, i) => {
            const on = months.includes(i + 1)
            const next = (on ? months.filter((x) => x !== i + 1) : [...months, i + 1]).sort((a, b) => a - b)
            return <button key={m} type="button" aria-pressed={on} onClick={() => setV({ ...v, months: next.length ? next.join(',') : null })} className={`h-8 rounded-md border text-sm ${on ? 'border-accent bg-accent-soft text-accent font-medium' : 'border-line-strong hover:bg-hover'}`}>{m.slice(0, 3)}</button>
          })}
        </div>
      </Field>
      <Field label="Text auf der Abrechnung"><TextInput value={v.text} onChange={(text) => setV({ ...v, text: text || null })} /></Field>
    </Frame>
  )
}

function PlanForm({ person, id, onClose }: FormProps) {
  const client = useClient()
  const start = useStart()
  const known = person.plans.find((r) => r.id === id)
  const [v, setV] = useState({ kind: known?.kind ?? ('insurance' as const), provider: known?.provider ?? '', contract: known?.contract ?? null, employee: known?.employee ?? 0, employer: known?.employer ?? 0, fromOnce: Boolean(known?.fromOnce), taxed: Boolean(known?.taxed), iban: known?.iban ?? null, start: known?.start ?? start, end: known?.end ?? null })
  const save = api.payroll.savePlan.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const isFund = ['insurance', 'fund', 'pension'].includes(v.kind)
  return (
    <Frame kind="plans" id={id} busy={save.isPending} onClose={onClose} onSave={() => save.mutate({ clientId: client.id, id: id ?? undefined, row: { employeeId: person.id, ...v, ...(isFund ? {} : { taxed: false }), ...(v.kind === 'promise' ? { employer: 0, iban: null } : {}) } })}>
      <Fields>
        <Field label="Art"><Select value={v.kind} onChange={(kind) => setV({ ...v, kind })} options={planKinds} /></Field><Field label={v.kind === 'promise' ? 'Bezeichnung' : 'Anbieter'}><TextInput value={v.provider} onChange={(provider) => setV({ ...v, provider })} /></Field>
        <Field label={v.kind === 'vwl' ? 'Anteil Mitarbeiter' : v.fromOnce ? 'Entgeltumwandlung' : 'Entgeltumwandlung im Monat'}><MoneyInput value={v.employee} onChange={(n) => setV({ ...v, employee: n ?? 0 })} /></Field>
        {v.kind !== 'promise' && <Field label="Anteil Arbeitgeber" hint={isFund && v.employee > 0 && v.employer < Math.round(v.employee * 0.15) ? `Vorgeschrieben sind 15 %: ${formatEuro(Math.round(v.employee * 0.15))}, höchstens die ersparten Beiträge (§ 1a Abs. 1a BetrAVG)` : undefined}><MoneyInput value={v.employer} onChange={(n) => setV({ ...v, employer: n ?? 0 })} /></Field>}
        {v.kind !== 'vwl' && v.employee > 0 && <Field label="Umgewandelt aus" hint={v.fromOnce ? 'Nur in Monaten mit einer Einmalzahlung, höchstens in ihrer Höhe' : undefined}><Select value={v.fromOnce ? 'once' : 'regular'} onChange={(from) => setV({ ...v, fromOnce: from === 'once' })} options={{ regular: 'laufendem Lohn', once: 'einer Einmalzahlung' }} /></Field>}
        {isFund && v.employee > 0 && <Field label="Förderung" hint={v.taxed ? 'Der Mitarbeiter verzichtet auf die Steuerfreiheit: Steuer und Beiträge auf die ganze Umwandlung (§ 3 Nr. 63 Satz 2 EStG)' : undefined}><Select value={v.taxed ? 'riester' : 'free'} onChange={(x) => setV({ ...v, taxed: x === 'riester' })} options={{ free: 'Steuerfrei nach § 3 Nr. 63 EStG', riester: 'Riester-Förderung' }} /></Field>}
        <Field label="Vertragsnummer"><TextInput value={v.contract} onChange={(t) => setV({ ...v, contract: t || null })} /></Field>{v.kind !== 'promise' && <Field label="IBAN des Anbieters"><TextInput value={v.iban} onChange={(t) => setV({ ...v, iban: t || null })} /></Field>}
        <Field label="Von"><DateInput value={v.start} onChange={(d) => d && setV({ ...v, start: d })} /></Field><Field label="Bis"><DateInput value={v.end} onChange={(end) => setV({ ...v, end })} /></Field>
      </Fields>
    </Frame>
  )
}

function ClaimForm({ person, id, onClose }: FormProps) {
  const client = useClient()
  const start = useStart()
  const known = person.claims.find((r) => r.id === id)
  const [v, setV] = useState({ kind: known?.kind ?? ('normal' as const), creditor: known?.creditor ?? '', reference: known?.reference ?? null, served: known?.served ?? start, total: known?.total ?? null, exempt: known?.exempt ?? null, monthly: known?.monthly ?? null, dependants: known?.dependants ?? 0, paidBefore: known?.paidBefore ?? 0, iban: known?.iban ?? null, start: known?.start ?? start, end: known?.end ?? null, notes: known?.notes ?? null })
  const save = api.payroll.saveClaim.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Frame kind="claims" id={id} busy={save.isPending} onClose={onClose} onSave={() => save.mutate({ clientId: client.id, id: id ?? undefined, row: { employeeId: person.id, ...v } })}>
      <Fields>
        <Field label="Art"><Select value={v.kind} onChange={(kind) => setV({ ...v, kind })} options={claimKinds} /></Field><Field label="Gläubiger"><TextInput value={v.creditor} onChange={(creditor) => setV({ ...v, creditor })} /></Field>
        <Field label="Aktenzeichen"><TextInput value={v.reference} onChange={(t) => setV({ ...v, reference: t || null })} /></Field><Field label="Zugestellt am" hint="Entscheidet über den Rang"><DateInput value={v.served} onChange={(d) => d && setV({ ...v, served: d })} /></Field>
        <Field label="Forderung" hint="Leer: laufende Verpflichtung ohne Ende"><MoneyInput value={v.total} onChange={(total) => setV({ ...v, total })} /></Field><Field label="Davon schon bezahlt"><MoneyInput value={v.paidBefore} onChange={(n) => setV({ ...v, paidBefore: n ?? 0 })} /></Field>
        {v.kind === 'support' ? (
          <><Field label="Unpfändbar laut Beschluss"><MoneyInput value={v.exempt} onChange={(exempt) => setV({ ...v, exempt })} /></Field><Field label="Laufender Unterhalt im Monat"><MoneyInput value={v.monthly} onChange={(monthly) => setV({ ...v, monthly })} /></Field></>
        ) : <Field label="Unterhaltsberechtigte Personen" hint="Mehr als 5 zählen nicht (§ 850c ZPO)"><NumberInput digits={0} min={0} max={5} value={v.dependants} onChange={(n) => setV({ ...v, dependants: n ?? 0 })} /></Field>}
        <Field label="IBAN des Gläubigers"><TextInput value={v.iban} onChange={(t) => setV({ ...v, iban: t || null })} /></Field>
        <Field label="Von"><DateInput value={v.start} onChange={(d) => d && setV({ ...v, start: d })} /></Field><Field label="Bis"><DateInput value={v.end} onChange={(end) => setV({ ...v, end })} /></Field>
      </Fields>
      <Field label="Notizen"><TextArea rows={2} value={v.notes} onChange={(t) => setV({ ...v, notes: t || null })} /></Field>
    </Frame>
  )
}

function LoanForm({ person, id, onClose }: FormProps) {
  const client = useClient()
  const start = useStart()
  const known = person.loans.find((r) => r.id === id)
  const [v, setV] = useState({ text: known?.text ?? 'Arbeitgeberdarlehen', amount: known?.amount ?? null, rate: known?.rate ?? null, paidBefore: known?.paidBefore ?? 0, start: known?.start ?? start })
  const save = api.payroll.saveLoan.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Frame kind="loans" id={id} busy={save.isPending} onClose={onClose} onSave={() => save.mutate({ clientId: client.id, id: id ?? undefined, row: { employeeId: person.id, ...v, amount: v.amount ?? 0, rate: v.rate ?? 0 } })}>
      <Fields>
        <Field label="Bezeichnung"><TextInput value={v.text} onChange={(text) => setV({ ...v, text })} /></Field><Field label="Erste Rate ab"><DateInput value={v.start} onChange={(d) => d && setV({ ...v, start: d })} /></Field>
        <Field label="Betrag"><MoneyInput value={v.amount} onChange={(amount) => setV({ ...v, amount })} /></Field><Field label="Rate im Monat"><MoneyInput value={v.rate} onChange={(rate) => setV({ ...v, rate })} /></Field>
        <Field label="Davon schon getilgt"><MoneyInput value={v.paidBefore} onChange={(n) => setV({ ...v, paidBefore: n ?? 0 })} /></Field>
      </Fields>
    </Frame>
  )
}
