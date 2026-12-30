import { useState } from 'react'
import { ListChecks, Lock, Split, Wand2 } from 'lucide-react'
import { bwaRow } from '~/core/costing/bwa.ts'
import { formatCents, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Button, Card, Combobox, Dialog, Empty, Field, Fields, Form, SearchInput, Spacer, Table, toast, Toolbar } from '../../kit/index.ts'
import { KeysDialog } from './KeysDialog.tsx'
import { useRange } from './shared.tsx'

type Line = Out<'costing', 'openLines'>[number]

/** Entries that lack a cost centre (1) or a cost unit (2), with the fast ways to give them one. */
export function OpenLines({ dimension }: { dimension: 1 | 2 }) {
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const lines = api.costing.openLines.use({ ...range, dimension })
  const keys = api.costing.keys.use(dimension === 1 && { clientId: range.clientId })
  const rules = api.costing.rules.use(dimension === 1 && { clientId: range.clientId })
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [target, setTarget] = useState('')
  const [dialog, setDialog] = useState<'split' | 'rules' | null>(null)
  const word = dimension === 1 ? 'Kostenstelle' : 'Kostenträger'
  const found = lines.data?.filter((l) => !search || `${l.account} ${l.accountName} ${l.text} ${l.doc1} ${formatCents(l.amount)}`.toLowerCase().includes(search.toLowerCase()))
  const chosen = found?.filter((l) => selected.has(keyOf(l))) ?? []
  const entries = [...new Set(chosen.map((l) => l.id))]
  const done = () => (setSelected(new Set()), setDialog(null))
  const assign = api.costing.assign.useMutation({ success: (r) => `${r.entries} ${r.entries === 1 ? 'Buchung' : 'Buchungen'} zugeordnet`, onSuccess: done })
  const apply = api.costing.applyRules.useMutation({ onSuccess: (r) => toast(r.entries ? `${r.entries} Buchungen nach Regel zugeordnet` : 'Für diese Konten gibt es keine Regel') })
  const split = keys.data?.filter((k) => k.kind !== 'costs') ?? []
  const take = () => {
    const key = target.startsWith('S') ? Number(target.slice(1)) : null
    if (!target || entries.length === 0) return
    assign.mutate({ clientId: range.clientId, entries, ...(key ? { keyId: key } : dimension === 1 ? { cost1: target } : { cost2: target }) })
  }
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Konto, Text, Betrag" />
        <Spacer />
        {mayWrite && (
          <>
            {dimension === 1 && <Button icon={ListChecks} onClick={() => setDialog('rules')}>Regeln</Button>}
            {dimension === 1 && <Button icon={Wand2} busy={apply.isPending} disabled={!rules.data?.length || !lines.data?.length} onClick={() => apply.mutate(range)}>Regeln anwenden</Button>}
            <Button icon={Split} disabled={!entries.length} onClick={() => setDialog('split')}>Aufteilen</Button>
            <div className="w-56">
              <TargetInput dimension={dimension} value={target} onChange={setTarget} keys={split} />
            </div>
            <Button look="primary" disabled={!entries.length || !target} busy={assign.isPending} onClick={take}>Zuordnen</Button>
          </>
        )}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table<Line>
          rows={found} rowKey={keyOf} height="calc(100dvh - 260px)"
          selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={ListChecks} title={search ? 'Nichts gefunden' : `Alles hat ${dimension === 1 ? 'eine' : 'einen'} ${word}`}>{!search && (dimension === 1 ? 'Kosten ohne Kostenstelle erscheinen hier. Material fehlt in der Liste, denn es gehört direkt zum Kostenträger.' : 'Erlöse, Material und Löhne ohne Kostenträger erscheinen hier.')}</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 },
            { key: 'account', label: 'Konto', render: (l) => <span title={l.accountName}>{l.account}<span className="text-muted max-md:hidden"> {l.accountName.slice(0, 32)}</span></span> },
            { key: 'text', label: 'Text', render: (l) => <span className="inline-flex items-center gap-1.5">{l.text}{l.locked && <Lock size={12} className="text-faint shrink-0" aria-label="Festgeschrieben" />}</span> },
            { key: 'row', label: 'Kostenart', wide: true, value: (l) => bwaRow(l.row)?.label },
            { key: 'cost', label: dimension === 1 ? 'Kostenträger' : 'Kostenstelle', wide: true, value: (l) => (dimension === 1 ? l.cost2 : l.cost1) },
            { key: 'amount', label: 'Betrag', type: 'money', total: true },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Festgeschriebene Buchungen bleiben unverändert: Die neue Zuordnung gilt nur für die Kostenrechnung und steht im Protokoll.</p>
      {dialog === 'split' && <KeysDialog dimension={dimension} entries={entries} title={entries.length === 1 ? 'Buchung aufteilen' : `${entries.length} Buchungen aufteilen`} hint={`${formatCents(sum(chosen.map((l) => l.amount)))} Euro`} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'rules' && <Rules onClose={() => setDialog(null)} suggestion={chosen[0]?.account} />}
    </>
  )
}
const keyOf = (l: Line) => `${l.id}:${l.account}`

