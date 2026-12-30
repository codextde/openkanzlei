import { type ReactNode, useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { AccountInput, Button, Checkbox, CostInput, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, Switch, TextInput } from '../../kit/index.ts'
import { AssetAccountInput, LifeHint } from './AssetFields.tsx'
import { type AssetDraft, draftOf, yearsFrom } from './draft.ts'
import { type Book, type Detail, type EntryView, Outcome, useBookNames, useBooks, useMainBook } from './parts.tsx'
import { PlanFields } from './PlanFields.tsx'

export type ActionKind = 'dispose' | 'transfer' | 'complete' | 'revalue' | 'newLife' | 'laterCost'
interface Props {
  data: Detail
  onClose: () => void
}

export function ActionFrame({ title, hint, action, onClose, onSubmit, busy, preview, error, empty, children, summary }: { title: string; hint?: string; action: string; onClose: () => void; onSubmit: () => void; busy: boolean; preview?: { entries: EntryView[] }; error?: ApiError | null; empty: string; children: ReactNode; summary?: ReactNode }) {
  return (
    <Dialog open size="lg" title={title} hint={hint} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="action" busy={busy} disabled={!preview || Boolean(error)}>{action}</Button></>}>
      <Form id="action" onSubmit={() => preview && !error && onSubmit()}>
        {children}
        <Outcome data={preview} error={error} empty={empty}>{summary}</Outcome>
      </Form>
    </Dialog>
  )
}

/** Today, or the end of the year in view when that is over. */
function useDay() {
  const { year } = usePeriod()
  const now = today()
  return now > year.end ? year.end : now < year.start ? year.start : now
}

export function ActionDialog({ kind, ...props }: Props & { kind: ActionKind }) {
  if (kind === 'dispose') return <Dispose {...props} />
  if (kind === 'transfer') return <Transfer {...props} />
  if (kind === 'complete') return <Complete {...props} />
  if (kind === 'revalue') return <Revalue {...props} />
  if (kind === 'newLife') return <NewLife {...props} />
  return <LaterCost {...props} />
}

