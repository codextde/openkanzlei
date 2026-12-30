import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { type LandKind, landKinds, type LandRank, landRanks } from '~/core/public/landCase.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, Combobox, DateInput, Field, Fields, Menu, MoneyInput, Select, Table, TextArea, TextInput } from '../../kit/index.ts'
import type { Case } from './Enforcement.tsx'
import { AddressFields, FormDialog, noAddress, type TownScope } from './shared.tsx'

type LandCase = Out<'public', 'landCases'>[number]
type Step = 'court' | 'register' | 'end'
const results = { paid: 'Alles ist gezahlt', withdrawn: 'Wir nehmen zurück', sold: 'Zugeschlagen, Erlös verteilt', cancelled: 'Vom Gericht aufgehoben', refused: 'Vom Gericht abgelehnt' }
const ended = { paid: 'Gezahlt', withdrawn: 'Zurückgenommen', sold: 'Zugeschlagen', cancelled: 'Aufgehoben', refused: 'Abgelehnt' }
const state = (l: LandCase) => l.result ? <Badge tone={l.result === 'paid' || l.result === 'sold' ? 'good' : l.result === 'refused' ? 'bad' : 'plain'}>{ended[l.result]}</Badge> : !l.open ? <Badge tone="good">Gezahlt, bitte zurücknehmen</Badge> : l.hearingOn ? <Badge tone="accent">Termin {formatDate(l.hearingOn)}</Badge> : l.seizedOn ? <Badge tone="accent">Beschlagnahmt {formatDate(l.seizedOn)}</Badge> : <Badge tone="warn">Beim Gericht</Badge>