/** A centre, or a distribution key written as "S" and its id. */
function TargetInput({ dimension, value, onChange, keys }: { dimension: 1 | 2; value: string; onChange: (v: string) => void; keys: { id: number; name: string }[] }) {
  const { clientId } = useRange()
  const { data } = api.costing.centers.use({ clientId, dimension })
  const options = [...(data ?? []).filter((c) => c.active).map((c) => ({ value: c.nr, label: c.name })), ...keys.map((k) => ({ value: `S${k.id}`, label: k.name, note: 'Schlüssel' }))]
  return <Combobox value={value} onChange={onChange} options={options} placeholder={dimension === 1 ? 'Kostenstelle oder Schlüssel' : 'Kostenträger'} aria-label="Ziel" />
}

/** Fixed cost centre or key per account; new entries follow it by themselves. */
function Rules({ onClose, suggestion }: { onClose: () => void; suggestion?: string }) {
  const { clientId } = useRange()
  const rules = api.costing.rules.use({ clientId })
  const keys = api.costing.keys.use({ clientId })
  const accounts = api.ledger.accounts.use({ clientId })
  const [account, setAccount] = useState(suggestion ?? '')
  const [target, setTarget] = useState('')
  const save = api.costing.saveRule.useMutation({ success: 'Regel gespeichert', onSuccess: () => (setAccount(''), setTarget('')) })
  const remove = api.costing.removeRule.useMutation({ success: 'Regel gelöscht' })
  const submit = () => account && target && save.mutate({ clientId, account, cost1: target.startsWith('S') ? null : target, cost2: null, keyId: target.startsWith('S') ? Number(target.slice(1)) : null })
  return (
    <Dialog open size="lg" title="Regeln je Konto" hint="Neue Buchungen ohne Kostenstelle bekommen sie von hier." onClose={onClose}>
      <Form onSubmit={submit}>
        <Fields columns={3}>
          <Field label="Konto"><AccountInput only="ledger" value={account} onChange={setAccount} /></Field>
          <Field label="Kostenstelle oder Schlüssel"><TargetInput dimension={1} value={target} onChange={setTarget} keys={(keys.data ?? []).filter((k) => k.kind !== 'costs')} /></Field>
          <div className="self-end"><Button look="primary" type="submit" disabled={!account || !target} busy={save.isPending}>Regel speichern</Button></div>
        </Fields>
      </Form>
      <div className="mt-4 -mx-3">
        <Table
          rows={rules.data} rowKey={(r) => r.account} empty={<Empty title="Noch keine Regeln">Zum Beispiel: Miete immer auf Gebäude, Löhne nach einem Schlüssel.</Empty>}
          columns={[
            { key: 'account', label: 'Konto', render: (r) => `${r.account} ${accounts.data?.find((a) => a.nr === r.account)?.name ?? ''}` },
            { key: 'target', label: 'Ziel', value: (r) => r.cost1 ?? `Schlüssel ${keys.data?.find((k) => k.id === r.keyId)?.name ?? ''}` },
            { key: 'remove', label: '', width: 90, render: (r) => <Button size="sm" look="quiet" onClick={() => remove.mutate({ clientId, account: r.account })}>Löschen</Button> },
          ]}
        />
      </div>
    </Dialog>
  )
}