function Dispose({ data, onClose }: Props) {
  const client = useClient()
  const [i, set] = useState({ date: useDay(), kind: 'sale' as 'sale' | 'scrap' | 'loss' | 'withdrawal', part: null as number | null, partName: '', proceeds: null as number | null, vat: (client.vatMethod === 'none' ? 'free' : 'vat') as 'vat' | 'free' | 'export' | 'eu', contra: '', vatId: '', document: '', disposalMonth: 'completed' as 'completed' | 'full', later: false, partial: false })
  const { later, partial, ...rest } = i
  const financial = data.asset.type === 'financial'
  const taxed = !financial && i.vat === 'vat'
  const input = { ...rest, clientId: client.id, id: data.asset.id, part: partial ? i.part : null, partName: i.partName || null, proceeds: i.proceeds ?? 0, contra: later || i.kind === 'scrap' ? null : i.contra || null, vatId: i.vatId || null, document: i.document || null }
  const needsMoney = i.kind === 'sale' || i.kind === 'withdrawal'
  const ready = (!partial || Boolean(i.part)) && (!needsMoney || Boolean(i.proceeds)) && (i.kind === 'scrap' || later || !i.proceeds || Boolean(i.contra))
  const save = api.assets.dispose.useMutation({ success: 'Abgang gebucht', onSuccess: onClose })
  const preview = api.assets.dispose.use(ready && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  const gain = preview.data?.gain
  return (
    <ActionFrame title="Abgang" hint={`${data.asset.number} ${data.asset.name}`} action="Abgang buchen" onClose={onClose} busy={save.isPending} preview={ready ? preview.data : undefined} error={ready ? preview.error : null} empty={partial && !i.part ? 'Erscheint, sobald die Anschaffungskosten des Teils feststehen.' : 'Erscheint, sobald Preis und Gegenkonto feststehen.'} onSubmit={() => save.mutate(input)}
      summary={gain !== undefined && <p className="mb-1">Buchwert {formatEuro(preview.data!.bookValue ?? 0)}, <span className={gain < 0 ? 'font-medium text-bad' : 'font-medium text-good'}>{gain < 0 ? 'Verlust' : 'Gewinn'} {formatEuro(Math.abs(gain))}</span></p>}>
      <div className="grid grid-cols-1 gap-4">
        <div><Segmented value={i.kind} onChange={(kind) => set({ ...i, kind })} label="Art des Abgangs" items={[{ value: 'sale', label: 'Verkauf' }, { value: 'scrap', label: 'Verschrottung' }, { value: 'loss', label: 'Diebstahl, Schaden' }, ...(client.corporation ? [] : [{ value: 'withdrawal' as const, label: 'Entnahme' }])]} /></div>
        <Fields columns={3}>
          <Field label="Datum"><DateInput value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
          {i.kind !== 'scrap' && <Field label={i.kind === 'loss' ? 'Zahlung der Versicherung' : `${i.kind === 'withdrawal' ? 'Teilwert' : 'Verkaufspreis'}${taxed ? ' brutto' : ''}`}><MoneyInput value={i.proceeds} onChange={(proceeds) => set({ ...i, proceeds })} /></Field>}
          {i.kind !== 'scrap' && !later && <Field label={i.kind === 'withdrawal' ? 'Privatkonto' : 'Käufer oder Geldkonto'} hint={i.kind === 'loss' ? 'Bank oder Forderung an die Versicherung' : undefined}><AccountInput value={i.contra} onChange={(contra) => set({ ...i, contra })} /></Field>}
          {needsMoney && !financial && client.vatMethod !== 'none' && <Field label="Umsatzsteuer"><Select value={i.vat} onChange={(vat) => set({ ...i, vat })} options={i.kind === 'withdrawal' ? { vat: '19 %', free: 'keine' } : { vat: '19 %', free: 'keine', export: 'steuerfreie Ausfuhr', eu: 'steuerfrei an EU-Unternehmen' }} /></Field>}
          {i.vat === 'eu' && !financial && i.kind === 'sale' && <Field label="USt-IdNr. des Käufers"><TextInput value={i.vatId} onChange={(vatId) => set({ ...i, vatId })} /></Field>}
          {i.kind !== 'scrap' && !later && <Field label="Belegnummer"><TextInput value={i.document} onChange={(document) => set({ ...i, document })} /></Field>}
          <Field label="Abschreibung im Monat des Abgangs"><Select value={i.disposalMonth} onChange={(disposalMonth) => set({ ...i, disposalMonth })} options={{ completed: 'nur volle Monate', full: 'ganzer Monat' }} /></Field>
        </Fields>
        {financial && needsMoney && <p className="text-sm text-muted">Ohne Umsatzsteuer (§ 4 Nr. 8 UStG).{client.corporation && ' Gewinne aus Anteilen an Kapitalgesellschaften bleiben zu 95 % steuerfrei (§ 8b KStG). Bitte in der Körperschaftsteuererklärung bei den Beteiligungen angeben.'}</p>}
        {i.kind === 'sale' && <Checkbox checked={later} onChange={(v) => set({ ...i, later: v })} label="Der Erlös ist schon gebucht oder kommt über eine Ausgangsrechnung" />}
        <Switch checked={partial} onChange={(v) => set({ ...i, partial: v })} label="Nur ein Teil geht ab" hint="Kosten und Abschreibung werden im selben Verhältnis geteilt." />
        {partial && (
          <Fields>
            <Field label="Bezeichnung des Teils"><TextInput value={i.partName} onChange={(partName) => set({ ...i, partName })} placeholder={`${data.asset.name} (Teil)`} /></Field>
            <Field label="Anschaffungskosten des Teils" hint={`Ganze Anlage ${formatEuro(data.cost)}`}><MoneyInput value={i.part} onChange={(part) => set({ ...i, part })} /></Field>
          </Fields>
        )}
      </div>
    </ActionFrame>
  )
}

function Transfer({ data, onClose }: Props) {
  const client = useClient()
  const { asset } = data
  const [i, set] = useState({ date: useDay(), account: asset.account, cost1: asset.cost1, location: asset.location, note: '' })
  const input = { clientId: client.id, id: asset.id, date: i.date, account: i.account || undefined, place: { cost1: i.cost1, location: i.location }, note: i.note || null }
  const changed = i.account !== asset.account || i.cost1 !== asset.cost1 || i.location !== asset.location
  const save = api.assets.transfer.useMutation({ success: 'Geändert', onSuccess: onClose })
  const preview = api.assets.transfer.use(changed && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  return (
    <ActionFrame title="Umbuchen oder umziehen" hint={`${asset.number} ${asset.name}`} action="Übernehmen" onClose={onClose} busy={save.isPending} preview={changed ? preview.data : undefined} error={changed ? preview.error : null} empty="Erscheint, sobald sich etwas ändert." onSubmit={() => save.mutate(input)}>
      <Fields>
        <Field label="Ab"><DateInput value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
        <Field label="Konto"><AssetAccountInput final value={i.account} onChange={(account) => set({ ...i, account })} /></Field>
        <Field label="Kostenstelle"><CostInput dimension={1} value={i.cost1} onChange={(v) => set({ ...i, cost1: v || null })} /></Field>
        <Field label="Standort"><TextInput value={i.location} onChange={(v) => set({ ...i, location: v || null })} /></Field>
        <Field label="Notiz" className="sm:col-span-2"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
      </Fields>
    </ActionFrame>
  )
}

function Complete({ data, onClose }: Props) {
  const client = useClient()
  const main = useMainBook()
  const day = useDay()
  const [draft, setDraft] = useState<AssetDraft>(() => ({ ...draftOf(data.asset), account: '', acquired: day, cost: data.cost, plans: { [main]: { method: { kind: 'linear', months: 120 } } } }))
  const plan = draft.plans[main]!
  const accounts = api.assets.accounts.use({ clientId: client.id }).data
  const input = { clientId: client.id, id: data.asset.id, date: draft.acquired, account: draft.account, plans: draft.plans, name: draft.name, afaNo: draft.afaNo }
  const save = api.assets.complete.useMutation({ success: 'Fertiggestellt', onSuccess: onClose })
  const preview = api.assets.complete.use(draft.account && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  const setAccount = (account: string) => {
    const type = accounts?.find((a) => a.nr === account)?.type ?? draft.type
    setDraft({ ...draft, account, type, plans: { [main]: { method: type === 'building' ? { kind: 'building', rate: 300 } : type === 'land' ? { kind: 'none' } : { kind: 'linear', months: 120 } } } })
  }
  return (
    <ActionFrame title="Fertigstellen" hint={`Bisherige Kosten ${formatEuro(data.cost)}. Ab dem Tag der Fertigstellung wird abgeschrieben.`} action="Fertigstellen" onClose={onClose} busy={save.isPending} preview={draft.account ? preview.data : undefined} error={draft.account ? preview.error : null} empty="Erscheint, sobald das endgültige Konto feststeht." onSubmit={() => save.mutate(input)}>
      <div className="grid grid-cols-1 gap-4">
        <Fields columns={3}>
          <Field label="Fertig am"><DateInput value={draft.acquired} onChange={(d) => d && setDraft({ ...draft, acquired: d })} /></Field>
          <Field label="Endgültiges Konto"><AssetAccountInput final value={draft.account} onChange={setAccount} /></Field>
          <Field label="Bezeichnung"><TextInput value={draft.name} onChange={(name) => setDraft({ ...draft, name })} /></Field>
        </Fields>
        {draft.type === 'movable' && <LifeHint name={draft.name} current={draft.afaNo} onTake={(x) => setDraft({ ...draft, afaNo: x.key, plans: { ...draft.plans, [main]: { ...plan, method: { kind: 'linear', months: x.years * 12 } } } })} />}
        <PlanFields plan={plan} onChange={(p) => setDraft({ ...draft, plans: { ...draft.plans, [main]: p } })} asset={draft} book={main} years={yearsFrom(draft.acquired, client.fiscalYears)} />
      </div>
    </ActionFrame>
  )
}

/** Which laws an event counts for; shown to clients with a balance sheet only. IFRS stands for itself. */
function BookChoice({ value, onChange }: { value: Book[]; onChange: (books: Book[]) => void }) {
  const books = useBooks().filter((b) => b !== 'calc')
  const bookNames = useBookNames()
  return (
    <div className="flex flex-wrap gap-x-5">
      {books.map((b) => <Checkbox key={b} checked={value.includes(b)} onChange={(on) => onChange(on ? (b === 'ifrs' ? [b] : [...value.filter((x) => x !== 'ifrs'), b]) : value.filter((x) => x !== b))} label={bookNames[b]} />)}
    </div>
  )
}

function Revalue({ data, onClose }: Props) {
  const client = useClient()
  const main = useMainBook()
  const { year } = usePeriod()
  const [i, set] = useState({ value: null as number | null, books: ['hgb', 'tax'] as Book[], note: '' })
  const input = { clientId: client.id, id: data.asset.id, date: year.end, value: i.value ?? 0, note: i.note, ...(main === 'hgb' && i.books.length === 1 ? { books: i.books } : {}) }
  const ready = i.value !== null && i.note.trim().length > 2 && i.books.length > 0
  const shown = data.books.find((b) => b.book === i.books[0]) ?? data.books[0]!
  const ifrs = shown.book === 'ifrs'
  const save = api.assets.revalue.useMutation({ success: 'Wert übernommen', onSuccess: onClose })
  const preview = api.assets.revalue.use(ready && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  return (
    <ActionFrame title="Wert zum Jahresende" hint={ifrs ? 'Neubewertung oder Wertminderung nach IFRS' : 'Außerplanmäßige Abschreibung oder Zuschreibung'} action={ifrs ? 'Wert eintragen' : 'Wert buchen'} onClose={onClose} busy={save.isPending} preview={ready ? preview.data : undefined} error={ready ? preview.error : null} empty={ifrs ? 'Werte nach IFRS stehen nur im Verzeichnis. Es wird nichts gebucht.' : 'Erscheint, sobald Wert und Grund feststehen.'} onSubmit={() => save.mutate(input)}>
      <Fields>
        <Field label={`${!ifrs ? 'Wert' : shown.plan.model ? 'Beizulegender Zeitwert' : 'Erzielbarer Betrag'} am ${formatDate(year.end)}`} hint={`Buchwert nach Plan ${formatEuro(shown.value)}`}><MoneyInput autoFocus value={i.value} onChange={(value) => set({ ...i, value })} /></Field>
        {main === 'hgb' && <Field label="Gilt für" hint={ifrs ? (shown.plan.model ? 'Neubewertung nach IAS 16.31' : 'Höherer Wert aus Nutzung oder Verkauf (IAS 36.18)') : 'Steuerlich nur bei dauernder Wertminderung (§ 6 Abs. 1 Nr. 1 EStG)'}><BookChoice value={i.books} onChange={(books) => set({ ...i, books })} /></Field>}
        <Field label="Grund" className="sm:col-span-2"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} placeholder={ifrs && shown.plan.model ? 'Etwa Gutachten vom 15.12.' : 'Etwa Brandschaden oder dauerhaft geringere Auslastung'} /></Field>
      </Fields>
    </ActionFrame>
  )
}

function NewLife({ data, onClose }: Props) {
  const client = useClient()
  const main = useMainBook()
  const { year } = usePeriod()
  const [i, set] = useState({ monthsLeft: null as number | null, books: ['hgb', 'tax'] as Book[], component: '', note: '' })
  const input = { clientId: client.id, id: data.asset.id, date: year.start < data.asset.acquired ? data.asset.acquired : year.start, monthsLeft: i.monthsLeft ?? 0, note: i.note, ...(main === 'hgb' && i.books.length === 1 ? { books: i.books } : {}), ...(i.component ? { component: i.component } : {}) }
  const shown = data.books.find((b) => b.book === i.books[0]) ?? data.books[0]!
  const components = shown.book === 'ifrs' ? (shown.plan.components ?? []).filter((c) => !c.until || c.until > input.date) : []
  const opening = components.length ? 0 : (shown.years.find((y) => y.from <= year.start && y.to >= year.start)?.opening ?? 0)
  const ready = Boolean(i.monthsLeft) && i.note.trim().length > 2 && i.books.length > 0
  const save = api.assets.newLife.useMutation({ success: 'Nutzungsdauer geändert', onSuccess: onClose })
  const preview = api.assets.newLife.use(ready && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  return (
    <ActionFrame title="Neue Nutzungsdauer" hint={`Der Buchwert vom Beginn des Jahres ${year.name} wird auf die neue Restdauer verteilt.`} action="Nutzungsdauer ändern" onClose={onClose} busy={save.isPending} preview={ready ? preview.data : undefined} error={ready ? preview.error : null} empty="Die Änderung wirkt mit dem nächsten Abschreibungslauf." onSubmit={() => save.mutate(input)}
      summary={opening > 0 && i.monthsLeft && <p className="text-sm mb-1">Aus {formatEuro(opening)} werden etwa <strong>{formatEuro(Math.round((opening * Math.min(12, i.monthsLeft)) / i.monthsLeft))}</strong> Abschreibung im Jahr.</p>}>
      <Fields>
        <Field label={`Restdauer ab ${formatDate(input.date)} in Monaten`}><NumberInput autoFocus digits={0} value={i.monthsLeft} onChange={(monthsLeft) => set({ ...i, monthsLeft })} /></Field>
        {main === 'hgb' && <Field label="Gilt für"><BookChoice value={i.books} onChange={(books) => set({ ...i, books, component: '' })} /></Field>}
        {components.length > 0 && <Field label="Teil" className="sm:col-span-2"><Select value={i.component} onChange={(component) => set({ ...i, component })} options={[{ value: '', label: 'Alles außer den Komponenten' }, ...components.map((c) => ({ value: c.name, label: c.name }))]} /></Field>}
        <Field label="Grund" className="sm:col-span-2"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
      </Fields>
    </ActionFrame>
  )
}

function LaterCost({ data, onClose }: Props) {
  const client = useClient()
  const [i, set] = useState({ date: useDay(), amount: null as number | null, minus: false, contra: '', monthsLeft: null as number | null, note: '' })
  const input = { clientId: client.id, id: data.asset.id, date: i.date, amount: (i.minus ? -1 : 1) * (i.amount ?? 0), contra: i.contra || null, monthsLeft: i.monthsLeft, note: i.note || null }
  const save = api.assets.laterCost.useMutation({ success: 'Übernommen', onSuccess: onClose })
  const preview = api.assets.laterCost.use(i.amount && !save.isPending && !save.isSuccess ? { ...input, preview: true } : false, { keepPrevious: false })
  return (
    <ActionFrame title="Nachträgliche Kosten oder Minderung" hint="Ist die Rechnung schon gebucht, ordnen Sie die Buchung bitte unter „Erfassen und abstimmen“ zu." action="Übernehmen" onClose={onClose} busy={save.isPending} preview={i.amount ? preview.data : undefined} error={i.amount ? preview.error : null} empty="Erscheint, sobald der Betrag feststeht." onSubmit={() => save.mutate(input)}>
      <div className="grid grid-cols-1 gap-4">
        <div><Segmented value={i.minus ? 'minus' : 'plus'} onChange={(v) => set({ ...i, minus: v === 'minus' })} items={[{ value: 'plus', label: 'Kosten kommen dazu' }, { value: 'minus', label: 'Nachlass oder Gutschrift' }]} /></div>
        <Fields columns={3}>
          <Field label="Datum"><DateInput value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
          <Field label="Betrag netto"><MoneyInput autoFocus value={i.amount} onChange={(amount) => set({ ...i, amount })} /></Field>
          <Field label="Gegenkonto" hint="Leer: ohne Buchung"><AccountInput value={i.contra} onChange={(contra) => set({ ...i, contra })} /></Field>
          <Field label="Neue Restdauer in Monaten" hint="Leer: unverändert"><NumberInput digits={0} value={i.monthsLeft} onChange={(monthsLeft) => set({ ...i, monthsLeft })} /></Field>
          <Field label="Notiz" className="sm:col-span-2"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
        </Fields>
      </div>
    </ActionFrame>
  )
}
