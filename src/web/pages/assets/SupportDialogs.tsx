import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { AccountInput, Button, Callout, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, Switch, TextInput } from '../../kit/index.ts'
import type { DeductionRow, Deductions } from './Support.tsx'

export function DeductionDialog({ profit, onClose }: { profit: number; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [i, set] = useState({ name: '', planned: null as number | null, amount: null as number | null, profit: profit as number | null, note: '' })
  const limit = api.assets.deductionLimit.use(i.planned ? { clientId: client.id, fiscalYearId: year.id, planned: i.planned, profit: i.profit ?? 0 } : false).data
  const amount = i.amount ?? limit?.allowed ?? null
  const save = api.assets.saveDeduction.useMutation({ success: 'Abzugsbetrag gebildet', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`Investitionsabzugsbetrag ${year.name}`} hint="Bis 50 % der geplanten Kosten, außerhalb der Buchführung abgezogen"
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="iab" busy={save.isPending} disabled={!i.planned || !amount}>Bilden</Button></>}>
      <Form id="iab" className="grid grid-cols-1 gap-4" onSubmit={() => i.planned && amount && save.mutate({ clientId: client.id, fiscalYearId: year.id, name: i.name, planned: i.planned, amount, profit: i.profit ?? 0, note: i.note || null })}>
        <Fields>
          <Field label="Geplante Anschaffung" className="sm:col-span-2"><TextInput value={i.name} onChange={(name) => set({ ...i, name })} placeholder="Etwa neue Maschinen" /></Field>
          <Field label="Voraussichtliche Kosten netto"><MoneyInput value={i.planned} onChange={(planned) => set({ ...i, planned })} /></Field>
          <Field label="Steuerlicher Gewinn vor Abzug" hint="Vorschlag aus der Buchführung bis heute"><MoneyInput value={i.profit} onChange={(v) => set({ ...i, profit: v })} /></Field>
          <Field label="Abzugsbetrag" hint={limit ? `Höchstens ${formatEuro(limit.allowed)}` : undefined}><MoneyInput value={amount} onChange={(v) => set({ ...i, amount: v })} /></Field>
          <Field label="Notiz"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
        </Fields>
        {limit?.reasons.map((r) => <Callout key={r} tone="warn">{r}</Callout>)}
        {limit && limit.allowed > 0 && <p className="text-sm text-muted">Die Anschaffung muss bis {formatDate(limit.to)} folgen, sonst wird der Abzug für {year.name} rückgängig gemacht und verzinst.</p>}
      </Form>
    </Dialog>
  )
}

