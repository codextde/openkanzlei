import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { isBenefit } from '~/core/payroll/requestKinds.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Dialog, Table } from '../../kit/index.ts'
import type { RequestRow } from './RequestsTab.tsx'

/** Certificates that are out and would say something else today. Nothing goes out before somebody decides. */
export function ChangedRequests({ rows, period, onNew }: { rows: RequestRow[]; period: (r: RequestRow) => string; onNew: (id: number) => void }) {
  const mayWrite = useCan('lohn:write')
  const [row, setRow] = useState<RequestRow | null>(null)
  if (!rows.length) return null
  return (
    <Card flush title="Geändert seit der Abgabe">
      <Table rows={rows} rowKey={(r) => r.id} columns={[
        { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{r.title}, {period(r)}</div></> },
        { key: 'facts', label: 'Heute stünde dort', sortable: false, wide: true, render: (r) => <><div>{r.changed!.facts[0]}</div>{r.changed!.facts.length > 1 && <div className="text-sm text-muted">und {r.changed!.facts.length - 1} weitere</div>}</> },
        { key: 'x', label: '', width: 130, sortable: false, render: (r) => mayWrite && <Button size="sm" onClick={() => setRow(r)}>Entscheiden</Button> },
      ]} />
      {row && <ChangedDialog row={row} period={period(row)} onClose={() => setRow(null)} onNew={(id) => (setRow(null), onNew(id))} />}
    </Card>
  )
}

function ChangedDialog({ row, period, onClose, onNew }: { row: RequestRow; period: string; onClose: () => void; onNew: (id: number) => void }) {
  const client = useClient()
  const where = { clientId: client.id, id: row.id }
  const correct = api.payroll.correctRequest.useMutation({ success: 'Angelegt', onSuccess: onNew })
  const cancel = api.payroll.cancelRequest.useMutation({ success: 'Storniert', onSuccess: onClose })
  const keep = api.payroll.keepRequest.useMutation({ success: 'Bleibt, wie sie ist', onSuccess: onClose })
  const { facts, gone } = row.changed!
  const busy = correct.isPending || cancel.isPending || keep.isPending
  const benefit = isBenefit(row.kind)
  return (
    <Dialog open onClose={onClose} title={row.title} hint={`${row.name}, ${period}, abgegeben am ${formatDate(row.submittedAt)}`} footer={<>
      <Button busy={busy} onClick={() => keep.mutate(where)}>So lassen</Button>
      {gone && benefit ? <Button look="primary" busy={busy} onClick={() => cancel.mutate({ ...where, cause: null, elsewhere: !row.sent })}>Stornieren</Button> : <Button look="primary" busy={busy} onClick={() => correct.mutate(where)}>{benefit ? 'Stornieren und neu ausstellen' : 'Neu ausstellen'}</Button>}
    </>}>
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col gap-1">{facts.map((f) => <li key={f}>{f}</li>)}</ul>
        {benefit && facts.every((f) => f.startsWith('Netto')) && <Callout>Liegt es nur an einer rückwirkend geänderten Steuerklasse, bleibt die Bescheinigung, wie sie ist.</Callout>}
        <p className="text-muted">{!benefit ? 'Eine Bescheinigung für die Agentur für Arbeit wird nicht storniert. Die neue ersetzt die frühere.' : gone ? 'Die Bescheinigung war nicht nötig. Die Stornierung steht danach unter „Dateien“.' : 'Die Stornierung und die neue Bescheinigung stehen danach unter „Dateien“ und gehen erst hinaus, wenn Sie sie senden.'}{benefit && !row.sent && ' Diese hier wurde im SV-Meldeportal eingegeben: Bitte auch dort stornieren.'}</p>
      </div>
    </Dialog>
  )
}

/** Typed into the SV-Meldeportal: it is withdrawn there, here it is only noted. */
export function NotedDialog({ row, period, onClose, onDone }: { row: RequestRow; period: string; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const cancel = api.payroll.cancelRequest.useMutation({ success: 'Als storniert vermerkt', onSuccess: onDone })
  return (
    <Dialog open onClose={onClose} title="Als storniert vermerken" hint={`${row.title}, ${row.name}, ${period}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={cancel.isPending} onClick={() => cancel.mutate({ clientId: client.id, id: row.id, cause: null, elsewhere: true })}>Vermerken</Button></>}>
      <p>Das wurde im SV-Meldeportal eingegeben. Bitte stornieren Sie es zuerst dort und vermerken Sie es dann hier.</p>
    </Dialog>
  )
}
