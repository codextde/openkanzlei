import { useState } from 'react'
import { Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, DateInput, Dialog, DropZone, Empty, Field, Fields, Form, Select, Spinner, Table, toast } from '../../kit/index.ts'

type Data = Out<'payroll', 'clearances'>
type Order = Data['orders'][number]
const states: Record<Order['state'], [label: string, tone: 'warn' | 'good' | 'bad' | 'plain']> = {
  open: ['geht mit der nächsten Datei hinaus', 'warn'], sent: ['beantragt', 'good'], revoking: ['Widerruf offen', 'warn'], revoked: ['widerrufen', 'plain'], cancelling: ['Stornierung offen', 'warn'], cancelled: ['storniert', 'plain'], refused: ['abgelehnt', 'bad'], ended: ['von der Kasse beendet', 'bad'],
}

/** Unbedenklichkeitsbescheinigungen of the insurers, for tenders and customers. */
export function Clearances() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.clearances.use({ clientId: client.id })
  const [asking, setAsking] = useState(false)
  const remove = api.payroll.removeClearance.useMutation({ success: 'Zurückgenommen' })
  const stop = api.payroll.stopClearance.useMutation({ success: 'Geht mit der nächsten Datei hinaus' })
  if (!data) return <Spinner />
  const key = (o: Order) => ({ clientId: client.id, insurer: o.insurer, createdAt: o.createdAt })
  const end = (o: Order, how: 'revoke' | 'cancel') =>
    void confirm(how === 'revoke' ? { title: 'Abonnement widerrufen', text: `${o.name} schickt danach keine weiteren Bescheinigungen.`, action: 'Widerrufen' } : { title: 'Antrag stornieren', text: 'Für Anträge mit falschen Angaben. Den richtigen stellen Sie danach neu.', action: 'Stornieren' }).then((ok) => ok && stop.mutate({ ...key(o), how }))
  return (
    <Card flush title="Unbedenklichkeitsbescheinigungen" actions={mayWrite && data.insurers.length > 0 && <Button size="sm" icon={Plus} onClick={() => setAsking(true)}>Beantragen</Button>}>
      <Table rows={data.orders} rowKey={(o) => `${o.insurer} ${o.createdAt}`} empty={<Empty title="Noch kein Antrag">Krankenkassen bestätigen damit, dass die Beiträge gezahlt sind, zum Beispiel für Ausschreibungen und Bauaufträge (§ 108b SGB IV).</Empty>} columns={[
        { key: 'name', label: 'Krankenkasse', render: (o) => <><div>{o.name}</div><div className="text-sm text-muted">{[o.rhythm === '1' ? data.rhythms[o.rhythm] : `${data.rhythms[o.rhythm]} ab ${formatDate(o.start)}`, o.english && 'auch auf Englisch'].filter(Boolean).join(', ')}</div></> },
        { key: 'state', label: 'Stand', width: 250, sortable: false, render: (o) => <Badge tone={states[o.state][1]}>{`${states[o.state][0]}${o.state === 'sent' ? ` ${formatDate(o.sentOn)}` : ''}`}</Badge> },
        { key: 'x', label: '', width: 230, sortable: false, render: (o) => mayWrite && (['open', 'revoking', 'cancelling'].includes(o.state) ? <Button size="sm" onClick={() => remove.mutate(key(o))}>Zurücknehmen</Button> : o.state === 'sent' && <div className="flex justify-end gap-2">{o.rhythm !== '1' && <Button size="sm" onClick={() => end(o, 'revoke')}>Widerrufen</Button>}<Button size="sm" onClick={() => end(o, 'cancel')}>Stornieren</Button></div>) },
      ]} />
      {asking && <Ask data={data} onClose={() => setAsking(false)} />}
    </Card>
  )
}

function Ask({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [insurer, setInsurer] = useState(data.insurers.length === 1 ? data.insurers[0]!.id : '')
  const [rhythm, setRhythm] = useState<Order['rhythm']>('1')
  const [start, setStart] = useState<string | null>(null)
  const [english, setEnglish] = useState(false)
  const [busy, setBusy] = useState(false)
  const save = api.payroll.saveClearances.useMutation({ success: 'Antrag angelegt', onSuccess: onClose })
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      await upload(`payroll/${client.id}/import/clearance-proof`, files)
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Unbedenklichkeitsbescheinigung beantragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="clearance" busy={save.isPending}>Beantragen</Button></>}>
      <Form id="clearance" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, insurers: insurer ? [insurer] : data.insurers.map((k) => k.id), rhythm, start: rhythm === '1' ? null : start, english })}>
        <Fields>
          <Field label="Krankenkasse"><Select value={insurer} onChange={setInsurer} options={[...(data.insurers.length > 1 ? [{ value: '', label: `Alle ${data.insurers.length}, an die Beiträge gehen` }] : []), ...data.insurers.map((k) => ({ value: k.id, label: k.name }))]} /></Field>
          <Field label="Wie oft"><Select value={rhythm} onChange={setRhythm} options={data.rhythms} /></Field>
          {rhythm !== '1' && <Field label="Beginn" hint="Läuft, bis Sie es widerrufen"><DateInput value={start} onChange={setStart} /></Field>}
        </Fields>
        <Checkbox checked={english} onChange={setEnglish} label="Zusätzlich auf Englisch" />
        {data.agent && (
          <Field label="Vollmacht des Mandanten" hint="Steuerberater weisen sie nur auf Verlangen der Krankenkasse nach, andere Dienstleister immer. Sie geht mit jedem Antrag mit.">
            <DropZone compact multiple={false} accept=".pdf" busy={busy} onFiles={(f) => void send(f)}>{data.proof?.name ?? 'PDF hierher ziehen oder auswählen'}</DropZone>
          </Field>
        )}
      </Form>
    </Dialog>
  )
}
