import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Button, Callout, Card, Empty, Field, Sheet, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Export, FormDialog, ProductInput, type TownScope } from './shared.tsx'
import { type ShownRow, StatementTable } from './StatementTable.tsx'

type Kind = 'result' | 'finance' | 'balance'
/** Column names for the screen; the file keeps the ones of the official form. */
export const reportHeads = (year: number) => [`Ist ${year - 1}`, `Ansatz ${year}`, 'davon übertragen', `Ist ${year}`, 'Abweichung', `Übertrag ${year + 1}`]
/** Result or finance statement of the whole municipality, an area or one product, against the plan. */
export function Report({ kind, ...scope }: TownScope & { kind: 'result' | 'finance' }) {
  const { clientId, year, to, info } = scope
  const [product, setProduct] = useState('')
  const [row, setRow] = useState<ShownRow | null>(null)
  const known = !product || info.products.some((p) => p.nr === product || p.area === product)
  const { data } = api.public.report.use(known ? { clientId, year, kind, product, to } : false)
  return (
    <>
      <Toolbar>
        <div className="w-72 max-w-full"><ProductInput info={info} value={product} onChange={setProduct} areas /></div>
        {product && <Button look="quiet" onClick={() => setProduct('')}>Ganze Gemeinde</Button>}
        <Spacer />
        <Export kind={kind} params={{ product: known ? product : '', to }} />
      </Toolbar>
      {kind === 'finance' && !product && <Unclear {...scope} />}
      {data ? <StatementTable heads={reportHeads(year)} rows={data.rows} notes={data.notes} strong={3} narrow={[3]} onRow={(r) => r.kind !== 'sum' && setRow(r)} /> : <Spinner />}
      {row && <RowSheet clientId={clientId} year={year} to={to} kind={kind} product={product} nr={row.nr} label={row.label} onClose={() => setRow(null)} />}
    </>
  )
}

/** Accounts behind one row. */
export function RowSheet({ clientId, year, to, kind, product = '', nr, label, onClose }: { clientId: number; year: number; to: string; kind: Kind; product?: string; nr: string; label: string; onClose: () => void }) {
  const { data } = api.public.rowAccounts.use({ clientId, year, kind, nr, product, to })
  return (
    <Sheet open title={label} hint={kind === 'balance' ? 'Konten in diesem Posten' : 'Konten in dieser Zeile'} onClose={onClose}>
      <Card flush>
        <Table
          rows={data} rowKey={(a) => a.account}
          columns={[{ key: 'account', label: 'Konto', render: (a) => <span><span className="tabular-nums text-muted mr-2">{a.account}</span>{a.name}</span> }, ...(kind === 'balance' ? [] : [{ key: 'plan', label: 'Ansatz', type: 'money' as const, total: true, wide: true }]), { key: 'amount', label: kind === 'balance' ? 'Bestand' : 'Ist', type: 'money', total: true }]}
          empty={<Empty title="Keine Konten">Hier ist noch nichts gebucht oder geplant.</Empty>}
        />
      </Card>
    </Sheet>
  )
}

type Flow = Out<'public', 'unclearFlows'>[number]
/** Payments that were booked without telling what they were for. */
function Unclear({ clientId, year, info }: TownScope) {
  const { data } = api.public.unclearFlows.use({ clientId, year })
  const [flow, setFlow] = useState<Flow | null>(null)
  const [account, setAccount] = useState('')
  const mayWrite = useCan('rewe:write')
  const assign = api.public.assignFlow.useMutation({ success: 'Zugeordnet', onSuccess: () => setFlow(null) })
  if (!data?.length) return null
  return (
    <>
      <Callout tone="warn" title={`${data.length} ${data.length === 1 ? 'Zahlung hat' : 'Zahlungen haben'} noch keinen Platz in der Finanzrechnung`}>Aus dem Gegenkonto geht nicht hervor, wofür das Geld geflossen ist. Bitte ordnen Sie zu.</Callout>
      <Card flush>
        <Table<Flow> rows={data} rowKey={(f) => f.id} height={300} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'text', label: 'Text' }, { key: 'against', label: 'Gegenkonto', wide: true }, { key: 'amount', label: 'Betrag', type: 'money', value: (f) => (f.direction === 'in' ? f.amount : -f.amount), render: (f) => formatEuro(f.direction === 'in' ? f.amount : -f.amount) }, { key: 'x', label: '', width: 110, sortable: false, render: (f) => mayWrite && <Button size="sm" onClick={() => { setAccount(''); setFlow(f) }}>Zuordnen</Button> }]} />
      </Card>
      {flow && (
        <FormDialog size="sm" title="Zahlung zuordnen" hint={`${flow.text}, ${formatEuro(flow.amount)}`} action="Zuordnen" busy={assign.isPending} disabled={!account} onClose={() => setFlow(null)} onSubmit={() => assign.mutate({ clientId, entryId: flow.id, account })}>
          <Field label="Konto der Finanzrechnung" hint={`${flow.direction === 'in' ? 'Einzahlungskonten' : 'Auszahlungskonten'} beginnen mit ${info.classes[flow.direction === 'in' ? 'receipt' : 'payment'].join(' oder ')}`}><AccountInput value={account} onChange={setAccount} /></Field>
        </FormDialog>
      )}
    </>
  )
}
