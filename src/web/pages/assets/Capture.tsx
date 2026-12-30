import { useState } from 'react'
import { CheckCircle2, Paperclip } from 'lucide-react'
import { addDays, formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Spinner, Table } from '../../kit/index.ts'
import { AssetForm } from './AssetForm.tsx'
import { AttachDialog, CaptureDialog } from './CaptureDialogs.tsx'
import type { AssetDraft } from './draft.ts'
import { AssetsFrame, lifeText, methodNames, useMainBook } from './parts.tsx'

export type Posting = Out<'assets', 'open'>['postings'][number]
const kinds: Record<Posting['kind'], string> = { addition: '', depreciation: 'Abschreibung von Hand', transfer: 'Umbuchung', minus: 'Minderung', opening: '' }

function proposalText({ proposal: p }: Posting): string {
  if (!p) return ''
  const { method, special } = p.plan
  return [`${methodNames[method.kind]}${'months' in method ? `, ${lifeText(method.months)}` : ''}`, special && 'Sonderabschreibung', p.life && `${p.life.table} ${p.life.no}`].filter(Boolean).join(' · ')
}

export default function Capture() {
  const client = useClient()
  const main = useMainBook()
  const mayWrite = useCan('rewe:write')
  const [taking, setTaking] = useState<Posting | null>(null)
  const [attaching, setAttaching] = useState<Posting | null>(null)
  const [opening, setOpening] = useState<Partial<AssetDraft> | null>(null)
  const { data } = api.assets.open.use({ clientId: client.id })
  const adopt = api.assets.adopt.useMutation({ success: (r) => (r.difference ? `Zugeordnet. Bis dahin ${r.difference > 0 ? 'fehlen noch' : 'sind zu viel gebucht'} ${formatEuro(Math.abs(r.difference))}.` : 'Zugeordnet') })
  if (!data) return <AssetsFrame><Spinner /></AssetsFrame>
  const take = async (p: Posting) => {
    if (await confirm({ title: 'Abschreibung den Anlagen zuordnen?', text: `${formatEuro(-p.amount)} auf Konto ${p.account} gelten dann als gebuchte Abschreibung der Anlagen dieses Kontos. Der nächste Lauf bucht nur noch den Rest.`, action: 'Zuordnen' })) adopt.mutate({ clientId: client.id, entryId: p.entryId, account: p.account })
  }
  const startFrom = (o: (typeof data.openings)[number]) => setOpening({ account: o.account, cost: o.amount, acquired: addDays(o.date, -1), takeoverDate: o.date, plans: { [main]: { method: { kind: 'linear', months: 120 }, takeover: { value: o.amount } } } })
  return (
    <AssetsFrame>
      <Card flush title="Zu erfassen">
        {data.postings.length === 0 ? <Empty icon={CheckCircle2} title="Alles erfasst">Jede Buchung auf einem Anlagenkonto gehört zu einer Anlage. Neue Käufe erscheinen hier, sobald sie gebucht sind.</Empty> : (
          <Table rows={data.postings} rowKey={(p) => `${p.entryId}-${p.account}`} onRow={mayWrite ? (p) => (p.kind === 'depreciation' ? void take(p) : p.amount > 0 ? setTaking(p) : setAttaching(p)) : undefined} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100, wide: true },
            { key: 'text', label: 'Buchung', render: (p) => (
              <div className="py-1.5 min-w-40">
                <div className="font-medium flex items-center gap-2">{p.text || p.accountName}{kinds[p.kind] && <Badge>{kinds[p.kind]}</Badge>}{p.construction && <Badge tone="warn">im Bau</Badge>}</div>
                <div className="text-sm text-muted"><span className="md:hidden">{formatDate(p.date)} auf {p.account} </span>{[p.partner, p.document].filter(Boolean).join(' · ')}</div>
              </div>
            ) },
            { key: 'account', label: 'Konto', wide: true, render: (p) => <span title={p.accountName}>{p.account} <span className="text-muted">{p.accountName}</span></span> },
            { key: 'proposal', label: 'Vorschlag', wide: true, value: proposalText, className: 'text-muted' },
            { key: 'documentId', label: '', wide: true, render: (p) => p.documentId && <a href={documentUrl(client.id, p.documentId)} target="_blank" rel="noreferrer" aria-label="Beleg öffnen" onClick={(e) => e.stopPropagation()} className="text-muted hover:text-text"><Paperclip size={16} /></a> },
            { key: 'amount', label: 'Betrag', type: 'money' },
            { key: 'do', label: '', sortable: false, wide: true, render: (p) => mayWrite && (
              <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                {p.kind === 'depreciation' ? <Button size="sm" onClick={() => void take(p)}>Zuordnen</Button> : (
                  <>
                    <Button size="sm" look={p.amount > 0 ? 'quiet' : 'plain'} onClick={() => setAttaching(p)}>Zuordnen</Button>
                    {p.amount > 0 && <Button size="sm" onClick={() => setTaking(p)}>Erfassen</Button>}
                  </>
                )}
              </div>
            ) },
          ]} />
        )}
      </Card>
      {data.openings.length > 0 && (
        <Callout tone="warn" title="Anfangsbestände ohne Anlage" actions={mayWrite && data.openings.map((o) => o.amount > 0 && <Button key={o.account} size="sm" onClick={() => startFrom(o)}>{`Anlage für ${o.account}`}</Button>)}>
          {data.openings.map((o) => `${o.account} ${o.accountName} ${formatEuro(o.amount)}`).join(', ')}. Die Eröffnungsbilanz nennt diese Werte, im Verzeichnis fehlen die Anlagen dazu.
        </Callout>
      )}
      <Reconcile />
      {taking && <CaptureDialog key={`${taking.entryId}-${taking.account}`} posting={taking} onClose={() => setTaking(null)} />}
      {attaching && <AttachDialog posting={attaching} onClose={() => setAttaching(null)} />}
      {opening && <AssetForm start={opening} onClose={() => setOpening(null)} onSaved={() => setOpening(null)} />}
    </AssetsFrame>
  )
}

