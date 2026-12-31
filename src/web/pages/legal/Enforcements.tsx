import { FileText, ReceiptEuro, Send } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, fileUrl } from '../../api.ts'
import { Badge, Button, Card, Checkbox, confirm, DateInput, Dialog, Field, Form } from '../../kit/index.ts'
import { BailiffBillDialog, isBailiff, type Later, LaterFeeDialog, laterTitle } from './BailiffCosts.tsx'
import { type Enforcement, EnforcementSheet } from './EnforcementForm.tsx'
import type { MatterData } from './Matter.tsx'

/** Orders to the bailiff and applications for attachment with their forms. */
export function Enforcements({ matter, mayWrite }: { matter: MatterData; mayWrite: boolean }) {
  const { data } = api.legal.enforcements.use({ matterId: matter.id })
  const [editing, setEditing] = useState<Enforcement | null>(null)
  const [filing, setFiling] = useState<Enforcement | null>(null)
  const [billing, setBilling] = useState<Enforcement | null>(null)
  const [arisen, setArisen] = useState<{ order: Enforcement; later: Later } | null>(null)
  const remove = api.legal.removeEnforcement.useMutation({ success: 'Gelöscht' })
  if (!data?.length) return null
  return (
    <Card title="Vollstreckung">
      <ul className="grid divide-y divide-line">
        {data.map((e) => (
          <li key={e.id} className="grid gap-2 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-semibold">{e.input.kind === 'bailiff' ? 'Gerichtsvollzieher' : 'Pfändung von Forderungen'}</span><span className="text-muted min-w-0">{e.to}</span>
              <Badge tone={e.status === 'filed' ? 'good' : 'plain'}>{e.status === 'filed' ? `verschickt am ${formatDate(e.filedOn)}` : 'Entwurf'}</Badge><span className="ml-auto text-muted">Kosten {formatEuro(e.costs)}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {e.papers.map((p) => <Button key={p.key} size="sm" className="max-md:h-auto! max-md:min-h-7 max-md:whitespace-normal!" icon={FileText} href={p.documentId ? documentUrl(matter.clientId, p.documentId) : fileUrl(`legal/matters/${matter.id}/enforcements/${e.id}/${p.key}`)}>{p.title}</Button>)}
              {mayWrite && e.status === 'draft' && <><Button size="sm" onClick={() => setEditing(e)}>Ändern</Button><Button size="sm" look="quiet" onClick={async () => (await confirm({ title: 'Entwurf löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id: e.id })}>Löschen</Button><Button size="sm" look="primary" icon={Send} onClick={() => setFiling(e)}>Verschickt</Button></>}
              {mayWrite && e.status === 'filed' && isBailiff(e) && <>{e.later.map((later) => <Button key={later.step} size="sm" onClick={() => setArisen({ order: e, later })}>{laterTitle(later.step)}</Button>)}<Button size="sm" icon={ReceiptEuro} onClick={() => setBilling(e)}>Kosten des Gerichtsvollziehers</Button></>}
            </div>
            {e.booked.length > 0 && <ul className="text-sm text-muted">{e.booked.map((b) => <li key={b.id} className="flex justify-between gap-3"><span className="min-w-0">{formatDate(b.date)} {b.text}</span><span className="whitespace-nowrap tabular-nums">{formatEuro(b.amount)}</span></li>)}</ul>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">Amtliche Formulare nach der Zwangsvollstreckungsformular-Verordnung, Fassung ab 1. Oktober 2026. Sie bleiben ausfüllbar: Was hier nicht abgefragt wird, ergänzen Sie im PDF. Rechtsanwälte reichen elektronisch ein (§ 130d, § 753 Abs. 5 ZPO).</p>
      {editing && <EnforcementSheet matter={matter} claimId={editing.input.claimIds[0]!} kind={editing.input.kind} saved={editing} onClose={() => setEditing(null)} />}
      {billing && isBailiff(billing) && <BailiffBillDialog claimId={billing.input.claimIds[0]!} order={billing} onClose={() => setBilling(null)} />}
      {arisen && isBailiff(arisen.order) && <LaterFeeDialog order={arisen.order} later={arisen.later} onClose={() => setArisen(null)} />}
      {filing && <FileDialog enforcement={filing} onClose={() => setFiling(null)} />}
    </Card>
  )
}

function FileDialog({ enforcement: e, onClose }: { enforcement: Enforcement; onClose: () => void }) {
  const [day, setDay] = useState<string | null>(today())
  const [book, setBook] = useState(true)
  const save = api.legal.fileEnforcement.useMutation({ success: 'Die Formulare liegen in der Akte', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Als verschickt eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="file" busy={save.isPending} disabled={!day}>Eintragen</Button></>}>
      <Form id="file" onSubmit={() => day && save.mutate({ id: e.id, filedOn: day, bookCosts: book })} className="grid gap-4">
        <Field label="Verschickt am"><DateInput value={day} onChange={setDay} /></Field>
        <Checkbox checked={book} onChange={setBook} label={`Kosten von ${formatEuro(e.costs)} auf das Forderungskonto buchen (§ 788 ZPO)`} />
        <p className="text-muted">Alle Formulare und Aufstellungen werden als PDF in der Akte abgelegt, so wie sie jetzt sind. Von dort lassen sie sich an eine beA-Nachricht hängen.</p>
      </Form>
    </Dialog>
  )
}
