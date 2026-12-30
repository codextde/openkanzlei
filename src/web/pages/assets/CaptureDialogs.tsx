import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { allocate, formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Tabs, TextInput } from '../../kit/index.ts'
import { AssetFields } from './AssetFields.tsx'
import type { Posting } from './Capture.tsx'
import { type AssetDraft, emptyAsset, lowValue } from './draft.ts'
import { useMainBook } from './parts.tsx'

/** One posting becomes one asset, or several. */
export function CaptureDialog({ posting: p, onClose }: { posting: Posting; onClose: () => void }) {
  const client = useClient()
  const main = useMainBook()
  const [parts, setParts] = useState<AssetDraft[]>(() => [{
    ...emptyAsset(main, p.date), account: p.account, cost: p.amount, cost1: p.cost1, supplier: p.partner, documentNo: p.document, documentId: p.documentId,
    ...(p.proposal ? { name: p.proposal.name, type: p.proposal.type, afaNo: p.proposal.life?.key ?? null, plans: { [main]: p.proposal.plan } } : { name: p.text ?? '' }),
  }])
  const [at, setAt] = useState(0)
  const [splitting, setSplitting] = useState(false)
  const [count, setCount] = useState<number | null>(() => Number(p.text?.match(/(\d+)\s*(Stück|St\b|x\b)/i)?.[1]) || 2)
  const [problem, setProblem] = useState<string | null>(null)
  const save = api.assets.capture.useMutation({ success: (r) => (r.assetIds.length === 1 ? 'Anlage erfasst' : `${r.assetIds.length} Anlagen erfasst`), onSuccess: onClose, onError: (e) => (setProblem(e.message), true) })
  const rest = p.amount - sum(parts.map((x) => x.cost))
  const current = parts[Math.min(at, parts.length - 1)]!
  const split = () => {
    const n = Math.max(1, Math.min(100, count ?? 1))
    const amounts = allocate(p.amount, Array(n).fill(1))
    const name = parts[0]!.name.replace(/ \d+\/\d+$| \d+ ?(Stück|St\.)$/i, '')
    setParts(amounts.map((cost, i) => {
      const part = { ...parts[0]!, cost, name: n > 1 ? `${name} ${i + 1}/${n}` : name }
      const { method } = part.plans[main]!
      return lowValue(part) && method.kind === 'linear' ? { ...part, plans: { [main]: { method: { kind: 'immediate' } } } } : part
    }))
    setAt(0)
    setSplitting(false)
  }
  const add = () => (setParts([...parts, { ...parts[0]!, name: '', cost: Math.max(0, rest) }]), setAt(parts.length))
  const drop = () => (setParts(parts.filter((x) => x !== current)), setAt(0))
  return (
    <Dialog open size="lg" onClose={onClose} title="Anlage erfassen" hint={`${formatDate(p.date)} · ${p.text ?? ''} · ${formatEuro(p.amount)} auf ${p.account} ${p.accountName}`}
      footer={
        <>
          <span className="flex-1 self-center text-sm">{rest !== 0 && <span className={rest < 0 ? 'text-bad' : 'text-muted'}>{rest < 0 ? `${formatEuro(-rest)} zu viel verteilt` : `${formatEuro(rest)} bleiben offen`}</span>}</span>
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="capture" busy={save.isPending} disabled={rest < 0}>{parts.length === 1 ? 'Erfassen' : `${parts.length} Anlagen erfassen`}</Button>
        </>
      }>
      <Form id="capture" className="grid grid-cols-1 gap-4" onSubmit={() => (setProblem(null), save.mutate({ clientId: client.id, entryId: p.entryId, account: p.account, assets: parts }))}>
        {problem && <Callout tone="bad" title={problem} />}
        <div className="flex flex-wrap items-center gap-2">
          {p.documentId && <Button size="sm" icon={ExternalLink} href={documentUrl(client.id, p.documentId)}>Beleg ansehen</Button>}
          <span className="flex-1" />
          {splitting ? (
            <>
              <label className="flex items-center gap-2 text-sm text-muted">In <NumberInput autoFocus digits={0} className="w-14! h-7!" value={count} onChange={setCount} /> gleiche Stücke</label>
              <Button size="sm" onClick={split}>Teilen</Button>
            </>
          ) : <Button size="sm" onClick={() => setSplitting(true)}>In Stücke teilen</Button>}
          <Button size="sm" onClick={add}>Weitere Anlage</Button>
        </div>
        {parts.length > 1 && (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto"><Tabs value={String(at)} onChange={(v) => setAt(Number(v))} items={parts.map((x, i) => ({ value: String(i), label: x.name ? x.name.slice(0, 24) : `Anlage ${i + 1}` }))} /></div>
            <Button size="sm" look="quiet" onClick={drop}>Entfernen</Button>
          </div>
        )}
        <AssetFields key={at} fixed isNew value={current} onChange={(v) => setParts(parts.map((x) => (x === current ? v : x)))} />
        {current.account !== p.account && current.account && <Callout tone="plain">Konto {current.account} weicht von der Buchung ab. Beim Erfassen wird von {p.account} umgebucht.</Callout>}
      </Form>
    </Dialog>
  )
}

/** Later cost or a credit note for an asset that is already there. */
export function AttachDialog({ posting: p, onClose }: { posting: Posting; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const { data } = api.assets.list.use({ clientId: client.id, fiscalYearId: year.id })
  const fit = data?.filter((a) => a.account === p.account && a.state !== 'disposed')
  const [i, set] = useState({ assetId: null as number | null, amount: Math.abs(p.amount) as number | null, monthsLeft: null as number | null, note: p.text ?? '' })
  const assetId = i.assetId ?? (fit?.length === 1 ? fit[0]!.id : null)
  const sign = Math.sign(p.amount)
  const save = api.assets.attach.useMutation({ success: 'Zugeordnet', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={sign > 0 ? 'Kosten einer Anlage zuordnen' : 'Minderung einer Anlage zuordnen'} hint={`${formatDate(p.date)} · ${p.text ?? ''} · ${formatEuro(p.amount)}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="attach" busy={save.isPending} disabled={!assetId || !i.amount}>Zuordnen</Button></>}>
      <Form id="attach" className="grid grid-cols-1 gap-4" onSubmit={() => assetId && i.amount && save.mutate({ clientId: client.id, entryId: p.entryId, account: p.account, assetId, amount: sign * i.amount, monthsLeft: i.monthsLeft, note: i.note || null })}>
        {fit?.length === 0 && <Callout tone="warn" title={`Auf Konto ${p.account} steht keine Anlage.`}>{sign > 0 ? 'Bitte die Buchung als neue Anlage erfassen.' : 'Bitte zuerst die Anlage erfassen oder das Konto der Buchung prüfen.'}</Callout>}
        <Fields>
          <Field label={`Anlage auf Konto ${p.account}`} className="sm:col-span-2"><Select value={assetId} onChange={(id) => set({ ...i, assetId: id || null })} empty="Bitte wählen" options={(fit ?? []).map((a) => ({ value: a.id, label: `${a.number} ${a.name}` }))} /></Field>
          <Field label="Betrag"><MoneyInput value={i.amount} onChange={(amount) => set({ ...i, amount })} /></Field>
          <Field label="Neue Restdauer in Monaten" hint="Leer: unverändert"><NumberInput digits={0} value={i.monthsLeft} onChange={(monthsLeft) => set({ ...i, monthsLeft })} /></Field>
          <Field label="Notiz" className="sm:col-span-2"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