export function UseDialog({ deduction: d, assets, onClose }: { deduction: DeductionRow; assets: Deductions['assets']; onClose: () => void }) {
  const client = useClient()
  const fit = assets.filter((a) => a.since >= d.from && a.since <= d.to)
  const [i, set] = useState({ assetId: fit.length === 1 ? fit[0]!.id : (null as number | null), amount: null as number | null, reduce: true })
  const asset = fit.find((a) => a.id === i.assetId)
  const amount = i.amount ?? (asset ? Math.min(d.open, Math.floor(asset.cost / 2)) : null)
  const save = api.assets.useDeduction.useMutation({ success: 'Verwendet', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Für eine Anlage verwenden" hint={`${d.name}, noch offen ${formatEuro(d.open)}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="use" busy={save.isPending} disabled={!asset || !amount}>Verwenden</Button></>}>
      <Form id="use" className="grid grid-cols-1 gap-4" onSubmit={() => asset && amount && save.mutate({ clientId: client.id, id: d.id, assetId: asset.id, amount, reduction: i.reduce ? amount : 0 })}>
        {fit.length === 0 && <Callout tone="warn" title={`Keine bewegliche Anlage vom ${formatDate(d.from)} bis ${formatDate(d.to)} im Verzeichnis.`}>Bitte zuerst die Anschaffung erfassen.</Callout>}
        <Fields>
          <Field label="Anlage" className="sm:col-span-2"><Select value={i.assetId} onChange={(id) => set({ ...i, assetId: id || null, amount: null })} empty="Bitte wählen" options={fit.map((a) => ({ value: a.id, label: `${a.number} ${a.name}, ${formatEuro(a.cost)}` }))} /></Field>
          <Field label="Hinzurechnung" hint={asset ? `Höchstens die Hälfte der Kosten von ${formatEuro(asset.cost)}` : undefined}><MoneyInput value={amount} onChange={(v) => set({ ...i, amount: v })} /></Field>
        </Fields>
        <Switch checked={i.reduce} onChange={(reduce) => set({ ...i, reduce })} label="Anschaffungskosten steuerlich um denselben Betrag kürzen" hint="§ 7g Abs. 2 Satz 3 EStG. Der Gewinn bleibt so im Jahr der Anschaffung gleich, die spätere Abschreibung sinkt." />
        {asset && amount && <p className="text-sm text-muted">Gewinn {asset.yearName}: Hinzurechnung {formatEuro(amount)}{i.reduce && `, Kürzung ${formatEuro(-amount)}. Die Abschreibung rechnet dann mit ${formatEuro(asset.cost - amount)}`}.</p>}
      </Form>
    </Dialog>
  )
}

export function DissolveDialog({ deduction: d, onClose }: { deduction: DeductionRow; onClose: () => void }) {
  const client = useClient()
  const [i, set] = useState({ amount: d.open as number | null, taxRate: (client.corporation ? 30 : 35) as number | null, assessed: today(), note: '' })
  const cost = api.assets.reversalInterest.use({ clientId: client.id, id: d.id, amount: i.amount ?? 0, taxRate: i.taxRate ?? 0, assessed: i.assessed }).data
  const save = api.assets.dissolveDeduction.useMutation({ success: 'Aufgelöst', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Abzugsbetrag auflösen" hint={`Der Abzug fällt rückwirkend für ${d.yearName} weg. Der Bescheid dieses Jahres wird geändert.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="dissolve" busy={save.isPending} disabled={!i.amount}>Auflösen</Button></>}>
      <Form id="dissolve" className="grid grid-cols-1 gap-4" onSubmit={() => i.amount && save.mutate({ clientId: client.id, id: d.id, amount: i.amount, note: i.note || null })}>
        <Fields columns={3}>
          <Field label="Betrag"><MoneyInput value={i.amount} onChange={(amount) => set({ ...i, amount })} /></Field>
          <Field label="Steuersatz in Prozent"><NumberInput value={i.taxRate} onChange={(taxRate) => set({ ...i, taxRate })} /></Field>
          <Field label="Bescheid erwartet am"><DateInput value={i.assessed} onChange={(assessed) => assessed && set({ ...i, assessed })} /></Field>
          <Field label="Grund" className="sm:col-span-2 lg:col-span-3"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
        </Fields>
        {cost && <p className="text-sm">Nachzahlung etwa <strong>{formatEuro(cost.tax)}</strong> und {cost.months ? <><strong>{formatEuro(cost.interest)}</strong> Zinsen für {cost.months} {cost.months === 1 ? 'Monat' : 'Monate'} ab {formatDate(cost.from)}</> : <>keine Zinsen, sie laufen erst ab {formatDate(cost.from)}</>}. <span className="text-muted">0,15 % je Monat (§ 233a, § 238 AO).</span></p>}
      </Form>
    </Dialog>
  )
}

export function GrantDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const { data } = api.assets.list.use({ clientId: client.id, fiscalYearId: year.id })
  const assets = data?.filter((a) => a.state === 'active') ?? []
  const [i, set] = useState({ assetId: null as number | null, date: today() > year.end ? year.end : today(), amount: null as number | null, method: 'reduce' as 'reduce' | 'special', giver: '', contra: '', note: '' })
  const save = api.assets.saveGrant.useMutation({ success: 'Zuschuss erfasst', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Zuschuss zu einer Anlage"
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="grant" busy={save.isPending} disabled={!i.assetId || !i.amount}>Erfassen</Button></>}>
      <Form id="grant" className="grid grid-cols-1 gap-4" onSubmit={() => i.assetId && i.amount && save.mutate({ clientId: client.id, assetId: i.assetId, date: i.date, amount: i.amount, method: i.method, giver: i.giver || null, note: i.note || null, contra: i.contra || null })}>
        <Fields>
          <Field label="Anlage" className="sm:col-span-2"><Select value={i.assetId} onChange={(id) => set({ ...i, assetId: id || null })} empty="Bitte wählen" options={assets.map((a) => ({ value: a.id, label: `${a.number} ${a.name}` }))} /></Field>
          <Field label="Zugesagt am"><DateInput value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
          <Field label="Betrag"><MoneyInput value={i.amount} onChange={(amount) => set({ ...i, amount })} /></Field>
          <Field label="Geldgeber"><TextInput value={i.giver} onChange={(giver) => set({ ...i, giver })} /></Field>
          <Field label="Gegenkonto" hint="Bank oder Forderung. Leer: ohne Buchung"><AccountInput value={i.contra} onChange={(contra) => set({ ...i, contra })} /></Field>
        </Fields>
        <div><Segmented value={i.method} onChange={(method) => set({ ...i, method })} label="Behandlung" items={[{ value: 'reduce', label: 'Kosten mindern' }, { value: 'special', label: 'Sonderposten bilden' }]} /></div>
        <p className="text-sm text-muted">{i.method === 'reduce' ? 'Die Anschaffungskosten sinken, die Abschreibung wird kleiner. Steuerlich besteht ein Wahlrecht zwischen Minderung und sofortiger Betriebseinnahme (R 6.5 EStR).' : 'Die Anlage behält ihre vollen Kosten. Der Sonderposten löst sich im Gleichschritt mit der Abschreibung auf, die Läufe buchen das mit.'}</p>
      </Form>
    </Dialog>
  )
}
