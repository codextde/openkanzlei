import { Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { limitLaw } from '~/core/cash/limit.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Dialog, Field, Form, Money, Sheet, TextInput } from '../../kit/index.ts'

type Finding = Out<'cash', 'limitFindings'>[number]
type Payment = Finding['payments'][number]
interface Asked {
  payments: Payment[]
  kind: 'apart' | 'exempt' | 'done'
}
const lines = (payments: Payment[]) => payments.map(({ cashEntryId, entryId }) => ({ cashEntryId, entryId }))
const corrected = 'In der Steuererklärung berichtigt'

/** Payments in cash above 10,000 euros that still need something. Nothing for everybody else. */
export function LimitNotice() {
  const client = useClient()
  const { data } = api.cash.limitFindings.use({ clientId: client.id })
  const [open, setOpen] = useState(false)
  if (!data) return null
  const out = data.filter((f) => f.way === 'out').length
  return <>
    {data.length > 0 && <Callout tone="warn" title={data.length === 1 ? 'Mehr als 10.000 € in bar' : `${data.length}-mal mehr als 10.000 € in bar`} actions={<Button size="sm" onClick={() => setOpen(true)}>Ansehen</Button>}>
      Betriebe dürfen höchstens 10.000 € in bar zahlen oder annehmen, auch in Teilbeträgen ({limitLaw}).{out > 0 && ' Der bar bezahlte Aufwand ist nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14 EStG) und noch nicht umgebucht.'}
    </Callout>}
    {open && <LimitSheet findings={data} onClose={() => setOpen(false)} />}
  </>
}

function LimitSheet({ findings, onClose }: { findings: Finding[]; onClose: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const mayBook = useCan('rewe:write')
  const maySeeClosing = useCan('abschluss:read')
  const cleared = api.cash.limitCleared.use({ clientId: client.id }).data ?? []
  const restore = api.cash.restoreLimit.useMutation({ success: 'Zählt wieder mit' })
  const [, navigate] = useLocation()
  const [asking, setAsking] = useState<Asked | null>(null)
  const clear = api.cash.clearLimit.useMutation({ success: 'Gespeichert' })
  const toEntry = (yearId: number) => (period.set({ yearId, month: null }), navigate('/abschluss/buchungen?hilfe=cashLimit'))
  return (
    <Sheet open title="Mehr als 10.000 € in bar" hint="Teilzahlungen zu derselben Rechnung zählen zusammen." onClose={onClose}>
      <div className="grid gap-6">
        {findings.length === 0 && <p className="text-muted">Es ist nichts mehr offen.</p>}
        {findings.map((f) => (
          <section key={`${f.payments[0]!.cashEntryId}-${f.payments[0]!.entryId}`} className="grid gap-2">
            <h3 className="font-semibold">{f.way === 'out' ? 'Bar bezahlt' : 'Bar angenommen'}: {formatEuro(f.total)}{f.returned > 0 && `, zurückgegeben: ${formatEuro(f.returned)}`}</h3>
            <ul className="border-y border-line">{f.payments.map((p) => (
              <li key={`${p.cashEntryId}-${p.entryId}`} className="py-2 border-b border-line last:border-0">
                <div className="flex justify-between gap-3"><span className="min-w-0">{p.text || p.name}</span><span className="whitespace-nowrap"><Money cents={p.back ? -p.amount : p.amount} /></span></div>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-sm text-muted">{[formatDate(p.date), p.text && p.name, p.doc && `Beleg ${p.doc}`].filter(Boolean).join(', ')}</span>
                  {mayBook && !p.back && f.payments.length > 1 && <Button size="sm" look="quiet" className="-mr-2.5 ml-auto" onClick={() => setAsking({ payments: [p], kind: 'apart' })}>Gehört nicht dazu</Button>}
                </div>
              </li>
            ))}</ul>
            <p className="text-muted">{f.way === 'in' ? 'Bitten Sie den Kunden, künftig zu überweisen.' : f.closed ? `Der Aufwand steht in ${f.year?.name}. Das Jahr ist abgeschlossen, er gehört in die berichtigte Steuererklärung.` : f.refused ? `Nicht abziehbar sind ${formatEuro(f.refused)}. Die Vorsteuer bleibt abziehbar.` : 'Der Aufwand dazu ist nicht abziehbar. Er steht noch nicht in der Buchführung, oder die Rechnung fehlt.'}</p>
            <div className="flex flex-wrap gap-2">
              {f.closed && mayBook && <Button look="primary" busy={clear.isPending} onClick={() => clear.mutate({ clientId: client.id, payments: lines(f.payments), kind: 'done', reason: corrected })}>{corrected}</Button>}
              {f.way === 'out' && f.year && !f.closed && maySeeClosing && <Button look="primary" onClick={() => toEntry(f.year!.id)}>Umbuchung {f.year.name} ansehen</Button>}
              {mayBook && <Button onClick={() => setAsking({ payments: f.payments, kind: f.way === 'in' ? 'done' : 'exempt' })}>{f.way === 'in' ? 'Erledigt' : 'Fällt nicht darunter'}</Button>}
            </div>
          </section>
        ))}
        {cleared.length > 0 && <section className="grid gap-1">
          <h3 className="font-semibold">Geprüft</h3>
          <ul>{cleared.map((c) => (
            <li key={c.id} className="flex items-start gap-3 py-1.5 border-b border-line last:border-0">
              <span className="min-w-0 flex-1">{formatDate(c.date)}, {formatEuro(c.amount)}{c.text && `, ${c.text}`}<span className="block text-sm text-muted">{c.reason}</span></span>
              {mayBook && <Button size="sm" look="quiet" icon={Undo2} aria-label="Zurücknehmen" title="Zurücknehmen" onClick={() => restore.mutate({ clientId: client.id, id: c.id })} />}
            </li>
          ))}</ul>
        </section>}
      </div>
      {asking && <Reason asked={asking} onClose={() => setAsking(null)} />}
    </Sheet>
  )
}

function Reason({ asked, onClose }: { asked: Asked; onClose: () => void }) {
  const client = useClient()
  const [reason, setReason] = useState('')
  const clear = api.cash.clearLimit.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Warum ist hier nichts zu tun?" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="cash-limit" busy={clear.isPending}>Speichern</Button></>}>
      <Form id="cash-limit" onSubmit={() => clear.mutate({ clientId: client.id, payments: lines(asked.payments), kind: asked.kind, reason })}>
        <Field label="Grund" hint="Zum Beispiel: anderer Auftrag, Zahlung unter Privatleuten, mit dem Kunden geklärt."><TextInput autoFocus maxLength={200} value={reason} onChange={setReason} /></Field>
      </Form>
    </Dialog>
  )
}
