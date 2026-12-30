import { FileText, Gavel, MailWarning, Sheet as SheetIcon } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, confirm, Empty, Table } from '../../kit/index.ts'
import { AccountSheet } from './AccountSheet.tsx'
import { CashOnly, hasRole, Reference, type TownScope } from './shared.tsx'

type Due = Out<'public', 'dueReminders'>[number]
type Case = Out<'public', 'enforcement'>[number]
export function Reminders(scope: TownScope) {
  const { clientId, day, info } = scope
  const { data: due } = api.public.dueReminders.use({ clientId, date: day })
  const { data: sent } = api.public.reminders.use({ clientId })
  const { data: cases } = api.public.enforcement.use({ clientId, date: day })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [handed, setHanded] = useState<Set<string | number>>(new Set())
  const [shown, setShown] = useState<string | null>(null)
  const may = useCan('bank:write') && hasRole(info, 'cash')
  const remind = api.public.remind.useMutation({ success: (r) => `${r.ids.length} ${r.ids.length === 1 ? 'Mahnung' : 'Mahnungen'} geschrieben`, onSuccess: (r) => { setSelected(new Set()); window.open(`/api/public/${clientId}/reminders/${r.ids.join(',')}`, '_blank') } })
  const enforce = api.public.enforce.useMutation({ success: 'An die Vollstreckung übergeben', onSuccess: () => setHanded(new Set()) })
  const extra = (d: Due) => d.fee + d.surcharge
  return (
    <>
      <CashOnly info={info} />
      <Card title={`Zu mahnen am ${formatDate(day)}`} flush actions={may && <Button size="sm" look="primary" icon={MailWarning} disabled={!selected.size} busy={remind.isPending} onClick={() => remind.mutate({ clientId, date: day, references: [...selected].map(String) })}>{selected.size || ''} Mahnen</Button>}>
        <Table<Due>
          rows={due} rowKey={(d) => d.reference} onRow={(d) => setShown(d.reference)} height={420} selection={may ? { selected, onChange: setSelected } : undefined}
          columns={[{ key: 'name', label: 'Person', render: (d) => <span className="block py-1">{d.name}<span className="block text-sm text-muted">{d.items.map((i) => i.text).join(', ')}</span></span> }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (d) => <Reference nr={d.reference} /> }, { key: 'amount', label: 'Offen', type: 'money' }, { key: 'fee', label: 'Gebühr', type: 'money', wide: true }, { key: 'surcharge', label: 'Säumniszuschlag', type: 'money', wide: true }, { key: 'total', label: 'Zu zahlen', type: 'money', value: (d) => d.amount + extra(d), render: (d) => formatEuro(d.amount + extra(d)) }]}
          empty={<Empty icon={MailWarning} title="Niemand ist zu mahnen">Überfällige Forderungen erscheinen hier nach der Schonfrist. {info.dunning.law && `Gebühren nach ${info.dunning.law}.`}</Empty>}
        />
      </Card>
      <Card title="Übergabe an die Vollstreckung" flush actions={cases && cases.length > 0 && <div className="flex gap-2 flex-wrap"><Button size="sm" icon={FileText} href={`/api/public/${clientId}/enforcement?date=${day}`}>Ausstandsverzeichnis</Button><Button size="sm" icon={SheetIcon} href={`/api/public/${clientId}/enforcement?date=${day}&format=csv`}>CSV</Button>{may && <Button size="sm" look="primary" icon={Gavel} disabled={!handed.size} busy={enforce.isPending} onClick={async () => { if (await confirm({ title: `${handed.size} ${handed.size === 1 ? 'Fall' : 'Fälle'} übergeben?`, text: 'Die Säumniszuschläge bis heute werden festgehalten und gebucht. Danach stehen die Fälle unter Vollstreckung.', action: 'Übergeben' })) enforce.mutate({ clientId, date: day, references: [...handed].map(String) }) }}>Übergeben</Button>}</div>}>
        <Table<Case>
          rows={cases?.filter((c) => !c.enforcedOn)} rowKey={(c) => c.reference} onRow={(c) => setShown(c.reference)} selection={may ? { selected: handed, onChange: setHanded } : undefined}
          columns={[{ key: 'name', label: 'Person', render: (c) => <span className="block py-1">{c.name}<span className="block text-sm text-muted">Gemahnt am {formatDate(c.remindedOn)}, Frist bis {formatDate(c.deadline)}</span></span> }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (c) => <Reference nr={c.reference} /> }, { key: 'main', label: 'Hauptforderung', type: 'money', wide: true }, { key: 'extra', label: 'Gebühren und Zuschläge', type: 'money', wide: true, value: (c) => c.extra + c.penalty }, { key: 'total', label: 'Zusammen', type: 'money', value: (c) => c.main + c.extra + c.penalty, render: (c) => formatEuro(c.main + c.extra + c.penalty) }]}
          empty={<Empty icon={Gavel} title="Nichts zu vollstrecken">Wer nach einer Mahnung nicht zahlt, steht hier, sobald die Frist vorbei ist.</Empty>}
        />
      </Card>
      {sent && sent.length > 0 && (
        <Card title="Geschriebene Mahnungen" flush>
          <Table rows={sent} rowKey={(r) => r.id} height={320} onRow={(r) => r.documentId && window.open(documentUrl(clientId, r.documentId), '_blank')} columns={[{ key: 'date', label: 'Vom', type: 'date', width: 110 }, { key: 'name', label: 'Person' }, { key: 'deadline', label: 'Frist', type: 'date', wide: true }, { key: 'amount', label: 'Gemahnt', type: 'money' }, { key: 'fee', label: 'Gebühr', type: 'money', wide: true }]} />
        </Card>
      )}
      {shown && <AccountSheet scope={scope} reference={shown} onClose={() => setShown(null)} />}
    </>
  )
}
