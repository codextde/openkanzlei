import { type ReactNode, useState } from 'react'
import { FileText, Plus, Trash2 } from 'lucide-react'
import { addDays, addMonths, endOfMonth, formatDate, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Select, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'
import { file, nextMonth } from './parts.tsx'
import type { FormProps } from './recordFields.tsx'

const empty = { credit: 0, health: 0, unemployment: 0, pension: 0 }

/** Wertguthaben: pay saved for a paid leave (§ 7b SGB IV). */
export function TimeCreditFields({ r, set, disabled, from }: FormProps) {
  const c = r.timeCredit
  if (!c) return !disabled && r.kind !== 'official' && !r.partialRetirement ? <div><Button icon={Plus} onClick={() => set({ timeCredit: { start: `${(from ?? today()).slice(0, 7)}-01`, saving: 0, leave: null, end: null, pay: 0, carried: null, security: null, shown: null } })}>Wertguthaben</Button></div> : null
  const change = (patch: Partial<typeof c>) => set({ timeCredit: { ...c, ...patch } })
  const amount = (key: keyof typeof empty, label: string) => <Field label={label}><MoneyInput value={c.carried![key]} onChange={(v) => change({ carried: { ...c.carried!, [key]: v ?? 0 } })} disabled={disabled} /></Field>
  return (
    <Card title="Wertguthaben" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ timeCredit: null })}>Entfernen</Button>}>
      <p className="mb-3 text-sm text-muted">Angespartes Entgelt für eine bezahlte Freistellung. Steuer und Beiträge fallen erst bei der Auszahlung an. Einmalzahlungen sparen Sie mit der Lohnart 6061 an, einzelne freie Tage zahlen Sie mit 6062.</p>
      <Fields columns={3}>
        <Field label="Vereinbart ab"><DateInput value={c.start} onChange={(start) => start && change({ start })} disabled={disabled} /></Field>
        <Field label="Einstellung im Monat" hint="Vom Grundentgelt"><MoneyInput value={c.saving} onChange={(v) => change({ saving: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Freistellung ab" hint="Ganze Monate"><DateInput value={c.leave} onChange={(leave) => change({ leave, end: leave && (!c.end || c.end < leave) ? addDays(addMonths(leave, 3), -1) : c.end })} disabled={disabled} /></Field>
        {c.leave && <Field label="Freistellung bis"><DateInput value={c.end} onChange={(end) => change({ end })} disabled={disabled} /></Field>}
        {c.leave && <Field label="Entgelt in der Freistellung" hint="Im Monat, 70 bis 130 % vom Durchschnitt der letzten zwölf Monate"><MoneyInput value={c.pay} onChange={(v) => change({ pay: v ?? 0 })} disabled={disabled} /></Field>}
        <Field label="Sicherung gegen Insolvenz" hint="Zum Beispiel Treuhandkonto, § 7e SGB IV"><TextInput value={c.security} onChange={(v) => change({ security: v || null })} /></Field>
        <Field label="Stand zuletzt mitgeteilt" hint="Einmal im Jahr, § 7d SGB IV"><DateInput value={c.shown} onChange={(shown) => change({ shown })} disabled={disabled} /></Field>
      </Fields>
      <div className="mt-3 max-w-[640px]"><Switch checked={c.carried !== null} disabled={disabled} onChange={(on) => change({ carried: on ? empty : null })} label="Guthaben aus einem anderen Lohnprogramm" hint="Stand vor dem ersten Monat, der hier abgerechnet wird" /></div>
      {c.carried && <div className="mt-3"><Fields columns={4}>{amount('credit', 'Guthaben')}{amount('health', 'SV-Luft Kranken, Pflege')}{amount('unemployment', 'SV-Luft Arbeitslosen')}{amount('pension', 'SV-Luft Rente')}</Fields></div>}
    </Card>
  )
}

type Row = Out<'payroll', 'credits'>[number]
const phases = { work: 'Ansparen', leave: 'Freistellung' } as const

export function TimeCreditReport({ month }: { month: string }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const [paying, setPaying] = useState<Row | null>(null)
  const { data } = api.payroll.credits.use({ clientId: client.id, month })
  if (!data) return <Spinner />
  const unsecured = data.filter((r) => r.unsecured)
  const due = data.filter((r) => r.credit > 0 && r.statementDue <= endOfMonth(`${month}-01`))
  return (
    <>
      {(unsecured.length > 0 || due.length > 0) && (
        <Callout tone="warn" title="Pflichten aus der Vereinbarung">
          {unsecured.length > 0 && <p>{`Ohne Sicherung gegen Insolvenz: ${unsecured.map((r) => r.name).join('; ')}. Ab einem Guthaben über der monatlichen Bezugsgröße ist sie Pflicht (§ 7e SGB IV).`}</p>}
          {due.length > 0 && <p>{`Stand in Textform mitteilen: ${due.map((r) => `${r.name} (${formatDate(r.statementDue)})`).join('; ')}.`}</p>}
        </Callout>
      )}
      <Card title={`Wertguthaben, Stand ${formatMonth(month)}`} flush>
        <Table rows={data} rowKey={(r) => r.id} empty={<Empty title="Keine Wertguthaben">Sie tragen die Vereinbarung beim Mitarbeiter unter „Vertrag“ ein.</Empty>} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{r.agreement.leave ? `frei ab ${formatDate(r.agreement.leave)}` : `seit ${formatDate(r.agreement.start)}`}</div></> },
          { key: 'phase', label: 'Phase', width: 130, wide: true, render: (r) => <Badge>{r.phase ? phases[r.phase] : 'beendet'}</Badge> },
          { key: 'credit', label: 'Guthaben', type: 'money', width: 130, total: true }, { key: 'employer', label: 'Anteil Arbeitgeber', type: 'money', width: 150, total: true, wide: true },
          { key: 'x', label: '', width: 190, sortable: false, render: (r) => <div className="flex justify-end gap-1"><Button size="sm" icon={FileText} href={file(client.id, `time-credit/${r.id}?month=${month}`)}>Konto</Button>{mayWrite && r.credit > 0 && <Button size="sm" onClick={() => setPaying(r)}>Auszahlen</Button>}</div> },
        ]} />
      </Card>
      {paying && <PayDialog row={paying} month={nextMonth(paying.last ?? month)} onClose={() => setPaying(null)} />}
    </>
  )
}

