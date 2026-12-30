import { useState } from 'react'
import { FileText } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { costKeys } from '~/core/industry/estate/costs.ts'
import { formatEuro } from '~/core/money.ts'
import { useClient } from '../../../context.tsx'
import { Button, Card, Facts, Field, Money, MoneyInput, Sheet, Table } from '../../../kit/index.ts'
import { file, Lines } from './shared.tsx'
import type { Data, Loaded } from './Statement.tsx'

export function PartySheet({ s, index, edit, saving, onSave, onClose }: { s: Loaded; index: number; edit: boolean; saving: boolean; onSave: (data: Data) => void; onClose: () => void }) {
  const client = useClient()
  const p = s.parties[index]!
  const typed = p.leaseId !== null ? s.data.advances[p.leaseId] : undefined
  const [advances, setAdvances] = useState<number | null>(p.advances)
  const [typing, setTyping] = useState(false)
  const weg = s.object.kind === 'weg'
  return (
    <Sheet
      open size="lg" title={p.partner ?? `${p.unit} stand leer`} hint={`${p.unit}, ${formatDate(p.from)} bis ${formatDate(p.to)}`} onClose={onClose}
      footer={p.leaseId !== null && s.id && <Button look="primary" icon={FileText} href={file(client.id, `letter/${s.id}/${index}`)}>Brief ansehen</Button>}
    >
      <div className="grid gap-4">
        <Card flush title="Anteile">
          <Table
            rows={s.settled.lines.map((l, k) => ({ ...l, share: p.shares[k]! }))} rowKey={(l) => l.id}
            columns={[{ key: 'text', label: 'Kostenart', render: (l) => <Lines main={l.text} sub={costKeys[l.key]} /> }, { key: 'amount', label: 'Ganzes Haus', type: 'money', wide: true, value: (l) => l.amount - l.landlordCut }, { key: 'share', label: 'Anteil', type: 'money', total: true }]}
          />
        </Card>
        {p.leaseId !== null && (
          <Card title="Ergebnis">
            <Facts items={[['Kosten', <Money cents={p.total} />], [weg ? 'Beschlossene Vorschüsse' : 'Eingegangene Vorauszahlungen', <Money cents={-p.advances} />], [p.balance > 0 ? 'Zahlt nach' : 'Bekommt zurück', <strong><Money cents={Math.abs(p.balance)} /></strong>], ['Vorauszahlung künftig im Monat', !weg && p.next > 0 && `${formatEuro(p.next)}`], ['Lohn für Dienste, § 35a EStG', p.services > 0 && <Money cents={p.services} />], ['Lohn für Handwerker, § 35a EStG', p.craftsmen > 0 && <Money cents={p.craftsmen} />]]} />
            {!weg && p.claimed !== p.advances && typed === undefined && <p className="text-muted mt-3">Verlangt waren {formatEuro(p.claimed)}. In der Abrechnung zählt nur, was bezahlt ist.</p>}
            {edit && !typing && <Button className="mt-4" onClick={() => setTyping(true)}>{weg ? 'Vorschüsse' : 'Vorauszahlungen'} von Hand eintragen</Button>}
            {edit && typing && (
              <form className="flex items-end gap-2 mt-4" onSubmit={(e) => (e.preventDefault(), onSave({ ...s.data, advances: { ...s.data.advances, [p.leaseId!]: advances ?? 0 } }), setTyping(false))}>
                <Field label={weg ? 'Vorschüsse von Hand' : 'Vorauszahlungen von Hand'} className="flex-1 max-w-60"><MoneyInput autoFocus value={advances} onChange={setAdvances} /></Field>
                <Button type="submit" busy={saving} disabled={advances === p.advances}>Übernehmen</Button>
                {typed !== undefined && <Button look="quiet" onClick={() => { const { [p.leaseId!]: _, ...rest } = s.data.advances; onSave({ ...s.data, advances: rest }); setTyping(false) }}>Aus den Büchern</Button>}
              </form>
            )}
          </Card>
        )}
      </div>
    </Sheet>
  )
}
