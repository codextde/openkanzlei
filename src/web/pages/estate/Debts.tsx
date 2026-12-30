import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { estateCostsLumpSum } from '~/core/tax/estate/params.ts'
import { debtValue, nameOf } from '~/core/tax/estate/pieces.ts'
import { type Debt, type DebtKind, debtKinds, emptyDebt, type Estate, estateDebtKinds, giftDebtKinds } from '~/core/tax/estate/types.ts'
import { Button, Callout, Card, Checkbox, Empty, Field, Fields, Menu, Select, Sheet } from '../../kit/index.ts'
import { Cash } from '../advisory/shared.tsx'
import { type Editing, Group, ItemRow, newId, PartsInput, personName, replaced, RightFields, Text } from './shared.tsx'

const costs: DebtKind[] = ['funeral', 'grave', 'graveCare', 'settlement', 'reimbursed']
const rights: DebtKind[] = ['annuity', 'usufruct', 'legacy']

export function Debts({ e, r, set, locked }: Editing) {
  const [open, setOpen] = useState<string | null>(null)
  const death = e.kind === 'death'
  const kinds = Object.keys(death ? estateDebtKinds : giftDebtKinds) as DebtKind[]
  const add = (kind: DebtKind) => {
    const id = newId()
    set({ debts: [...e.debts, { ...emptyDebt(id, kind), right: kind === 'annuity' || kind === 'usufruct' ? { yearly: 0, until: 'life', sex: 'f' } : null, asset: kind === 'usufruct' ? (e.assets[0]?.id ?? '') : '' }] })
    setOpen(id)
  }
  const shown = e.debts.find((d) => d.id === open)
  const value = (d: Debt) => (d.kind === 'reimbursed' ? -d.value : debtValue(e, d, r))
  const asset = (id: string) => { const a = e.assets.find((x) => x.id === id); return a && nameOf(e, a) }
  const button = !locked && <Menu trigger={(p) => <Button {...p} size="sm" look={e.debts.length ? 'plain' : 'primary'} icon={Plus}>{death ? 'Schuld' : 'Last'}</Button>} items={kinds.map((kind) => ({ label: debtKinds[kind], onSelect: () => add(kind) }))} />
  return (
    <>
      <Card flush title={death ? 'Nachlassverbindlichkeiten' : 'Übernommene Schulden, Auflagen, Kosten'} actions={e.debts.length > 0 && button}>
        {!e.debts.length && <Empty title={death ? 'Noch keine Schulden eingetragen' : 'Keine Schulden und Auflagen eingetragen'} action={button}>{death ? 'Dazu gehören auch Bestattung, Vermächtnisse und geltend gemachte Pflichtteile.' : 'Nießbrauch, Renten und übernommene Darlehen mindern die Schenkung.'}</Empty>}
        <ul>
          {kinds.flatMap((kind) => e.debts.filter((d) => d.kind === kind)).map((d) => (
            <ItemRow key={d.id} title={d.name || debtKinds[d.kind]} value={formatEuro(value(d))} onClick={() => setOpen(d.id)}
              sub={[d.name ? debtKinds[d.kind] : '', d.receiver ? `an ${personName(e, d.receiver)}` : d.creditor, d.asset ? `gehört zu ${asset(d.asset) ?? ''}` : '', d.to.length ? `trägt ${d.to.map((p) => personName(e, p.who)).join(', ')}` : ''].filter(Boolean).join(', ')} />
          ))}
        </ul>
      </Card>
      {death && <Callout title={`Pauschbetrag für Erbfallkosten ${formatEuro(estateCostsLumpSum(e.date))}`}>Er gilt einmal je Erbfall und ohne Nachweis. Nur höhere Kosten für Bestattung, Grab und Regelung des Nachlasses sind einzeln einzutragen (§ 10 Abs. 5 Nr. 3 ErbStG).</Callout>}
      {shown && <DebtSheet key={shown.id} e={e} r={r} d={shown} locked={locked} set={set} onClose={() => setOpen(null)} onRemove={() => { setOpen(null); set({ debts: e.debts.filter((x) => x.id !== shown.id) }) }} />}
    </>
  )
}

function DebtSheet({ e, r, d, locked, set, onRemove, onClose }: { e: Estate; r: Editing['r']; d: Debt; locked: boolean; set: Editing['set']; onRemove: () => void; onClose: () => void }) {
  const change = (c: Partial<Debt>) => set({ debts: replaced(e.debts, d.id, c) })
  const cost = costs.includes(d.kind) || d.kind === 'costs' || d.kind === 'advice'
  const claim = d.kind === 'legacy' || d.kind === 'compulsory'
  const asset = r.assets.find((v) => v.asset.id === d.asset)
  return (
    <Sheet open size="lg" onClose={onClose} title={d.name || debtKinds[d.kind]} hint={debtKinds[d.kind]} footer={<>{!locked && <Button look="quiet" icon={Trash2} onClick={onRemove}>Entfernen</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <fieldset disabled={locked} className="grid gap-6">
        <Fields>
          <Text label="Bezeichnung" value={d.name} onChange={(name) => change({ name })} placeholder={debtKinds[d.kind]} />
          {claim ? <Field label="Berechtigt"><Select value={d.receiver} empty="nicht in diesem Fall" onChange={(receiver) => change({ receiver })} options={e.acquirers.map((a) => ({ value: a.id, label: personName(e, a.id) }))} /></Field> : <Text label={cost ? 'Zahlungsempfänger' : 'Gläubiger, Berechtigter'} value={d.creditor} onChange={(creditor) => change({ creditor })} />}
          {!d.right && <Cash label={d.kind === 'graveCare' ? 'Übliche Kosten im Jahr' : 'Betrag'} hint={d.kind === 'graveCare' ? 'angesetzt mit dem 9,3-Fachen' : d.kind === 'compulsory' ? 'nur, wenn geltend gemacht' : undefined} value={d.value} onChange={(value) => change({ value })} />}
          {!cost && <Field label="Gehört zu" hint="Schulden befreiter Gegenstände sind nur gekürzt abziehbar (§ 10 Abs. 6 ErbStG)."><Select value={d.asset} empty="keinem einzelnen Gegenstand" onChange={(id) => change({ asset: id })} options={e.assets.map((a) => ({ value: a.id, label: nameOf(e, a) }))} /></Field>}
        </Fields>
        {rights.includes(d.kind) && (
          <div className="grid gap-3">
            <Checkbox checked={d.right !== null} onChange={(on) => change({ right: on ? { yearly: 0, until: 'life', sex: 'f' } : null })} label="Laufende Leistung oder Nutzung, Kapitalwert berechnen" />
            {d.right && <RightFields value={d.right} date={e.date} asset={d.kind === 'annuity' ? undefined : asset?.value} onChange={(right) => change({ right })} />}
          </div>
        )}
        <Group title="Wer es trägt"><PartsInput e={e} value={d.to} onChange={(to) => change({ to })} none={d.asset && asset?.asset.to.length ? 'Wer den Gegenstand bekommt.' : e.kind === 'death' ? 'Alle Erben nach ihren Erbteilen.' : 'Alle Beschenkten nach ihren Anteilen.'} /></Group>
      </fieldset>
    </Sheet>
  )
}
