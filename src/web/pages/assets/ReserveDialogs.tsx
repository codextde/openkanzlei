import { useState } from 'react'
import { type ReserveKind, type ReserveObject, reserveSources } from '~/core/assets/reserves.ts'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, Select, TextInput } from '../../kit/index.ts'
import { ActionFrame } from './Actions.tsx'
import { useMainBook } from './parts.tsx'

export type Reserves = Out<'assets', 'reserves'>
export type ReserveDetail = Out<'assets', 'reserve'>

const kindNames: Record<ReserveKind, string> = { gain: '§ 6b EStG: Verkauf von Grund und Boden oder Gebäude', shares: '§ 6b Abs. 10 EStG: Verkauf von Anteilen', replacement: 'R 6.6 EStR: Ersatz nach Brand, Diebstahl oder Enteignung', damage: 'R 6.6 Abs. 7 EStR: Reparatur nach einem Schaden' }
export const objectNames: Record<ReserveObject, string> = { land: 'Grund und Boden', growth: 'Aufwuchs', building: 'Gebäude', vessel: 'Binnenschiff', shares: 'Anteile an Kapitalgesellschaften', movable: 'Bewegliches Wirtschaftsgut' }

export function ReserveDialog({ from, onClose }: { from?: Reserves['candidates'][number]; onClose: () => void }) {
  const client = useClient()
  const main = useMainBook()
  const { year } = usePeriod()
  const [i, set] = useState({
    kind: from?.kinds[0] ?? ('gain' as ReserveKind), sold: from?.sold ?? ('land' as ReserveObject), name: from?.name ?? '', date: from?.date ?? (today() > year.end ? year.end : today()), assetId: from?.assetId ?? null,
    price: (from?.price ?? null) as number | null, costs: null as number | null, bookValue: (from?.bookValue ?? null) as number | null, amount: null as number | null, carried: false, urban: false, reason: '', note: '',
  })
  const damage = i.kind === 'damage'
  const gain = Math.max(0, damage ? (i.price ?? 0) : (i.price ?? 0) - (i.costs ?? 0) - (i.bookValue ?? 0))
  const amount = i.amount ?? gain
  const input = { ...i, clientId: client.id, price: i.price ?? 0, costs: i.costs ?? 0, bookValue: i.bookValue ?? 0, amount, reason: i.reason || null, note: i.note || null }
  const other = i.kind === 'replacement' || damage
  const ready = i.name.trim().length > 1 && amount > 0 && (!other || i.reason.trim().length > 2)
  const save = api.assets.saveReserve.useMutation({ success: 'Rücklage gebildet', onSuccess: onClose })
  const preview = api.assets.saveReserve.use(ready && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  const kinds = from ? from.kinds : (Object.keys(kindNames) as ReserveKind[]).filter((k) => k !== 'shares' || !client.corporation)
  return (
    <ActionFrame title="Steuerliche Rücklage" hint="Der Gewinn wird nur steuerlich aufgeschoben, bis ein neues Wirtschaftsgut angeschafft ist." action="Rücklage bilden" onClose={onClose} busy={save.isPending} preview={ready ? preview.data : undefined} error={ready ? preview.error : null}
      empty={other ? 'Erscheint, sobald Betrag und Grund feststehen.' : 'Erscheint, sobald Bezeichnung und Betrag feststehen.'} onSubmit={() => save.mutate(input)}>
      <div className="grid grid-cols-1 gap-4">
        {from?.problem && i.kind === 'gain' && <Callout tone="warn" title={from.problem}>Zählt die Zeit eines Vorgängers mit, nennen Sie bitte den Grund.</Callout>}
        <Fields columns={3}>
          <Field label="Vorschrift" className="sm:col-span-2"><Select value={i.kind} onChange={(kind) => set({ ...i, kind, sold: from ? from.sold : reserveSources[kind].includes(i.sold) ? i.sold : reserveSources[kind][0]!, urban: false })} options={kinds.map((value) => ({ value, label: kindNames[value] }))} /></Field>
          <Field label={other ? 'Ausgeschieden oder beschädigt' : 'Verkauft'}><Select value={i.sold} disabled={Boolean(from)} onChange={(sold) => set({ ...i, sold })} options={reserveSources[i.kind].map((value) => ({ value, label: objectNames[value] }))} /></Field>
          <Field label="Bezeichnung" className="sm:col-span-2"><TextInput value={i.name} onChange={(name) => set({ ...i, name })} placeholder="Etwa Lagerplatz Industriestraße" /></Field>
          <Field label={other ? 'Tag des Schadens' : 'Übergang am'}><DateInput disabled={Boolean(from)} value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
          <Field label={other ? 'Entschädigung netto' : 'Verkaufspreis netto'}><MoneyInput value={i.price} onChange={(price) => set({ ...i, price })} /></Field>
          {!damage && <Field label={other ? 'Kosten der Entschädigung' : 'Kosten des Verkaufs'} hint={other ? undefined : 'Notar, Makler, Vermessung'}><MoneyInput value={i.costs} onChange={(costs) => set({ ...i, costs })} /></Field>}
          {!damage && <Field label={main === 'hgb' ? 'Buchwert in der Steuerbilanz' : 'Buchwert'}><MoneyInput value={i.bookValue} onChange={(bookValue) => set({ ...i, bookValue })} /></Field>}
          <Field label="Rücklage" hint={gain > 0 ? `Höchstens ${formatEuro(gain)}` : undefined}><MoneyInput value={amount || null} onChange={(v) => set({ ...i, amount: v })} /></Field>
          <Field label={other ? 'Grund' : i.urban ? 'Bescheinigung der Behörde' : 'Grund oder Hinweis'} hint={other ? 'Höhere Gewalt oder behördlicher Eingriff' : undefined} className="sm:col-span-2"><TextInput value={i.reason} onChange={(reason) => set({ ...i, reason })} placeholder={other ? 'Etwa Brand in der Werkstatt' : ''} /></Field>
        </Fields>
        <div className="flex flex-wrap gap-x-6">
          {i.kind === 'gain' && <Checkbox checked={i.urban} onChange={(urban) => set({ ...i, urban })} label="Verkauf für eine Sanierung oder Stadtentwicklung (§ 6b Abs. 8 EStG)" />}
          {!from && <Checkbox checked={i.carried} onChange={(carried) => set({ ...i, carried })} label="Die Rücklage besteht schon aus früheren Jahren" />}
        </div>
        {i.carried && main === 'hgb' && <p className="text-sm text-muted">Der Betrag gehört auf das Konto der Rücklage in den Eröffnungswerten der Steuerbilanz.</p>}
      </div>
    </ActionFrame>
  )
}

export function TransferDialog({ reserve: r, onClose }: { reserve: ReserveDetail; onClose: () => void }) {
  const client = useClient()
  const main = useMainBook()
  const [i, set] = useState({ assetId: r.targets.length === 1 ? r.targets[0]!.assetId : (null as number | null), amount: null as number | null, note: '' })
  const target = r.targets.find((t) => t.assetId === i.assetId)
  const amount = i.amount ?? target?.most ?? 0
  const ready = Boolean(target) && amount > 0
  const input = { clientId: client.id, id: r.id, assetId: i.assetId ?? 0, amount, note: i.note || null }
  const save = api.assets.transferReserve.useMutation({ success: 'Übertragen', onSuccess: onClose })
  const preview = api.assets.transferReserve.use(ready && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  return (
    <ActionFrame title="Auf eine neue Anlage übertragen" hint={`${r.name}, noch offen ${formatEuro(r.open)}`} action="Übertragen" onClose={onClose} busy={save.isPending} preview={ready ? preview.data : undefined} error={ready ? preview.error : null} empty="Erscheint, sobald die Anlage feststeht." onSubmit={() => save.mutate(input)}>
      <div className="grid grid-cols-1 gap-4">
        {r.targets.length === 0 && <Callout tone="warn" title="Im Verzeichnis steht noch keine passende Anlage.">Bitte zuerst die Anschaffung erfassen. Art und Tag der Anschaffung müssen zur Vorschrift passen.</Callout>}
        <Fields>
          <Field label="Anlage" className="sm:col-span-2"><Select value={i.assetId} onChange={(id) => set({ ...i, assetId: id || null, amount: null })} empty="Bitte wählen" options={r.targets.map((t) => ({ value: t.assetId, label: `${t.name}, ${formatDate(t.date)}, ${formatEuro(t.cost)}` }))} /></Field>
          <Field label="Betrag" hint={target ? `Höchstens ${formatEuro(target.most)}` : undefined}><MoneyInput value={amount || null} onChange={(v) => set({ ...i, amount: v })} /></Field>
          <Field label="Notiz"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
        </Fields>
        {target?.problem && <Callout tone="warn">{target.problem}</Callout>}
        {target && <p className="text-sm text-muted">{main === 'hgb' ? 'Die Anschaffungskosten sinken nur in der Steuerbilanz, und mit ihnen die Abschreibung. Im Handelsrecht bleibt alles unverändert.' : 'Die Anschaffungskosten sinken, und mit ihnen die Abschreibung.'}</p>}
      </div>
    </ActionFrame>
  )
}

export function ReleaseDialog({ reserve: r, onClose }: { reserve: ReserveDetail; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [i, set] = useState({ amount: r.open as number | null, note: '' })
  const input = { clientId: client.id, id: r.id, amount: i.amount ?? 0, fiscalYearId: year.id, note: i.note || null }
  const save = api.assets.releaseReserve.useMutation({ success: 'Aufgelöst', onSuccess: onClose })
  const preview = api.assets.releaseReserve.use(i.amount && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  const result = preview.data
  return (
    <ActionFrame title="Rücklage auflösen" hint={`Zum ${formatDate(year.end)}, noch offen ${formatEuro(r.open)}`} action="Auflösen" onClose={onClose} busy={save.isPending} preview={i.amount ? result : undefined} error={i.amount ? preview.error : null} empty="Erscheint, sobald der Betrag feststeht." onSubmit={() => save.mutate(input)}
      summary={result && result.surcharge > 0 && <p className="mb-1">Gewinnzuschlag außerhalb der Buchführung: <strong>{formatEuro(result.surcharge)}</strong>, das sind 6 % für {result.years === 1 ? 'ein volles Jahr' : `${result.years} volle Jahre`} {r.kind === 'shares' ? 'auf den steuerpflichtigen Teil (§ 6b Abs. 10 Satz 9 EStG)' : '(§ 6b Abs. 7 EStG)'}.</p>}>
      <Fields>
        <Field label="Betrag"><MoneyInput value={i.amount} onChange={(amount) => set({ ...i, amount })} /></Field>
        <Field label="Notiz"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
      </Fields>
    </ActionFrame>
  )
}

export function ExtendDialog({ reserve: r, onClose }: { reserve: ReserveDetail; onClose: () => void }) {
  const client = useClient()
  const [i, set] = useState({ building: Boolean(r.building), extended: Boolean(r.extended), reason: '' })
  const save = api.assets.extendReserve.useMutation({ success: ({ end }) => `Frist bis ${formatDate(end)}`, onSuccess: onClose })
  const changed = i.building !== Boolean(r.building) || i.extended !== Boolean(r.extended)
  return (
    <Dialog open onClose={onClose} title="Längere Frist" hint={`Bisher bis ${formatDate(r.end)}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="extend" busy={save.isPending} disabled={!changed || i.reason.trim().length < 3}>Frist ändern</Button></>}>
      <Form id="extend" className="grid grid-cols-1 gap-3" onSubmit={() => save.mutate({ clientId: client.id, id: r.id, ...i })}>
        {r.mayExtend.building && <Checkbox checked={i.building} onChange={(building) => set({ ...i, building })} label="Ein neues Gebäude wird hergestellt, mit dem Bau ist rechtzeitig begonnen" />}
        {r.mayExtend.delay && <Checkbox checked={i.extended} onChange={(extended) => set({ ...i, extended })} label="Der Ersatz verzögert sich aus besonderen Gründen" />}
        {r.kind === 'gain' && <p className="text-sm text-muted">Nach dem vierten Jahr darf die Rücklage nur so hoch bleiben wie die erwarteten Baukosten. Was darüber liegt, lösen Sie bitte auf.</p>}
        <Field label="Grund und Nachweis"><TextInput value={i.reason} onChange={(reason) => set({ ...i, reason })} placeholder="Etwa Bauantrag vom 03.02., Baubeginn 15.09." /></Field>
      </Form>
    </Dialog>
  )
}
