import { BellRing, FileText, MailCheck } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import type { ConfirmationState } from '~/core/opos/confirmation.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Money, Output, Page, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { ConfirmationSheet } from './ConfirmationSheet.tsx'
import { OpenItemsTabs, query } from './parts.tsx'

export type Confirmation = Out<'opos', 'confirmations'>[number]
const states: Record<ConfirmationState, { label: string; tone: 'plain' | 'good' | 'warn' | 'bad' }> = {
  open: { label: 'Antwort steht aus', tone: 'plain' }, late: { label: 'Frist abgelaufen', tone: 'warn' }, agreed: { label: 'bestätigt', tone: 'good' }, differs: { label: 'Differenz offen', tone: 'bad' }, resolved: { label: 'Differenz geklärt', tone: 'good' },
}
const waits = (r: Confirmation) => r.answeredAt === null
const remindLabel = (count: number) => (count === 1 ? 'Erinnerung schreiben' : `${count} Erinnerungen schreiben`)

/** Letters for balance confirmations and what came back. */
export function Confirmations() {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('rewe:write')
  const { data } = api.opos.confirmations.use({ clientId: client.id })
  const [chosenDay, setDay] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'waiting' | 'differs'>('all')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [current, setCurrent] = useState<number | null>(null)
  const [reminding, setReminding] = useState(false)
  if (!data) return <Page title="Offene Posten"><Spinner /></Page>
  const days = [...new Set(data.map((r) => r.asOf))]
  const day = chosenDay ?? days[0]
  if (!day) {
    return (
      <Page title="Offene Posten">
        <OpenItemsTabs value="bestaetigungen" />
        <Card><Empty icon={MailCheck} title="Noch keine Saldenbestätigung verschickt" action={<Button onClick={() => navigate('/op')}>Zu den Konten</Button>}>Unter „Posten“ die Konten auswählen und im Menü „Saldenbestätigungen schreiben“ wählen. Hier stehen dann alle Briefe mit ihren Antworten.</Empty></Card>
      </Page>
    )
  }
  const all = data.filter((r) => r.asOf === day)
  const rows = all.filter((r) => filter === 'all' || (filter === 'waiting' ? waits(r) : r.state === 'differs'))
  const settled = all.filter((r) => r.state === 'agreed' || r.state === 'resolved')
  const total = sum(all.map((r) => Math.abs(r.balance)))
  const differs = all.filter((r) => r.state === 'differs')
  const late = all.filter((r) => r.state === 'late')
  const chosen = all.filter((r) => selected.has(r.id))
  const toRemind = (chosen.length ? chosen : late).filter(waits)
  const list = (ending: string) => fileUrl(`opos/${client.id}/confirmation-list.${ending}?${query({ asOf: day })}`)
  const item = data.find((r) => r.id === current)
  return (
    <Page title="Offene Posten" hint={`Salden zum ${formatDate(day)}`}
      actions={<>
        <Output files={[{ label: 'Liste der Antworten als PDF', href: list('pdf') }, { label: 'Liste der Antworten für Excel', href: list('xlsx') }]} />
        {mayWrite && toRemind.length > 0 && <Button look="primary" icon={BellRing} onClick={() => setReminding(true)}>{remindLabel(toRemind.length)}</Button>}
      </>}>
      <OpenItemsTabs value="bestaetigungen" />
      <Stats>
        <Stat label="Beantwortet" value={`${all.length - all.filter(waits).length} von ${all.length}`} delta={late.length ? `${late.length} nach Ablauf der Frist offen` : undefined} tone={late.length ? 'warn' : 'plain'} />
        <Stat label="Bestätigt oder geklärt" value={`${total ? Math.round((sum(settled.map((r) => Math.abs(r.balance))) / total) * 100) : 0} %`} delta={`der Summe von ${formatEuro(total)}`} />
        <Stat label="Differenzen offen" value={String(differs.length)} delta={differs.length ? `zusammen ${formatEuro(sum(differs.map((r) => Math.abs(r.difference))))}` : 'Keine'} tone={differs.length ? 'bad' : 'plain'} />
      </Stats>
      <Toolbar>
        <Segmented label="Auswahl" value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Alle' }, { value: 'waiting', label: 'Ohne Antwort' }, { value: 'differs', label: 'Differenzen' }]} />
        {chosen.length > 0 && <Button icon={FileText} href={fileUrl(`opos/${client.id}/confirmation-letters.pdf?${query({ ids: chosen.map((r) => r.id).join(',') })}`)}>{chosen.length === 1 ? 'Brief öffnen' : `${chosen.length} Briefe öffnen`}</Button>}
        <Spacer />
        {days.length > 1 && <label className="flex items-center gap-2 text-muted">Stichtag <Select className="w-36!" value={day} onChange={(v) => (setDay(v), setSelected(new Set()))} options={days.map((d) => ({ value: d, label: formatDate(d) }))} /></label>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => setCurrent(r.id)} current={current} selection={{ selected, onChange: setSelected }} empty={<Empty title={filter === 'differs' ? 'Keine offene Differenz' : 'Alle haben geantwortet'} />} columns={[
          { key: 'account', label: 'Konto', width: 84, wide: true },
          { key: 'name', label: 'Name', render: (r) => <span className="max-md:block max-md:py-1.5">{r.name}{r.reminders > 0 && waits(r) && <span className="ml-2 text-sm text-muted max-md:hidden">erinnert am {formatDate(r.remindedAt)}</span>}<span className="block md:hidden"><Badge tone={states[r.state].tone}>{states[r.state].label}</Badge></span></span> },
          { key: 'balance', label: 'Unser Saldo', type: 'money', width: 120 },
          { key: 'answeredAt', label: 'Antwort', type: 'date', width: 104, wide: true },
          { key: 'theirBalance', label: 'Ihr Saldo', type: 'money', width: 120, wide: true },
          { key: 'difference', label: 'Differenz', type: 'money', width: 110, wide: true, render: (r) => <Money cents={r.difference} blankZero signed /> },
          { key: 'state', label: 'Stand', width: 160, wide: true, value: (r) => states[r.state].label, render: (r) => <Badge tone={states[r.state].tone}>{states[r.state].label}</Badge> },
        ]} />
      </Card>
      {item && <ConfirmationSheet key={item.id} row={item} onClose={() => setCurrent(null)} />}
      {reminding && <RemindDialog rows={toRemind} onClose={() => setReminding(false)} onDone={() => (setReminding(false), setSelected(new Set(toRemind.map((r) => r.id))))} />}
    </Page>
  )
}

function RemindDialog({ rows, onClose, onDone }: { rows: Confirmation[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [replyBy, setReplyBy] = useState<string | null>(addDays(today(), 14))
  const remind = api.opos.remindConfirmations.useMutation({ success: (r) => (r.letters === 1 ? 'Die Erinnerung ist erstellt.' : `${r.letters} Erinnerungen sind erstellt.`), onSuccess: onDone })
  return (
    <Dialog open size="sm" onClose={onClose} title={remindLabel(rows.length)}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!replyBy} busy={remind.isPending} onClick={() => remind.mutate({ clientId: client.id, ids: rows.map((r) => r.id), replyBy: replyBy! })}>Briefe erstellen</Button></>}>
      <div className="grid gap-4">
        <p className="text-muted">{rows.slice(0, 6).map((r) => r.name).join(', ')}{rows.length > 6 ? ` und ${rows.length - 6} weitere` : ''}. Der neue Brief nennt den ersten und zeigt den Saldo noch einmal. Drucken lassen sich die Briefe danach über „Briefe öffnen“.</p>
        <Field label="Antwort bis"><DateInput value={replyBy} onChange={setReplyBy} /></Field>
      </div>
    </Dialog>
  )
}
