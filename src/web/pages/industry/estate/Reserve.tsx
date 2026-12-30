import { useState } from 'react'
import { FileText, Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { sum } from '~/core/money.ts'
import { useClient } from '../../../context.tsx'
import { Button, Card, Dialog, Facts, Field, Fields, Form, Money, MoneyInput, TextInput } from '../../../kit/index.ts'
import { file } from './shared.tsx'
import type { Data, Loaded } from './Statement.tsx'

/** Vermögensbericht of an owners' association, § 28 Abs. 4 WEG. */
export function Reserve({ s, edit, saving, onSave }: { s: Loaded; edit: boolean; saving: boolean; onSave: (data: Data) => void }) {
  const client = useClient()
  const [open, setOpen] = useState(false)
  const r = s.reserve!
  return (
    <Card title="Vermögensbericht" actions={<>{s.id && <Button icon={FileText} href={file(client.id, `assets/${s.id}`)}>PDF</Button>}{edit && <Button onClick={() => setOpen(true)}>Ändern</Button>}</>}>
      <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
        <Facts items={[[`Rücklage am ${formatDate(s.from)}`, <Money cents={r.opening} />], ['Beiträge eingegangen', <Money cents={r.paid} />], ['Zinsen', <Money cents={r.interest} />], ['Entnommen', <Money cents={-r.spent} />], [`Rücklage am ${formatDate(s.to)}`, <strong><Money cents={r.closing} /></strong>]]} />
        <Facts items={[['Ausstehende Beiträge', <Money cents={r.missing} blankZero />], ...s.data.assets.map((a): [string, React.ReactNode] => [a.text, <Money cents={a.amount} />]), ['Vermögen der Gemeinschaft', <strong><Money cents={r.closing + r.missing + sum(s.data.assets.map((a) => a.amount))} /></strong>]]} />
      </div>
      <p className="text-muted mt-3">Der Verwalter stellt den Bericht nach jedem Kalenderjahr allen Eigentümern zur Verfügung (§ 28 Abs. 4 WEG).</p>
      {open && <ReserveForm s={s} saving={saving} onSave={(data) => (onSave(data), setOpen(false))} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ReserveForm({ s, saving, onSave, onClose }: { s: Loaded; saving: boolean; onSave: (data: Data) => void; onClose: () => void }) {
  const [reserve, setReserve] = useState<Record<'opening' | 'interest' | 'spent', number | null>>(s.data.reserve)
  const [assets, setAssets] = useState(s.data.assets.map((a, key) => ({ ...a, key, amount: a.amount as number | null })))
  const change = (key: number, part: Partial<(typeof assets)[number]>) => setAssets(assets.map((a) => (a.key === key ? { ...a, ...part } : a)))
  return (
    <Dialog open title="Rücklage und Vermögen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reserve" busy={saving}>Speichern</Button></>}>
      <Form id="reserve" onSubmit={() => onSave({ ...s.data, reserve: { opening: reserve.opening ?? 0, interest: reserve.interest ?? 0, spent: reserve.spent ?? 0 }, assets: assets.filter((a) => a.text.trim()).map((a) => ({ text: a.text, amount: a.amount ?? 0 })) })}>
        <Fields columns={3}>
          <Field label={`Stand ${formatDate(s.from)}`}><MoneyInput value={reserve.opening} onChange={(opening) => setReserve({ ...reserve, opening })} /></Field>
          <Field label="Zinsen"><MoneyInput value={reserve.interest} onChange={(interest) => setReserve({ ...reserve, interest })} /></Field>
          <Field label="Entnommen"><MoneyInput value={reserve.spent} onChange={(spent) => setReserve({ ...reserve, spent })} /></Field>
        </Fields>
        <h3 className="font-semibold mt-5 mb-1">Weiteres Vermögen und Schulden</h3>
        <p className="text-muted mb-3">Zum Beispiel Bankguthaben, Forderungen, größere Gegenstände. Schulden mit Minus.</p>
        <div className="grid gap-2">
          {assets.map((a) => (
            <div key={a.key} className="flex items-center gap-2">
              <TextInput aria-label="Posten" value={a.text} onChange={(text) => change(a.key, { text })} />
              <MoneyInput aria-label="Betrag" className="max-w-36" value={a.amount} onChange={(amount) => change(a.key, { amount })} />
              <Button look="quiet" icon={Trash2} aria-label="Posten entfernen" onClick={() => setAssets(assets.filter((x) => x.key !== a.key))} />
            </div>
          ))}
        </div>
        <Button className="mt-3" icon={Plus} onClick={() => setAssets([...assets, { key: Date.now(), text: '', amount: null }])}>Posten hinzufügen</Button>
      </Form>
    </Dialog>
  )
}
