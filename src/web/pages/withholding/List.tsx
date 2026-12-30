import { useState } from 'react'
import { FileDown, Globe, HardHat, MoreHorizontal, Plus } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, confirm, Empty, Menu, Segmented, Select, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'
import { OptionsDialog } from './OptionsDialog.tsx'
import { Parties, PartyDialog } from './Parties.tsx'
import { PaymentDialog } from './PaymentDialog.tsx'
import { Abroad, Suggestions } from './Suggestions.tsx'

export type Overview = Out<'withholding', 'overview'>
export type Party = Overview['parties'][number]
export type Payment = Overview['payments'][number]
export type Area = 'foreign' | 'builder'

export default function List() {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [area, setArea] = useParam<Area>('bereich', 'foreign')
  const [year, setYear] = useState(() => yearOf(today()))
  const { data } = api.withholding.overview.use({ clientId: client.id, year })
  const [dialog, setDialog] = useState<{ payment: Payment | null } | 'party' | 'options' | null>(null)
  if (!data) return <Spinner />
  const parties = data.parties.filter((p) => p.kind === area)
  const payments = data.payments.filter((p) => (p.kind === 'building') === (area === 'builder'))
  const foreign = area === 'foreign'
  return (
    <>
      <Toolbar>
        <Segmented<Area> label="Art des Steuerabzugs" value={area} onChange={setArea} items={[{ value: 'foreign', label: 'Ausland, § 50a' }, { value: 'builder', label: 'Bauleistungen, § 48' }]} />
        <Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={data.years.map((y) => ({ value: y, label: String(y) }))} />
        <Spacer />
        {mayWrite && <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[{ label: foreign ? 'Empfänger anlegen' : 'Bauunternehmen anlegen', onSelect: () => setDialog('party') }, { label: 'Einstellungen', onSelect: () => setDialog('options') }]} />}
        {mayWrite && parties.length > 0 && <Button look="primary" icon={Plus} onClick={() => setDialog({ payment: null })}>Zahlung</Button>}
      </Toolbar>
      {parties.length === 0 && !(foreign ? data.abroad : data.suggestions).length && (
        <Card>
          <Empty icon={foreign ? Globe : HardHat} title={foreign ? 'Noch keine Empfänger im Ausland' : 'Noch kein Bauunternehmen'}
            action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setDialog('party')}>{foreign ? 'Empfänger anlegen' : 'Bauunternehmen anlegen'}</Button>}>
            {foreign ? 'Für Honorare und Lizenzen an Künstler, Rechteinhaber oder Aufsichtsräte im Ausland behält der Zahler die Steuer ein. Das Programm rechnet sie aus und bereitet die Anmeldung vor.' : 'Wer Bauleistungen über 5.000 Euro im Jahr bezahlt, behält 15 % ein, außer es liegt eine Freistellungsbescheinigung vor. Zahlungen aus der Buchführung schlägt das Programm hier vor.'}
          </Empty>
        </Card>
      )}
      {foreign && data.abroad.length > 0 && <Abroad rows={data.abroad} mayWrite={mayWrite} />}
      {!foreign && data.suggestions.length > 0 && <Suggestions rows={data.suggestions} mayWrite={mayWrite} />}
      <Returns rows={data.returns.filter((r) => (r.kind === 'builder') === (area === 'builder'))} foreign={foreign} />
      {parties.length > 0 && <Payments rows={payments} foreign={foreign} mayWrite={mayWrite} onEdit={(payment) => setDialog({ payment })} />}
      {parties.length > 0 && <Parties rows={parties} foreign={foreign} mayWrite={mayWrite} />}
      {dialog === 'party' && <PartyDialog kind={area} party={null} onClose={() => setDialog(null)} />}
      {dialog === 'options' && <OptionsDialog options={data.options} onClose={() => setDialog(null)} />}
      {dialog !== null && typeof dialog === 'object' && <PaymentDialog area={area} parties={parties} payment={dialog.payment} onClose={() => setDialog(null)} />}
    </>
  )
}

export function StateBadge({ row }: { row: Pick<Overview['returns'][number], 'state' | 'due' | 'filed'> }) {
  if (row.state === 'reopened') return <Badge tone="warn">Berichtigung offen</Badge>
  if (row.state === 'open') return row.due < today() ? <Badge tone="bad">Überfällig</Badge> : <Badge tone="warn">Offen</Badge>
  if (!row.filed?.tax) return <Badge tone="good">Angemeldet</Badge>
  if (!row.filed.paidOn) return <Badge tone="accent">Angemeldet, Zahlung offen</Badge>
  return <Badge tone="good">Angemeldet und gezahlt</Badge>
}