/** Land of the debtor that a court sells or puts under receivership. */
export function LandCases({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId } = scope
  const { data } = api.public.landCases.use({ clientId, reference })
  const [asked, setAsked] = useState<{ step: Step; l: LandCase } | null>(null)
  if (!data?.length) return null
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  return (
    <Card title="Zwangsversteigerung und Zwangsverwaltung" flush>
      <Table<LandCase>
        rows={data} rowKey={(l) => l.id} height={320}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 }, { key: 'name', label: 'Person', render: (l) => <span className="block py-1">{l.name}<span className="block text-sm text-muted">{[l.kind === 'claim' ? 'Anmeldung' : l.joined ? 'Beitritt' : landKinds[l.kind], l.courtNr, l.plots.map((p) => `${p.register}, Blatt ${p.sheet}`).join('; ')].filter(Boolean).join(', ')}</span></span> },
          { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'amount', label: 'Ansprüche', type: 'money', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: state },
          { key: 'x', label: '', sortable: false, width: 60, render: (l) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Verfahren ${l.nr} bearbeiten`} {...props}>…</Button>} items={[
            { label: l.kind === 'claim' ? 'Anmeldung ansehen' : 'Antrag ansehen', onSelect: () => open(l.documentId) }, l.copyId !== null && { label: 'Mitteilung an die Person', onSelect: () => open(l.copyId) }, l.claimId !== null && { label: 'Letzte Anmeldung ansehen', onSelect: () => open(l.claimId) }, l.endId !== null && { label: 'Rücknahme ansehen', onSelect: () => open(l.endId) },
            may && !l.endedOn && { label: 'Nachricht des Gerichts eintragen', onSelect: () => setAsked({ step: 'court', l }) }, may && !l.endedOn && l.courtNr !== null && { label: 'Ansprüche zum Termin anmelden', onSelect: () => setAsked({ step: 'register', l }) }, may && !l.endedOn && { label: 'Verfahren beenden', onSelect: () => setAsked({ step: 'end', l }) },
          ]} /> },
        ]}
      />
      {asked && <LandDialog scope={scope} {...asked} onClose={() => setAsked(null)} />}
    </Card>
  )
}

function LandDialog({ scope: { clientId, day }, step, l, onClose }: { scope: TownScope; step: Step; l: LandCase; onClose: () => void }) {
  const { id } = l
  const [courtNr, setCourtNr] = useState(l.courtNr ?? '')
  const [seizedOn, setSeizedOn] = useState(l.seizedOn)
  const [hearingOn, setHearingOn] = useState(l.hearingOn)
  const [date, setDate] = useState<string | null>(day)
  const [result, setResult] = useState<keyof typeof results>(l.open ? 'sold' : 'paid')
  const [note, setNote] = useState('')
  const [dropFee, setDropFee] = useState(false)
  const [ranks, setRanks] = useState<Ranks>({})
  const done = { onSuccess: onClose }
  const update = api.public.updateLand.useMutation({ success: 'Eingetragen', ...done })
  const register = api.public.registerLand.useMutation({ success: 'Anmeldung geschrieben', ...done })
  const end = api.public.endLand.useMutation({ success: 'Verfahren beendet', ...done })
  if (step === 'court') return (
    <FormDialog title="Nachricht des Gerichts" hint={l.name} action="Eintragen" busy={update.isPending} disabled={courtNr.trim().length < 3} onClose={onClose} onSubmit={() => update.mutate({ clientId, id, courtNr, seizedOn, hearingOn })}>
      <Field label="Aktenzeichen des Gerichts"><TextInput value={courtNr} onChange={setCourtNr} placeholder="12 K 34/26" /></Field>
      <Fields><Field label="Beschlagnahmt am" hint="Zustellung an den Eigentümer oder Eingang beim Grundbuchamt, was früher ist. Ab diesem Tag zählt der Rang."><DateInput value={seizedOn} onChange={setSeizedOn} /></Field><Field label="Versteigerungstermin"><DateInput value={hearingOn} onChange={setHearingOn} /></Field></Fields>
    </FormDialog>
  )
  if (step === 'register') return (
    <FormDialog size="lg" title="Ansprüche anmelden" hint={`${l.name}, ${l.courtNr}`} action="Anmeldung schreiben" busy={register.isPending} disabled={!date} onClose={onClose} onSubmit={() => register.mutate({ clientId, id, date: date!, ranks: listOf(ranks) })}>
      <Field label="Stand vom"><DateInput min={l.date} max={day} value={date} onChange={setDate} /></Field>
      <Claims clientId={clientId} reference={l.reference} date={date ?? day} kind={l.kind} seizedOn={l.seizedOn} ranks={ranks} onChange={setRanks} />
      <Callout>Die Anmeldung muss vor der Aufforderung zum Bieten beim Gericht sein. Was später kommt, verliert seinen Rang.</Callout>
    </FormDialog>
  )
  const back = result === 'paid' || result === 'withdrawn'
  return (
    <FormDialog title="Verfahren beenden" hint={l.name} action="Beenden" busy={end.isPending} disabled={!date} onClose={onClose} onSubmit={() => end.mutate({ clientId, id, date: date!, result, note, dropFee: back && dropFee })}>
      <Fields><Field label="Ergebnis"><Select value={result} onChange={setResult} options={results} /></Field><Field label="Am"><DateInput min={l.date} value={date} onChange={setDate} /></Field></Fields>
      {back && l.fee > 0 && <Checkbox checked={dropFee} onChange={setDropFee} label={`Gebühr von ${formatEuro(l.fee)} erlassen, weil das Gericht noch nichts unternommen hat`} />}
      <Field label="Bemerkung"><TextInput value={note} onChange={setNote} /></Field>
      <Callout>{back ? 'Das Programm schreibt die Rücknahme an das Gericht.' : result === 'sold' ? 'Den Anteil am Erlös buchen Sie im Zahlungseingang auf das Kassenzeichen. Der Rest bleibt gegen die Person offen.' : 'Die Forderung bleibt offen. Sie können anders weiter vollstrecken.'}</Callout>
    </FormDialog>
  )
}

type Ranks = Record<number, LandRank | null>
const listOf = (ranks: Ranks) => Object.entries(ranks).map(([itemId, rank]) => ({ itemId: Number(itemId), rank }))
const rankNames = Object.fromEntries(Object.entries(landRanks)) as Record<string, string>
/** Claims with the class each one gets; the town may put a charge of its own into class 3. */
function Claims({ clientId, reference, date, kind, seizedOn, ranks, onChange }: { clientId: number; reference: string; date: string; kind: LandKind; seizedOn: string | null; ranks: Ranks; onChange: (ranks: Ranks) => void }) {
  const { data } = api.public.landTerms.use(reference !== '' && { clientId, reference, date, kind, seizedOn })
  if (!data) return null
  const rankOf = (c: (typeof data.claims)[number]) => (c.itemId in ranks ? ranks[c.itemId]! : c.rank)
  const total = sum(data.claims.filter((c) => rankOf(c) !== null).map((c) => c.amount))
  return (
    <div className="flex flex-col gap-2">
      {data.claims.map((c) => (
        <div key={c.itemId} className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
          <span className="flex-1 basis-48 min-w-0">{c.text}<span className="block text-sm text-muted">Fällig {formatDate(c.due)}, {formatEuro(c.amount)}</span></span>
          <Select className="basis-60" aria-label={`Rang von ${c.text}`} value={String(rankOf(c) ?? 'none')} onChange={(v) => onChange({ ...ranks, [c.itemId]: v === 'none' ? null : (Number(v) as LandRank) })} options={kind === 'claim' ? { 3: rankNames[3]!, 7: rankNames[7]!, none: 'Nicht anmelden' } : { 3: rankNames[3]!, 5: rankNames[5]! }} />
        </div>
      ))}
      <p className="text-sm text-muted">Zusammen {formatEuro(total)}. Grundsteuer und Beiträge erkennt das Programm am Text. Ruhen in Ihrem Land auch Gebühren als öffentliche Last auf dem Grundstück, wählen Sie Klasse 3.</p>
    </div>
  )
}

const plot = { register: '', sheet: '', number: '', parcel: '' }
/** `found`: the case that is enforced. Without it claims are registered where somebody else runs the auction. */
export function LandCaseDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found?: Case; onClose: () => void }) {
  const [form, setForm] = useState({ kind: (found ? 'sale' : 'claim') as LandKind, reference: found?.reference ?? '', joined: false, courtNr: '', seizedOn: null as string | null, hearingOn: null as string | null, court: { ...noAddress, name: 'Amtsgericht ' }, plots: [plot], tried: '', confirmed: false, fee: undefined as number | null | undefined, ranks: {} as Ranks })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data: terms } = api.public.landTerms.use(form.reference !== '' && { clientId, reference: form.reference, date: day, kind: form.kind, seizedOn: form.seizedOn })
  const { data: items = [] } = api.public.items.use(!found && { clientId, direction: 'in', scope: 'open' })
  const apply = api.public.applyLand.useMutation({ success: (r) => `${found ? 'Antrag' : 'Anmeldung'} ${r.nr} geschrieben`, onSuccess: onClose })
  const { kind } = form
  const fee = form.fee === undefined ? (terms?.fee ?? null) : form.fee
  const running = !found || form.joined
  const change = (k: number, c: Partial<typeof plot>) => set({ plots: form.plots.map((p, n) => (n === k ? { ...p, ...c } : p)) })
  return (
    <FormDialog
      size="lg" title={found ? 'Grundstück versteigern oder verwalten lassen' : 'Zur Zwangsversteigerung anmelden'} hint={found && `${found.name}, ${formatEuro(found.sums.total)} offen`} action={found ? 'Antrag schreiben' : 'Anmeldung schreiben'} busy={apply.isPending} onClose={onClose}
      disabled={!terms || !form.court.city || form.plots.some((p) => !p.register || !p.sheet) || (running && !form.courtNr) || (found && (!form.confirmed || form.tried.trim().length < 10))}
      onSubmit={() => apply.mutate({ clientId, reference: form.reference, date: day, kind, joined: form.joined, court: form.court, plots: form.plots, tried: form.tried, courtNr: form.courtNr, seizedOn: form.seizedOn, hearingOn: form.hearingOn, confirmed: form.confirmed, ranks: listOf(form.ranks), fee: fee ?? 0 })}
    >
      {found ? <Field label="Was soll das Gericht anordnen?" hint={kind === 'sale' ? 'Das Grundstück wird verkauft.' : kind === 'receivership' ? 'Ein Verwalter zieht Mieten und Pachten ein. Das Gericht verlangt oft einen Vorschuss.' : undefined}><Select value={kind} onChange={(v) => set({ kind: v })} options={{ sale: landKinds.sale, receivership: landKinds.receivership, both: 'Beides' }} /></Field>
        : <Field label="Kassenzeichen" hint="Mit offener Grundsteuer, Beiträgen oder anderen Lasten des Grundstücks"><Combobox value={formatReference(form.reference)} onChange={(shown) => set({ reference: items.find((i) => formatReference(i.reference) === shown)?.reference ?? '', ranks: {} })} placeholder="Name, Text oder Kassenzeichen" options={[...Map.groupBy(items, (i) => i.reference)].map(([nr, list]) => ({ value: formatReference(nr), label: `${list[0]!.name}, ${list[0]!.text}` }))} /></Field>}
      {found && <Checkbox checked={form.joined} onChange={(joined) => set({ joined })} label="Ein anderer Gläubiger betreibt schon ein Verfahren, wir treten bei" />}
      <AddressFields label="Vollstreckungsgericht" value={form.court} onChange={(court) => set({ court })} />
      {running && <Fields columns={3}><Field label="Aktenzeichen des Gerichts"><TextInput value={form.courtNr} onChange={(courtNr) => set({ courtNr })} placeholder="12 K 34/26" /></Field><Field label="Beschlagnahmt am"><DateInput value={form.seizedOn} onChange={(seizedOn) => set({ seizedOn, ranks: {} })} /></Field><Field label="Versteigerungstermin"><DateInput value={form.hearingOn} onChange={(hearingOn) => set({ hearingOn })} /></Field></Fields>}
      {form.plots.map((p, k) => (
        <div key={k} className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <Fields><Field label="Grundbuch von"><TextInput value={p.register} onChange={(register) => change(k, { register })} /></Field><Field label="Blatt"><TextInput value={p.sheet} onChange={(sheet) => change(k, { sheet })} /></Field><Field label="Nummer im Bestandsverzeichnis"><TextInput value={p.number} onChange={(number) => change(k, { number })} /></Field><Field label="Flur und Flurstück"><TextInput value={p.parcel} onChange={(parcel) => change(k, { parcel })} /></Field></Fields>
          {k > 0 && <div><Button size="sm" look="quiet" onClick={() => set({ plots: form.plots.filter((_, n) => n !== k) })}>Entfernen</Button></div>}
        </div>
      ))}
      <div><Button size="sm" icon={Plus} onClick={() => set({ plots: [...form.plots, plot] })}>Weiteres Grundstück</Button></div>
      <Claims clientId={clientId} reference={form.reference} date={day} kind={kind} seizedOn={form.seizedOn} ranks={form.ranks} onChange={(ranks) => set({ ranks })} />
      {found && <>
        <Field label="Warum Lohn, Konto und bewegliche Sachen nicht reichen" hint="Zum Beispiel: Konto ohne Guthaben, Besuch am 17. April ohne Ergebnis"><TextArea rows={2} value={form.tried} onChange={(tried) => set({ tried })} /></Field>
        <Field label="Gebühr" hint={terms?.feeLaw || 'Die Kosten des Gerichts kommen später als Auslagen dazu.'}><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field>
        <Checkbox checked={form.confirmed} onChange={(confirmed) => set({ confirmed })} label="Die Forderung ist vollstreckbar: Bescheid bekannt gegeben, fällig, gemahnt und nicht ausgesetzt" />
      </>}
    </FormDialog>
  )
}
