import { CalendarClock, CreditCard, Shuffle } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, confirm, DateInput, Field, Fields, Sheet, Stat, Stats, Table, TextInput } from '../../kit/index.ts'
import { ItemState } from './Items.tsx'
import { ReliefDialog } from './ReliefDialog.tsx'
import { FormDialog, hasRole, type TownScope } from './shared.tsx'

type Account = Out<'public', 'account'>
const settleNames: Record<string, string> = { payment: 'Zahlung', clearing: 'Verrechnung', writeoff: 'Niederschlagung', waiver: 'Erlass' }

/** Everything on one Kassenzeichen: claims, payments, reminders. */
export function AccountSheet({ scope, reference, onClose }: { scope: TownScope; reference: string; onClose: () => void }) {
  const { clientId, day, info } = scope
  const { data } = api.public.account.use({ clientId, reference })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [asking, setAsking] = useState<'relief' | 'mandate' | null>(null)
  const mayWrite = useCan('bank:write')
  const cash = mayWrite && hasRole(info, 'cash')
  const offset = api.public.offsetCredits.useMutation({ success: (r) => `${formatEuro(r.amount)} verrechnet` })
  const unsettle = api.public.unsettle.useMutation({ success: 'Zuordnung aufgehoben' })
  const items = data?.items ?? []
  const claims = items.filter((i) => i.direction === 'in')
  const credit = claims.some((i) => i.open < 0) && claims.some((i) => i.open > 0)
  const texts = new Map(items.map((i) => [i.id, i.text]))
  const chosen = items.filter((i) => selected.has(i.id))
  return (
    <Sheet
      open size="lg" title={data?.name ?? 'Kassenzeichen'} hint={`Kassenzeichen ${formatReference(reference)}`} onClose={onClose}
      footer={mayWrite && data && <>
        <Button icon={CreditCard} onClick={() => setAsking('mandate')}>Lastschrift</Button>
        {credit && <Button icon={Shuffle} busy={offset.isPending} onClick={() => offset.mutate({ clientId, reference, date: day })}>Guthaben verrechnen</Button>}
        {claims.length > 0 && <Button look="primary" icon={CalendarClock} disabled={!chosen.length} onClick={() => setAsking('relief')}>Stunden oder erlassen</Button>}
      </>}
    >
      <div className="flex flex-col gap-4">
        <Stats><Stat label="Noch offen" value={formatEuro(data?.open ?? 0)} /><Stat label="Davon fällig" value={formatEuro(items.filter((i) => i.open > 0 && i.due <= day && !i.hold).reduce((n, i) => n + i.open, 0))} /></Stats>
        <Card title="Posten" flush>
          <Table<Account['items'][number]>
            rows={data?.items} rowKey={(i) => i.id} height={420} selection={mayWrite && claims.length ? { selected, onChange: setSelected, disabled: (i) => i.open <= 0 || i.direction === 'out' } : undefined}
            columns={[{ key: 'text', label: 'Posten' }, { key: 'due', label: 'Fällig', type: 'date', width: 110 }, { key: 'amount', label: 'Betrag', type: 'money', wide: true }, { key: 'open', label: 'Offen', type: 'money', total: true }, { key: 'state', label: 'Stand', wide: true, sortable: false, render: (i) => <ItemState item={i} /> }]}
          />
        </Card>
        {data && data.settlements.length > 0 && (
          <Card title="Zahlungen und Verrechnungen" flush>
            <Table rows={data.settlements} rowKey={(s) => s.id} height={300} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'kind', label: 'Art', value: (s) => `${settleNames[s.kind]}${s.reversed ? ', aufgehoben' : s.amount < 0 ? ' (zurück)' : ''}` }, { key: 'item', label: 'Posten', wide: true, value: (s) => texts.get(s.itemId) ?? '' }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'x', label: '', sortable: false, width: 100, render: (s) => cash && s.kind === 'payment' && !s.reversed && <Button size="sm" look="quiet" onClick={async () => { if (await confirm({ title: 'Zuordnung aufheben?', text: 'Der Posten ist dann wieder offen, das Geld steht unter den ungeklärten Zahlungen.', action: 'Aufheben' })) unsettle.mutate({ clientId, settlementId: s.id, date: day }) }}>Aufheben</Button> }]} />
          </Card>
        )}
        {data && data.reminders.length > 0 && (
          <Card title="Mahnungen" flush>
            <Table rows={data.reminders} rowKey={(r) => r.id} onRow={(r) => r.documentId && window.open(documentUrl(clientId, r.documentId), '_blank')} columns={[{ key: 'date', label: 'Vom', type: 'date' }, { key: 'deadline', label: 'Frist', type: 'date' }, { key: 'fee', label: 'Gebühr', type: 'money', wide: true }, { key: 'amount', label: 'Gemahnt', type: 'money' }]} />
          </Card>
        )}
      </div>
      {asking === 'relief' && <ReliefDialog scope={scope} items={chosen} onClose={() => { setAsking(null); setSelected(new Set()) }} />}
      {asking === 'mandate' && data && <MandateDialog clientId={clientId} partnerId={data.partnerId} name={data.name} onClose={() => setAsking(null)} />}
    </Sheet>
  )
}

function MandateDialog({ clientId, partnerId, name, onClose }: { clientId: number; partnerId: number; name: string; onClose: () => void }) {
  const { data: people } = api.public.people.use({ clientId })
  const person = people?.find((p) => p.id === partnerId)
  const [form, setForm] = useState<{ iban?: string; mandateRef?: string; mandateDate?: string | null }>({})
  const save = api.public.setMandate.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const iban = form.iban ?? person?.iban ?? ''
  const ref = form.mandateRef ?? person?.mandateRef ?? ''
  const date = form.mandateDate === undefined ? person?.mandateDate ?? null : form.mandateDate
  return (
    <FormDialog size="sm" title="Lastschrift" hint={`${name}${person?.mandateRef ? `, Mandat vom ${formatDate(person.mandateDate!)}` : ''}`} action="Speichern" busy={save.isPending} disabled={!person} onClose={onClose} onSubmit={() => save.mutate({ clientId, partnerId, iban: iban || null, mandateRef: ref || null, mandateDate: date })}>
      <Field label="IBAN"><TextInput value={iban} onChange={(v) => setForm({ ...form, iban: v })} /></Field>
      <Fields>
        <Field label="Mandatsreferenz" hint="Leer beendet die Lastschrift"><TextInput value={ref} onChange={(v) => setForm({ ...form, mandateRef: v })} /></Field>
        <Field label="Unterschrieben am"><DateInput value={date} onChange={(v) => setForm({ ...form, mandateDate: v })} /></Field>
      </Fields>
    </FormDialog>
  )
}
