import { AlertTriangle, CheckCircle2, CircleAlert, Lock, LockOpen } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, cx, Dialog, Empty, Field, Form, Page, Spinner, TextArea } from '../../kit/index.ts'
import { ClosedBadge, useYear } from './parts.tsx'

type Data = Out<'closing', 'closing'>
const actions: Record<string, string> = {
  closed: 'Jahr abgeschlossen', reopened: 'Jahr wieder geöffnet', released: 'Zur Freigabe vorgelegt', approved: 'Vom Mandanten freigegeben', rejected: 'Vom Mandanten nicht freigegeben', published: 'Veröffentlicht', deposited: 'Hinterlegt', ebilanzAsked: 'E-Bilanz zur Freigabe vorgelegt', declared: 'Vollständigkeitserklärung unterschrieben', undeclared: 'Unterschrift unter der Vollständigkeitserklärung zurückgenommen',
  'version:accounts': 'Fassung erstellt', 'version:bank': 'Bankfassung erstellt', 'version:declaration': 'Vollständigkeitserklärung erstellt', 'version:publication': 'Fassung zur Offenlegung erstellt',
  'helper:inventory': 'Bestandsveränderung gebucht', 'helper:deferrals': 'Rechnungsabgrenzung gebucht', 'helper:provisions': 'Rückstellungen gebucht', 'helper:interest': 'Zinsen abgegrenzt', 'helper:privateUse': 'Private Kfz-Nutzung gebucht', 'helper:entertainment': 'Bewirtung umgebucht', 'helper:deferredTax': 'Latente Steuern gebucht', 'helper:taxes': 'Steuerrückstellungen gebucht', 'helper:appropriation': 'Ergebnisverwendung gebucht',
}

/** Last look before a year is locked, and the way back. */
export default function Close() {
  const { key, year, open } = useYear()
  const me = useMe()
  const commit = useCan('abschluss:commit')
  const [reopening, setReopening] = useState(false)
  const { data, error } = api.closing.closing.use(key)
  const close = api.closing.close.useMutation({ success: `${year.name} ist abgeschlossen` })
  const carry = api.closing.carryForward.useMutation({ success: 'Salden vorgetragen' })
  if (error) return <Page title="Jahr abschließen"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const blocks = data.checks.filter((c) => c.state === 'block')
  const hints = data.checks.filter((c) => c.state === 'hint')
  const lock = async () => { if (await confirm({ title: `${year.name} abschließen?`, text: hints.length ? `Danach kann niemand mehr in dieses Jahr buchen. Noch offen: ${hints.map((h) => h.label).join(', ')}.` : 'Danach kann niemand mehr in dieses Jahr buchen.', action: 'Abschließen' })) close.mutate(key) }
  return (
    <Page narrow title={<>{open ? `${year.name} abschließen` : `Jahr ${year.name}`} {!open && <ClosedBadge />}</>}
      actions={commit && (open ? <Button look="primary" icon={Lock} disabled={blocks.length > 0} busy={close.isPending} onClick={() => void lock()}>Jahr abschließen</Button> : me.chief && <Button icon={LockOpen} onClick={() => setReopening(true)}>Wieder öffnen</Button>)}>
      {!open && <Callout tone="good" title="Dieses Jahr ist abgeschlossen">Buchungen sind gesperrt. Auswertungen, Fassungen und Übermittlungen bleiben erreichbar.{!me.chief && ' Wieder öffnen kann es nur die Kanzleileitung.'}</Callout>}
      {open && (
        <Card flush>
          <ul>{data.checks.map((c) => <Check key={c.key} check={c} onCarry={c.key === 'carry' && c.state === 'block' ? () => carry.mutate(key) : undefined} />)}</ul>
        </Card>
      )}
      {open && blocks.length > 0 && <p className="text-muted">Rot Markiertes muss vor dem Abschließen erledigt sein. Gelbes ist ein Hinweis, darüber entscheiden Sie.</p>}
      {data.events.length > 0 && (
        <Card title="Verlauf" flush>
          <ul>{data.events.map((e) => (
            <li key={e.id} className="px-4 py-2 border-t border-line flex flex-wrap gap-x-3"><span className="text-muted w-24 shrink-0">{formatDate(e.at.slice(0, 10))}</span><span className="flex-1 min-w-40">{actions[e.action] ?? e.action}{e.reason && <span className="text-muted">, {e.reason}</span>}</span><span className="text-muted">{e.userName}</span></li>
          ))}</ul>
        </Card>
      )}
      {reopening && <Reopen onClose={() => setReopening(false)} />}
    </Page>
  )
}

const icons = { ok: { Icon: CheckCircle2, tone: 'text-good' }, hint: { Icon: AlertTriangle, tone: 'text-warn' }, block: { Icon: CircleAlert, tone: 'text-bad' } }
function Check({ check: c, onCarry }: { check: Data['checks'][number]; onCarry?: () => void }) {
  const { Icon, tone } = icons[c.state]
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 border-b border-line last:border-0">
      <Icon size={18} className={cx('shrink-0', tone)} />
      <div className="min-w-0 flex-1"><div className="font-medium">{c.label}</div><div className="text-sm text-muted">{c.text}</div></div>
      {onCarry ? <Button size="sm" onClick={onCarry}>Vortragen</Button> : c.page && <Button size="sm" look="quiet" href={`/${c.page}`}>Ansehen</Button>}
    </li>
  )
}

function Reopen({ onClose }: { onClose: () => void }) {
  const { key, year } = useYear()
  const [reason, setReason] = useState('')
  const reopen = api.closing.reopen.useMutation({ success: `${year.name} ist wieder offen`, onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`${year.name} wieder öffnen`} hint="Der Grund steht dauerhaft im Verlauf und im Protokoll." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="reopen" busy={reopen.isPending}>Wieder öffnen</Button></>}>
      <Form id="reopen" onSubmit={() => reopen.mutate({ ...key, reason })}><Field label="Grund"><TextArea rows={3} value={reason} onChange={setReason} placeholder="Änderung nach Betriebsprüfung" /></Field></Form>
    </Dialog>
  )
}
