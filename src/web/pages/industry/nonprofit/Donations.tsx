import { useState } from 'react'
import { FileCheck2, HeartHandshake, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { type DonationKind, donationKinds } from '~/core/industry/nonprofit/receipts.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Segmented, Sheet, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { DonationDialog, type Draft, newGift } from './DonationDialog.tsx'
import { GiveAllDialog, GiveDialog, ReceiptSheet } from './Receipts.tsx'
import { SettingsButton, Tools } from './shared.tsx'

export type Data = Out<'industry', 'npDonations'>
export type Gift = Data['rows'][number]
export type Receipt = Data['receipts'][number]
const receiptKind = (kind: string) => (kind === 'collective' ? 'Sammelbestätigung' : (donationKinds[kind as DonationKind] ?? kind))

/** Register of gifts and of the receipts given for them. */
export default function Donations() {
  const { clientId } = useRange()
  const { year: period } = usePeriod()
  const year = Number(period.end.slice(0, 4))
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npDonations.use({ clientId, year })
  const [view, setView] = useState<'gifts' | 'receipts'>('gifts')
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [giving, setGiving] = useState<Gift[] | 'all' | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [taking, setTaking] = useState(false)
  if (!data) return <Spinner />
  const { notice } = data
  const without = data.rows.filter((r) => !r.receipt && (r.kind !== 'fee' || data.feesDeductible))
  const chosen = data.rows.filter((r) => selected.has(r.id) && !r.receipt)
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setDraft(newGift(period))}>Zuwendung erfassen</Button>
  return (
    <>
      {!notice.set
        ? <Callout tone="warn" title="Bescheid des Finanzamts fehlt" actions={<SettingsButton size="sm" label="Eintragen" />}>Zuwendungsbestätigungen brauchen den Freistellungsbescheid, die Anlage zum Körperschaftsteuerbescheid oder den Bescheid nach § 60a AO.</Callout>
        : !notice.valid && <Callout tone="bad" title="Bescheid zu alt für Bestätigungen" actions={<SettingsButton size="sm" label="Neuen Bescheid eintragen" />}>Er galt dafür bis {formatDate(notice.until)} (§ 63 Abs. 5 AO).</Callout>}
      {data.open.length > 0 && <Callout tone="warn" title={`${data.open.length === 1 ? 'Eine gebuchte Spende steht' : `${data.open.length} gebuchte Spenden stehen`} nicht im Verzeichnis`} actions={mayWrite && <Button size="sm" onClick={() => setTaking(true)}>Ansehen</Button>}>Gebucht über {formatEuro(sum(data.open.map((o) => o.amount)))}. Ergänzen Sie Namen und Anschrift.</Callout>}
      <Toolbar>
        <Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'gifts', label: `Zuwendungen ${year}` }, { value: 'receipts', label: 'Bestätigungen' }]} />
        <Spacer />
        <Tools report="spenden" />
        {mayWrite && without.length > 0 && notice.valid && <Button icon={FileCheck2} onClick={() => setGiving('all')}>Alle bestätigen</Button>}
        {add}
      </Toolbar>
      {view === 'gifts' ? (
        <>
          <Stats>
            <Stat label={`Zuwendungen ${year}`} value={formatEuro(data.total)} delta={`${data.rows.length} Zuwendungen, ${new Set(data.rows.map((r) => r.donor)).size} Zuwendende`} />
            <Stat label="Ohne Bestätigung" value={formatEuro(sum(without.map((r) => r.amount)))} delta={`${without.length} Zuwendungen`} />
            <Stat label="Sachspenden" value={formatEuro(sum(data.rows.filter((r) => r.kind === 'goods').map((r) => r.amount)))} />
            <Stat label="Verzicht auf Aufwandsersatz" value={formatEuro(sum(data.rows.filter((r) => r.kind === 'waiver').map((r) => r.amount)))} />
          </Stats>
          <Card flush title="Zuwendungen" actions={chosen.length > 0 && mayWrite && <Button size="sm" look="primary" icon={FileCheck2} onClick={() => setGiving(chosen)}>{chosen.length === 1 ? 'Bestätigung ausstellen' : `Sammelbestätigung über ${chosen.length}`}</Button>}>
            <Table<Gift>
              rows={data.rows} rowKey={(r) => r.id} onRow={(r) => (r.receipt ? setReceipt(r.receipt) : mayWrite && setDraft(r))}
              selection={mayWrite ? { selected, onChange: setSelected, disabled: (r) => r.receipt !== null } : undefined}
              empty={<Empty icon={HeartHandshake} title={`Keine Zuwendungen ${year}`} action={add}>Erfassen Sie Geldspenden, Sachspenden und den Verzicht auf Aufwandsersatz. Daraus entstehen die Zuwendungsbestätigungen.</Empty>}
              columns={[
                { key: 'date', label: 'Datum', type: 'date', width: 96 },
                { key: 'donor', label: 'Zuwendender', render: (r) => <span className="block py-1">{r.donor}<span className="block text-sm text-muted">{[r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Anschrift fehlt'}</span></span> },
                { key: 'kind', label: 'Art', wide: true, value: (r) => donationKinds[r.kind], render: (r) => <span className="block py-1">{donationKinds[r.kind]}{(r.toAssets === 1 || r.goods || r.basis) && <span className="block text-sm text-muted max-w-[44ch] truncate">{r.toAssets ? 'In das Vermögen' : (r.goods ?? r.basis)}</span>}</span> },
                { key: 'receiptNr', label: 'Bestätigung', wide: true, width: 120, render: (r) => (r.receiptNr ? <Badge tone="good">{r.receiptNr}</Badge> : r.kind === 'fee' && !data.feesDeductible ? <span className="text-muted">Nicht abziehbar</span> : <span className="text-muted">Offen</span>) },
                { key: 'amount', label: 'Betrag', type: 'money', total: true },
              ]}
            />
          </Card>
          <p className="text-sm text-muted">Bis {formatEuro(data.simple)} genügt dem Zuwendenden der Kontoauszug zusammen mit einem Beleg des Vereins (§ 50 Abs. 4 EStDV). Eine Sammelbestätigung fasst Geldzuwendungen einer Person zusammen, jede Sachspende braucht ihre eigene.</p>
        </>
      ) : (
        <>
          <Card flush title={`Ausgestellte Bestätigungen ${year}`}>
            <Table<Receipt>
              rows={data.receipts} rowKey={(r) => r.id} onRow={setReceipt}
              empty={<Empty icon={FileCheck2} title={`Keine Bestätigungen ${year}`}>Wählen Sie unter „Zuwendungen“ eine oder mehrere Zeilen derselben Person und stellen Sie die Bestätigung aus.</Empty>}
              columns={[
                { key: 'nr', label: 'Nummer', width: 104 }, { key: 'date', label: 'Datum', type: 'date', width: 96, wide: true },
                { key: 'donor', label: 'Zuwendender' }, { key: 'kind', label: 'Art', wide: true, value: (r) => receiptKind(r.kind) },
                { key: 'state', label: 'Stand', value: (r) => (r.cancelledAt ? 'Zurückgezogen' : 'Gültig'), render: (r) => (r.cancelledAt ? <Badge>Zurückgezogen</Badge> : <Badge tone="good">Gültig</Badge>) },
                { key: 'amount', label: 'Betrag', type: 'money' },
              ]}
            />
          </Card>
          <p className="text-sm text-muted">Zu jeder Bestätigung liegt ein Doppel unter Dokumente, zehn Jahre lang (§ 50 Abs. 7 EStDV). Nummern werden nicht zweimal vergeben.</p>
        </>
      )}
      {draft && <DonationDialog draft={draft} donors={data.donors} onClose={() => setDraft(null)} onReceipt={notice.valid && draft.id ? () => (setGiving(data.rows.filter((r) => r.id === draft.id)), setDraft(null)) : undefined} />}
      {giving === 'all' && <GiveAllDialog year={year} count={without.length} onClose={() => setGiving(null)} />}
      {giving && giving !== 'all' && <GiveDialog gifts={giving} feesDeductible={data.feesDeductible} onClose={() => setGiving(null)} onDone={() => (setGiving(null), setSelected(new Set()))} />}
      {receipt && <ReceiptSheet receipt={receipt} kind={receiptKind(receipt.kind)} onClose={() => setReceipt(null)} />}
      {taking && <OpenGifts rows={data.open} onTake={(d) => (setTaking(false), setDraft(d))} onClose={() => setTaking(false)} />}
    </>
  )
}

function OpenGifts({ rows, onTake, onClose }: { rows: Data['open']; onTake: (draft: Draft) => void; onClose: () => void }) {
  return (
    <Sheet open size="lg" title="Gebuchte Spenden ohne Eintrag" hint="Wählen Sie eine Buchung und ergänzen Sie Namen und Anschrift" onClose={onClose}>
      <Table
        rows={rows} rowKey={(r) => `${r.id}:${r.account}`} onRow={(r) => onTake({ ...newGift({ start: r.date, end: r.date }), date: r.date, kind: r.kind, amount: r.amount, toAssets: Number(r.toAssets), entryId: r.id, donor: (r.text ?? '').replace(/^spende\s+(von\s+)?/i, '') })}
        empty={<Empty title="Alles erfasst">Jede gebuchte Spende steht im Verzeichnis.</Empty>}
        columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'text', label: 'Text' }, { key: 'kind', label: 'Art', wide: true, value: (r) => donationKinds[r.kind] }, { key: 'amount', label: 'Betrag', type: 'money', total: true }]}
      />
    </Sheet>
  )
}