function Returns({ rows, foreign }: { rows: Overview['returns']; foreign: boolean }) {
  const { id } = useClient()
  if (!rows.length) return null
  return (
    <Card flush title="Anmeldungen">
      <Table rows={rows} rowKey={(r) => r.key} columns={[
        { key: 'title', label: foreign ? 'Zeitraum' : 'Monat', render: (r) => <><Link className="font-medium text-accent" href={`/weitere-steuern/steuerabzug/${r.key}`}>{r.title}</Link><span className="block md:hidden mt-0.5"><StateBadge row={r} /></span></> },
        { key: 'base', label: foreign ? 'Vergütungen' : 'Gegenleistung', type: 'money', wide: true },
        ...(foreign ? [{ key: 'tax', label: 'Steuer', type: 'money' as const, wide: true }, { key: 'soli', label: 'SolZ', type: 'money' as const, wide: true }] : []),
        { key: 'sum', label: 'Zu zahlen', type: 'money', value: (r) => r.tax + r.soli, total: true },
        { key: 'due', label: 'Fällig', type: 'date', width: 110 },
        { key: 'state', label: 'Stand', wide: true, value: (r) => r.state, render: (r) => <StateBadge row={r} /> },
        { key: 'pdf', label: '', width: 48, sortable: false, wide: true, render: (r) => <Button size="sm" look="quiet" icon={FileDown} aria-label="Eingabehilfe als PDF" href={fileUrl(`withholding/${id}/returns/${r.key}/entry-aid.pdf`)} /> },
      ]} />
    </Card>
  )
}

function Payments({ rows, foreign, mayWrite, onEdit }: { rows: Payment[]; foreign: boolean; mayWrite: boolean; onEdit: (p: Payment) => void }) {
  const client = useClient()
  const remove = api.withholding.removePayment.useMutation({ success: 'Zahlung gelöscht' })
  const drop = async (p: Payment) => (await confirm({ title: 'Zahlung löschen?', text: `${p.party}, ${formatEuro(p.amount)} vom ${formatDate(p.paidOn)}. Die Buchführung bleibt unverändert.`, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: p.id })
  const claim = api.withholding.claimStage.useMutation({ success: 'Gespeichert' })
  const makeUp = async (p: Payment) => (await confirm({ title: 'Steuerabzug nachholen?', text: 'Nötig, sobald der Mandant selbst Betriebsausgaben geltend macht, eine Veranlagung beantragt oder die Erstattung seiner Abzugsteuer verlangt. Die Steuer kommt dann in die Anmeldung dieses Quartals (§ 50a Abs. 4 Satz 2 EStG).', action: 'Ab heute nachholen' })) && claim.mutate({ clientId: client.id, id: p.id, date: today() })
  const menu = (p: Payment) => [
    mayWrite && p.free === 'stage' && { label: 'Steuerabzug nachholen', onSelect: () => void makeUp(p) },
    mayWrite && p.claimedOn !== null && p.state !== 'filed' && { label: 'Nachholen zurücknehmen', onSelect: () => claim.mutate({ clientId: client.id, id: p.id, date: null }) },
    Boolean(p.kept) && p.tax > 0 && (!foreign || p.paidTax) && { label: foreign ? 'Steuerbescheinigung' : 'Abrechnung an das Unternehmen', icon: FileDown, href: fileUrl(`withholding/${client.id}/payments/${p.id}/certificate.pdf`) },
    mayWrite && p.state !== 'filed' && { label: 'Ändern', onSelect: () => onEdit(p) },
    mayWrite && p.state !== 'filed' && { label: 'Löschen', danger: true, onSelect: () => void drop(p) },
  ]
  return (
    <Card flush title="Zahlungen">
      <Table rows={rows} rowKey={(p) => p.id} empty={<p className="px-4 pb-4 text-muted">In diesem Jahr ist noch keine Zahlung eingetragen.</p>} columns={[
        { key: 'paidOn', label: 'Gezahlt', type: 'date', width: 105 },
        { key: 'party', label: 'Empfänger', render: (p) => <>{mayWrite && p.state !== 'filed' ? <button type="button" className="font-medium text-accent cursor-pointer text-left" onClick={() => onEdit(p)}>{p.party}</button> : <span className="font-medium">{p.party}</span>}{!p.kept && p.tax > 0 && <span className="ml-2"><Badge tone="bad">Nicht einbehalten</Badge></span>}<span className="block text-sm text-muted">{p.description}</span></> },
        { key: 'reason', label: 'Grund', wide: true, sortable: false, render: (p) => <span className="text-sm text-muted">{p.reason}</span> },
        { key: 'base', label: foreign ? 'Vergütung' : 'Gegenleistung', type: 'money', wide: true, value: (p) => (foreign ? p.amount + p.costs : p.base) },
        { key: 'withheld', label: foreign ? 'Steuer mit SolZ' : 'Steuer', type: 'money', value: (p) => p.tax + p.soli, total: true },
        { key: 'payout', label: 'Auszahlung', type: 'money', wide: true, value: (p) => (p.kept ? p.payout : p.amount) },
        { key: 'menu', label: '', width: 48, sortable: false, render: (p) => (menu(p).some(Boolean) ? <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={menu(p)} /> : null) },
      ]} />
    </Card>
  )
}
