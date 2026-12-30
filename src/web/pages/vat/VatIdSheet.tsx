import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Field, Form, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'

type Check = Out<'vat', 'vatIdChecks'>[number]
const parts: Record<string, string> = { name: 'Name', city: 'Ort', zip: 'PLZ', street: 'Straße' }
const answers: Record<string, string> = { A: 'stimmt', B: 'stimmt nicht', C: 'nicht angefragt', D: 'vom Staat nicht mitgeteilt' }

const day = (text: string | null | undefined) => (text && /^\d{4}-\d\d-\d\d/.test(text) ? formatDate(text.slice(0, 10)) : text)
/** The answer of the BZSt, with the day instead of the name of a field. */
export const answerText = (c: Pick<Check, 'code' | 'message' | 'validFrom' | 'validTo'>): string =>
  c.code === 'evatr-2006' && c.validTo ? `Die Nummer war nur bis ${day(c.validTo)} gültig.` : c.code === 'evatr-2002' && c.validFrom ? `Die Nummer gilt erst ab ${day(c.validFrom)}.` : (c.message ?? '')

/** Asks BZSt or VIES and shows every answer kept as proof. */
export function VatIdSheet({ vatId, onClose }: { vatId: string | null; onClose: () => void }) {
  const client = useClient()
  const mayAsk = useCan('steuern:write')
  const [number, setNumber] = useState(vatId ?? '')
  const { data } = api.vat.vatIdChecks.use({ clientId: client.id, vatId: vatId ?? undefined })
  const check = api.vat.checkVatId.useMutation({ success: (r) => r.message ?? (r.result === 'valid' ? 'Gültig.' : 'Nicht gültig.') })
  const ask = (service: 'evatr' | 'vies') => check.mutate({ clientId: client.id, vatId: number, service })
  return (
    <Sheet open onClose={onClose} size="lg" title={vatId ? `USt-IdNr. ${vatId}` : 'USt-IdNr. prüfen'} hint="Jede Antwort bleibt als Nachweis gespeichert.">
      <div className="grid gap-5">
        {mayAsk && (
          <Form className="flex flex-wrap items-end gap-2" onSubmit={() => ask('evatr')}>
            <Field label="USt-IdNr." className="w-52"><TextInput value={number} onChange={setNumber} maxLength={20} placeholder="ATU12345675" required /></Field>
            <Button type="submit" look="primary" busy={check.isPending && check.variables?.service === 'evatr'} disabled={!number || check.isPending}>Beim BZSt bestätigen</Button>
            <Button busy={check.isPending && check.variables?.service === 'vies'} disabled={!number || check.isPending} onClick={() => ask('vies')}>Bei VIES prüfen</Button>
            <p className="basis-full text-muted">Das BZSt vergleicht auch Name und Ort aus den Adressen (§ 18e UStG); das ist der Nachweis fürs Finanzamt. VIES prüft nur die Nummer, dafür auch deutsche. Gesendet werden die Nummer, Name und Anschrift des Kunden und die eigene USt-IdNr.</p>
          </Form>
        )}
        <div className="-mx-5">
          {!data ? <Spinner /> : (
            <Table rows={data} rowKey={(c) => c.id} empty={<p className="px-5 text-muted">Noch keine Abfrage.</p>} columns={[
              { key: 'at', label: 'Datum', width: 100, value: (c) => c.at, render: (c) => formatDate(c.at.slice(0, 10)) },
              ...(vatId ? [] : [{ key: 'vatId', label: 'USt-IdNr.', width: 140 }]),
              { key: 'result', label: 'Ergebnis', width: 96, render: (c) => <Badge tone={c.result === 'valid' ? 'good' : 'bad'}>{c.result === 'valid' ? 'gültig' : 'ungültig'}</Badge> },
              { key: 'message', label: 'Antwort', sortable: false, render: (c) => <Answer check={c} /> },
              { key: 'requestId', label: 'Nachweis', width: 150, wide: true, sortable: false, render: (c) => <span className="text-sm break-all">{c.requestId}</span> },
            ]} />
          )}
        </div>
      </div>
    </Sheet>
  )
}

const Answer = ({ check: c }: { check: Check }) => {
  const compared = Object.entries(c.matches)
  return (
    <div className="py-1.5">
      <div>{c.service === 'evatr' ? 'BZSt' : 'VIES'}: {answerText(c)}</div>
      {c.service === 'vies' && c.name && <div className="text-muted">{[c.name, c.city].filter(Boolean).join(', ')}</div>}
      {compared.length > 0 && <div className="text-muted">{compared.map(([k, v]) => `${parts[k]} ${answers[v] ?? v}`).join(', ')}</div>}
    </div>
  )
}