function PayDialog({ row, month: first, onClose }: { row: Row; month: string; onClose: () => void }) {
  const client = useClient()
  const [month, setMonth] = useState(first)
  const [amount, setAmount] = useState<number | null>(row.credit)
  const save = api.payroll.payCredit.useMutation({ success: `Kommt mit der Abrechnung für ${formatMonth(month)}`, onSuccess: onClose })
  const base = (room: number): ReactNode => <Money cents={Math.min(amount ?? 0, room)} euro />
  return (
    <Dialog open onClose={onClose} title="Wertguthaben auszahlen" hint={row.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="credit-pay" busy={save.isPending} disabled={!amount}>Auszahlen</Button></>}>
      <Form id="credit-pay" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: row.id, month, amount: amount ?? 0 })}>
        <p className="text-muted">Für Guthaben, das nicht mehr für eine Freistellung verwendet wird, etwa beim Ende der Beschäftigung (Störfall). Endet sie, tragen Sie den Austritt beim Mitarbeiter ein.</p>
        <Fields>
          <Field label="Monat der Abrechnung"><Select value={month} onChange={setMonth} options={[0, 1, 2].map((n) => addMonths(`${first}-01`, n).slice(0, 7)).map((value) => ({ value, label: formatMonth(value) }))} /></Field>
          <Field label="Auszahlung brutto" hint={`Guthaben bis ${formatMonth(row.last ?? first)}`}><MoneyInput value={amount} onChange={setAmount} /></Field>
        </Fields>
        <Facts items={[['Beitragspflichtig zur Kranken- und Pflegeversicherung, höchstens', base(row.room.health)], ['Zur Arbeitslosenversicherung, höchstens', base(row.room.unemployment)], ['Zur Rentenversicherung, höchstens', base(row.room.pension)]]} />
      </Form>
    </Dialog>
  )
}
