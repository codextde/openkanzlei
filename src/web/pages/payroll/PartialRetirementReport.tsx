import { useState } from 'react'
import { FileText } from 'lucide-react'
import { endOfMonth, formatDate, formatMonth } from '~/core/dates.ts'
import { endReasons } from '~/core/payroll/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Output, Select, Spinner, Table } from '../../kit/index.ts'
import { file, nextMonth } from './parts.tsx'

type Row = Out<'payroll', 'retirements'>[number]
type Reason = keyof typeof endReasons

/** Credit accounts and the provision for the annual accounts. */
export function PartialRetirementReport({ month }: { month: string }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const [ending, setEnding] = useState<Row | null>(null)
  const { data } = api.payroll.retirements.use({ clientId: client.id, month })
  if (!data) return <Spinner />
  const unsecured = data.filter((r) => r.unsecured)
  const due = data.filter((r) => r.proofDue && r.proofDue <= endOfMonth(`${month}-01`))
  const provided = data.filter((r) => r.provision.earned > 0)
  return (
    <>
      {(unsecured.length > 0 || due.length > 0) && (
        <Callout tone="warn" title="Sicherung des Wertguthabens">
          {unsecured.length > 0 && <p>{`Ohne Sicherung gegen Insolvenz: ${unsecured.map((r) => r.name).join('; ')}. Sie ist mit der ersten Gutschrift Pflicht. Rückstellungen und Bürgschaften im Konzern genügen nicht (§ 8a AltTZG).`}</p>}
          {due.length > 0 && <p>{`Nachweis in Textform fällig: ${due.map((r) => `${r.name} (${formatDate(r.proofDue)})`).join('; ')}.`}</p>}
        </Callout>
      )}
      <Card title={`Altersteilzeit, Stand ${formatMonth(month)}`} flush>
        <Table rows={data} rowKey={(r) => r.id} empty={<Empty title="Keine Altersteilzeit">Sie tragen die Vereinbarung beim Mitarbeiter unter „Vertrag“ ein.</Empty>} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{formatDate(r.agreement.start)} bis {formatDate(r.agreement.end)}{r.agreement.leave && `, frei ab ${formatDate(r.agreement.leave)}`}</div></> },
          { key: 'phase', label: 'Phase', width: 150, render: (r) => <Badge>{r.phase}</Badge> }, { key: 'credit', label: 'Wertguthaben', type: 'money', width: 150, total: true, render: (r) => <><Money cents={r.credit} />{r.last && r.last !== month && <div className="text-sm text-muted">bis {formatMonth(r.last)}</div>}</> }, { key: 'share', label: 'Beiträge darauf', type: 'money', width: 130, total: true, wide: true },
          { key: 'x', label: '', width: 190, sortable: false, render: (r) => r.agreement.model === 'block' && <div className="flex justify-end gap-1"><Button size="sm" icon={FileText} href={file(client.id, `retirement/${r.id}?month=${month}`)}>Konto</Button>{mayWrite && r.credit > 0 && <Button size="sm" look="quiet" onClick={() => setEnding(r)}>Störfall</Button>}</div> },
        ]} />
      </Card>
      {provided.length > 0 && (
        <Card title={`Rückstellung Ende ${formatMonth(month)}`} flush actions={<Output size="sm" files={[{ label: 'PDF', href: file(client.id, `retirement-provision?month=${month}`) }, { label: 'Excel', href: file(client.id, `retirement-provision?month=${month}&format=xlsx`) }]} />}>
          <Table rows={provided} rowKey={(r) => r.id} columns={[
            { key: 'name', label: 'Mitarbeiter' }, { key: 'monthly', label: 'Aufwand im Monat', type: 'money', width: 140, wide: true }, { key: 'months', label: 'Monate', type: 'number', width: 80, wide: true, value: (r) => r.provision.months }, { key: 'earned', label: 'Erdient', type: 'money', width: 130, value: (r) => r.provision.earned, total: true, wide: true },
            { key: 'factor', label: 'Faktor', type: 'number', width: 70, value: (r) => r.provision.factor, wide: true }, { key: 'tax', label: 'Steuerbilanz', type: 'money', width: 130, value: (r) => r.provision.tax, total: true }, { key: 'commercial', label: 'Handelsbilanz', type: 'money', width: 130, value: (r) => r.provision.commercial, total: true },
          ]} />
          <p className="px-4 py-3 text-sm text-muted">Steuerbilanz nach dem Pauschalwert des BMF-Schreibens vom 28.03.2007, Handelsbilanz abgezinst ohne Sterblichkeit und Steigerung der Entgelte. Gebucht wird von Hand beim Jahresabschluss.</p>
        </Card>
      )}
      {ending && <EndDialog row={ending} month={nextMonth(ending.last ?? month)} onClose={() => setEnding(null)} />}
    </>
  )
}

/** Störfall: the credit is paid out with the last month of the employment. */
function EndDialog({ row, month, onClose }: { row: Row; month: string; onClose: () => void }) {
  const client = useClient()
  const [end, setEnd] = useState<string | null>(endOfMonth(`${month}-01`))
  const [reason, setReason] = useState<Reason>('agreement')
  const [amount, setAmount] = useState<number | null>(null)
  const { data, error } = api.payroll.retirementEnd.use(end ? { clientId: client.id, employeeId: row.id, end } : false, { keepPrevious: false })
  const save = api.payroll.endRetirement.useMutation({ success: (r) => `Kommt mit der Abrechnung für ${formatMonth(r.month)}`, onSuccess: onClose })
  const paid = amount ?? data?.credit ?? 0
  const base = (room: number) => <Money cents={Math.min(paid, room)} euro />
  return (
    <Dialog open onClose={onClose} title="Altersteilzeit vorzeitig beenden" hint={row.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="retirement-end" busy={save.isPending} disabled={!data || paid <= 0}>Austritt und Auszahlung eintragen</Button></>}>
      <Form id="retirement-end" className="flex flex-col gap-4" onSubmit={() => end && save.mutate({ clientId: client.id, employeeId: row.id, end, reason, amount })}>
        <p className="text-muted">Endet das Arbeitsverhältnis vor der Freistellung oder in ihr, wird das erarbeitete Guthaben ausgezahlt und verbeitragt. Ob gezahlte Aufstockungen angerechnet werden, steht in der Vereinbarung oder im Tarifvertrag.</p>
        <Fields>
          <Field label="Letzter Tag der Beschäftigung" hint={`Vereinbart war der ${formatDate(row.agreement.end)}`} error={error?.message}><DateInput value={end} onChange={setEnd} /></Field>
          <Field label="Grund"><Select value={reason} onChange={setReason} options={endReasons} /></Field>
          <Field label="Auszahlung brutto" hint={data && `Wertguthaben bis ${formatMonth(data.month)}`}><MoneyInput value={paid} onChange={setAmount} /></Field>
        </Fields>
        {data && <Facts items={[['Beitragspflichtig zur Kranken- und Pflegeversicherung', base(data.room.health)], ['Zur Arbeitslosenversicherung', base(data.room.unemployment)], ['Zur Rentenversicherung', base(data.room.pension)]]} />}
      </Form>
    </Dialog>
  )
}