type Row = Out<'assets', 'reconcile'>[number]
const why = (r: Row): string[] => [
  r.due && `Abschreibung noch nicht gebucht ${formatEuro(r.due)}`,
  r.dueBefore && `Abschreibung früherer Jahre nicht gebucht ${formatEuro(r.dueBefore)}`,
  r.uncaptured && `Buchungen ohne Anlage ${formatEuro(r.uncaptured)}`,
  r.opening && `Anfangsbestand ohne Anlage ${formatEuro(r.opening)}`,
  r.unposted && `Anlagen ohne Buchung ${formatEuro(-r.unposted)}`,
].filter((x): x is string => Boolean(x))

const Reasons = ({ row }: { row: Row }) => (
  <div className="py-1.5 text-sm text-muted">
    {why(row).map((w) => <div key={w}>{w}</div>)}
    {row.rest !== 0 && <div className="text-bad font-medium">Ungeklärt {formatEuro(row.rest)}</div>}
  </div>
)

/** Register against ledger, account by account, with the reasons for a difference. */
function Reconcile() {
  const client = useClient()
  const { year, month, to } = usePeriod()
  const { data } = api.assets.reconcile.use({ clientId: client.id, fiscalYearId: year.id, ...(month ? { to } : {}) })
  const off = data ? sum(data.map((r) => Math.abs(r.rest))) : 0
  return (
    <Card flush title={`Abstimmung zum ${formatDate(to)}`} actions={data && data.length > 0 && <Badge tone={off ? 'bad' : 'good'}>{off ? 'Unterschied ungeklärt' : 'Jeder Unterschied ist erklärt'}</Badge>}>
      <Table rows={data} rowKey={(r) => r.account} empty={<Empty title="Keine Anlagenkonten bebucht" />} columns={[
        { key: 'account', label: 'Konto', render: (r) => <><span className="font-medium">{r.account}</span> <span className="text-muted">{r.name}</span><div className="md:hidden"><Reasons row={r} /></div></> },
        { key: 'ledger', label: 'Buchführung', type: 'money', total: true, wide: true },
        { key: 'register', label: 'Verzeichnis', type: 'money', total: true, wide: true },
        { key: 'difference', label: 'Unterschied', type: 'money', total: true, render: (r) => <Money cents={r.difference} blankZero /> },
        { key: 'why', label: 'Grund', sortable: false, wide: true, render: (r) => <Reasons row={r} /> },
      ]} />
    </Card>
  )
}
