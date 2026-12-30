import { useState } from 'react'
import type { Target } from '~/core/industry/nonprofit/spheres.ts'
import { api } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Button, Empty, Field, Money, Sheet, Spinner, Table } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { type Key, TargetBadge, TargetSelect } from './shared.tsx'

const sources = { entry: 'einzeln', center: 'Kostenstelle', account: 'Konto', usual: 'Vorgabe' }

/** Entries of an account, or everything without a sphere; the chosen ones get one of their own. */
export function LinesSheet({ account, keys, onClose }: { account: { account: string; name: string } | null; keys: Key[]; onClose: () => void }) {
  const { clientId, fiscalYearId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npLines.use({ clientId, fiscalYearId, account: account?.account ?? null })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [target, setTarget] = useState<Target | null>(null)
  const assign = api.industry.npAssignEntries.useMutation({ success: 'Zugeordnet', onSuccess: () => setSelected(new Set()) })
  const send = (to: Target | null) => assign.mutate({ clientId, entryIds: [...new Set([...selected].map((k) => Number(String(k).split(':')[0])))], target: to })
  return (
    <Sheet
      open size="lg" title={account ? `${account.account} ${account.name}` : 'Buchungen ohne Bereich'} hint={mayWrite ? 'Wählen Sie Buchungen, die in einen anderen Bereich gehören' : undefined} onClose={onClose}
      footer={mayWrite && data && data.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 w-full">
          <div className="grow min-w-[200px]"><Field label={`${selected.size === 1 ? 'Eine Buchung' : `${selected.size} Buchungen`} zuordnen`}><TargetSelect label="Bereich" value={target} keys={keys} onChange={setTarget} empty="Bereich wählen" /></Field></div>
          {data.some((l) => l.source === 'entry' && selected.has(`${l.entryId}:${l.account}`)) && <Button onClick={() => send(null)}>Einzelne Zuordnung aufheben</Button>}
          <Button look="primary" disabled={!selected.size || !target} busy={assign.isPending} onClick={() => target && send(target)}>Zuordnen</Button>
        </div>
      )}
    >
      {!data ? <Spinner /> : (
        <Table
          rows={data} rowKey={(l) => `${l.entryId}:${l.account}`} selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty title="Alles zugeordnet">Jede Einnahme und Ausgabe dieses Jahres hat einen Bereich.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 96 },
            { key: 'text', label: 'Text', render: (l) => <span className="block py-1">{l.text || l.name}{!account && <span className="block text-sm text-muted">{l.account} {l.name}</span>}</span> },
            { key: 'target', label: 'Bereich', sortable: false, wide: true, render: (l) => <span className="flex items-center gap-2"><TargetBadge target={l.target} keys={keys} />{l.source && <span className="text-sm text-muted">{sources[l.source]}</span>}</span> },
            { key: 'amount', label: 'Betrag', type: 'money', render: (l) => <Money cents={l.amount} signed /> },
          ]}
        />
      )}
    </Sheet>
  )
}
