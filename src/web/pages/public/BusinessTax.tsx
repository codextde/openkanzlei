import { useState } from 'react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { bookLimits, type BusinessKind, businessKinds, lossOutcomes, type LossOutcome, type LossReason, lossReasons, yieldEvents, yieldLimits } from '~/core/public/yields.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Details, Facts, Field, Fields, MoneyInput, Segmented, Select, Sheet, Spinner, Table, TextArea } from '../../kit/index.ts'
import type { Row } from './Activities.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Data = Out<'public', 'businessYield'>
type Return = Data['returns'][number]
const tones: Record<LossOutcome, 'plain' | 'good' | 'warn'> = { none: 'plain', open: 'warn', temporary: 'plain', favoured: 'good', hidden: 'warn' }

/** Withholding tax on the profit of one business, its contribution account and what its losses mean. */
export function BusinessTax({ scope: { clientId, year }, row, onClose }: { scope: TownScope; row: Row; onClose: () => void }) {
  const { data } = api.public.businessYield.use({ clientId, id: row.id, year })
  const [editing, setEditing] = useState<'year' | 'kind' | null>(null)
  const mayWrite = useCan('rewe:write')
  if (!data) return <Sheet open size="lg" title={row.name} onClose={onClose}><Spinner /></Sheet>
  const { result, loss } = data
  const { account } = result
  const profit = result.profit ?? data.booked.cash
  return (
    <Sheet open size="lg" title={row.name} hint={`Kapitalertragsteuer und Verluste, ${year}`} onClose={onClose} footer={mayWrite && <><Button onClick={() => setEditing('kind')}>Art und Verluste</Button><Button look="primary" onClick={() => setEditing('year')}>Angaben zum Jahr</Button></>}>
      <div className="flex flex-col gap-4">
        {data.needsProfit && <Callout tone="warn" title="Gewinn nach Bilanzgrundsätzen fehlt">Der Betrieb liegt über {formatEuro(yieldLimits.turnover)} Umsatz oder {formatEuro(yieldLimits.profit)} Gewinn. Die Steuer rechnet dann mit dem Gewinn, den eine Bilanz zeigen würde. {data.booked.cash !== null && `Einnahmen weniger Ausgaben ergeben ${formatEuro(data.booked.cash)}. `}Bitte schätzen Sie ihn und tragen ihn unter „Angaben zum Jahr“ ein.</Callout>}
        {result.late && <Callout tone="warn" title="Der Beschluss über die Rücklage zählt nicht">Er muss spätestens acht Monate nach dem Ende des Jahres gefasst sein, also bis zum {formatDate(`${year + 1}-08-31`)}.</Callout>}
        {data.proposed > 0 && data.proposed !== (data.entered?.hidden ?? 0) && <Callout tone="warn" title="Verdeckte Gewinnausschüttung nicht eingetragen">Für {year} sind es {formatEuro(data.proposed)}. Auch darauf fällt Kapitalertragsteuer an. Bitte übernehmen Sie den Betrag unter „Angaben zum Jahr“.</Callout>}
        {data.bookkeeping && <Callout>Über {formatEuro(bookLimits.turnover)} Umsatz oder {formatEuro(bookLimits.profit)} Gewinn kann das Finanzamt den Betrieb zur Bilanz auffordern (§ 141 AO).</Callout>}
        <Facts items={[
          ['Art', businessKinds[data.kind]], ['Gewinn nach Steuern', profit === null ? 'Noch offen' : formatEuro(profit)],
          ...(result.applies ? [['Bleibt als Rücklage im Betrieb', formatEuro(result.reserves)] as [string, string]] : []),
          ['Kapitalertragsteuer', data.kind === 'exempt' ? 'Fällt nicht an (§ 44a Abs. 7 EStG)' : result.applies ? 'Fällt an, soweit der Gewinn den Betrieb verlässt' : `Fällt nicht an: ohne Bilanz und unter ${formatEuro(yieldLimits.turnover)} Umsatz und ${formatEuro(yieldLimits.profit)} Gewinn`],
        ]} />
        {data.returns.map((r) => <ReturnCard key={r.month} {...{ clientId, year, r, data, mayWrite }} id={row.id} />)}
        {result.applies && !data.returns.length && <p className="text-sm text-muted">Für {year} ist nichts anzumelden: Der Gewinn bleibt im Betrieb, oder es gibt keinen.</p>}
        <Card title="Verluste" actions={<Badge tone={tones[loss.outcome]}>{lossOutcomes[loss.outcome]}</Badge>}><LossText data={data} year={year} /></Card>
        {data.kind !== 'exempt' && <Card title={`Steuerliches Einlagekonto ${year}`}>
          <Facts items={[['Stand am Anfang', formatEuro(account.opening)], ['Eingelegt', formatEuro(account.paidIn)], ...(account.added ? [[data.kind === 'regie' && (result.profit ?? 0) < 0 ? 'Verlust, den die Gemeinde trägt' : 'Im Betrieb gelassener Gewinn', formatEuro(account.added)] as [string, string]] : []), ['Leistungen an die Gemeinde', formatEuro(account.services)], ['Davon gedeckt durch ausschüttbaren Gewinn', formatEuro(Math.min(account.services, account.distributable))], ['Zurückgezahlte Einlagen', formatEuro(-account.used)], ['Stand am Ende', <b key="c">{formatEuro(account.closing)}</b>]]} />
          {account.possible > account.used && <p className="mt-3 text-sm text-muted">{formatEuro(account.possible)} wären steuerfrei, wenn der Betrieb sie rechtzeitig als Einlagenrückgewähr bescheinigt (§ 27 Abs. 3 und 5 KStG). Dann setzen Sie den Haken unter „Angaben zum Jahr“.</p>}
        </Card>}
      </div>
      {editing === 'year' && <YearDialog {...{ clientId, year, data }} id={row.id} onClose={() => setEditing(null)} />}
      {editing === 'kind' && <KindDialog {...{ clientId, data }} id={row.id} onClose={() => setEditing(null)} />}
    </Sheet>
  )
}

function ReturnCard({ clientId, id, year, r, data, mayWrite }: { clientId: number; id: number; year: number; r: Return; data: Data; mayWrite: boolean }) {
  const mayFile = useCan('steuern:write')
  const [asking, setAsking] = useState<'file' | 'order' | null>(null)
  const [date, setDate] = useState<string | null>(today())
  const [product, setProduct] = useState(data.product)
  const file = api.public.fileBusinessYield.useMutation({ success: 'Als angemeldet vermerkt', onSuccess: () => setAsking(null) })
  const order = api.public.orderBusinessYield.useMutation({ success: 'Anordnung geschrieben. Sie steht unter Gemeindekasse, Anordnungen.', onSuccess: () => setAsking(null) })
  return (
    <Card title={`Kapitalertragsteuer-Anmeldung ${formatMonth(r.month)}`} actions={r.filed && !r.changed ? <Badge tone="good">Angemeldet am {formatDate(r.filed.filedOn)}</Badge> : <Badge tone={r.due < today() ? 'bad' : 'accent'}>Fällig {formatDate(r.due)}</Badge>}>
      <div className="flex flex-col gap-3">
        {r.changed && r.filed && <Callout tone="warn" title="Seit der Anmeldung geändert">Angemeldet waren {formatEuro(r.filed.tax)}, jetzt sind es {formatEuro(r.total)}. Bitte geben Sie eine berichtigte Anmeldung ab.</Callout>}
        <Facts items={[...r.events.map((e): [string, string] => [`${yieldEvents[e.kind]} ${e.year}${e.used ? `, ohne ${formatEuro(e.used)} aus dem Einlagekonto` : ''}`, formatEuro(e.taxed)]), ['Kapitalertragsteuer 15 %', formatEuro(r.capitalTax)], ['Solidaritätszuschlag 5,5 %', formatEuro(r.soli)], ['Zusammen', <b key="t">{formatEuro(r.total)}</b>]]} />
        <Details label="So tragen Sie es im ELSTER-Formular ein">
          <ol className="list-decimal pl-5 text-sm flex flex-col gap-1">
            <li>Formular „Kapitalertragsteuer-Anmeldung“ {r.month.slice(0, 4)} öffnen, Anmeldungszeitraum {formatMonth(r.month)}{r.filed ? ', als berichtigte Anmeldung kennzeichnen' : ''}.</li>
            <li>Schuldner der Kapitalerträge ist der Betrieb, Gläubiger die Gemeinde (§ 44 Abs. 6 EStG).</li>
            <li>Teilseite 5, Zeile 30: Kapitalerträge nach § 43 Abs. 1 Satz 1 Nr. 7c EStG {formatEuro(r.taxed)}, Kapitalertragsteuer {formatEuro(r.capitalTax)}, Solidaritätszuschlag {formatEuro(r.soli)}.</li>
            {r.events.some((e) => e.used) && <li>Die Bescheinigung über {formatEuro(r.events.reduce((n, e) => n + e.used, 0))} Einlagenrückgewähr nach § 27 Abs. 3 KStG bleibt bei Ihren Unterlagen.</li>}
          </ol>
          <p className="mt-2 text-sm text-muted">Das Programm übermittelt diese Anmeldung nicht. Für die Zeilen gilt das Formular 2026.</p>
        </Details>
        <div className="flex flex-wrap items-center gap-2">
          {mayFile && (!r.filed || r.changed) && <Button size="sm" onClick={() => setAsking('file')}>Als angemeldet vermerken</Button>}
          {r.orders.map((o) => <Badge key={o.id} tone={o.status === 'approved' ? 'good' : 'plain'}>Anordnung {o.nr}, {formatEuro(o.amount)}</Badge>)}
          {mayWrite && r.toOrder !== 0 && <Button size="sm" look="primary" onClick={() => setAsking('order')}>{r.toOrder > 0 ? 'Zahlung anordnen' : 'Erstattung anordnen'}</Button>}
        </div>
      </div>
      {asking === 'file' && <FormDialog size="sm" title="Als angemeldet vermerken" action="Vermerken" busy={file.isPending} disabled={!date} onClose={() => setAsking(null)} onSubmit={() => file.mutate({ clientId, id, year, month: r.month, date: date! })}><Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field></FormDialog>}
      {asking === 'order' && <FormDialog size="sm" title={`${formatEuro(Math.abs(r.toOrder))} anordnen`} hint="Die Steuer schuldet die Gemeinde. Im Betrieb ist sie keine Ausgabe." action="Anordnung schreiben" busy={order.isPending} disabled={!product} onClose={() => setAsking(null)} onSubmit={() => order.mutate({ clientId, id, year, month: r.month, product })}><Field label="Produkt" hint="Keines, das zu einem Betrieb gehört"><Select value={product} empty="Bitte wählen" onChange={setProduct} options={data.products.map((p) => ({ value: p.nr, label: `${p.nr} ${p.name}` }))} /></Field></FormDialog>}
    </Card>
  )
}

function LossText({ data: { loss }, year }: { data: Data; year: number }) {
  const texts: Record<LossOutcome, string> = {
    none: `Für ${year} gibt es keinen Verlust.`,
    open: `Der Betrieb macht Verlust. Bitte entscheiden Sie unter „Art und Verluste“, ob das auf Dauer so bleibt.`,
    temporary: 'Nach Ihrer Prognose ist das kein Dauerverlust. Der Verlust wird mit späteren Gewinnen verrechnet.',
    favoured: `Der Betrieb arbeitet aus einem Grund mit Verlust, den das Gesetz anerkennt${loss.reason ? ` (${lossReasons[loss.reason].label})` : ''}. Der Verlust gilt nicht als Ausschüttung und bleibt vortragsfähig (§ 8 Abs. 7 KStG).`,
    hidden: `Der Dauerverlust ist nicht begünstigt. Er gilt als verdeckte Gewinnausschüttung an die Gemeinde: Er mindert die Körperschaftsteuer nicht und unterliegt der Kapitalertragsteuer. Die Körperschaftsteuererklärung des Betriebs übernimmt${loss.tax === null ? ' den Betrag, sobald er eigene Bücher hat' : ' den Betrag'}.`,
  }
  return (
    <div className="flex flex-col gap-3">
      <p>{texts[loss.outcome]}</p>
      {loss.note && <p className="text-sm text-muted">Prognose: {loss.note}</p>}
      {loss.outcome !== 'none' && <Table rows={loss.history} rowKey={(h) => h.year} columns={[{ key: 'year', label: 'Jahr', width: 80 }, { key: 'profit', label: 'Ergebnis bei der Gemeinde', type: 'money' }]} />}
    </div>
  )
}

function KindDialog({ clientId, id, data, onClose }: { clientId: number; id: number; data: Data; onClose: () => void }) {
  const [form, setForm] = useState({ kind: data.kind, lasting: data.loss.lasting, lossReason: data.loss.reason, lossSelf: data.loss.self, lossNote: data.loss.note ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveBusinessKind.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const kinds: Record<BusinessKind, string> = { regie: 'Teil des Haushalts, ohne Sondervermögen. Gilt auch, wenn der Betrieb nur ein Teil eines Eigenbetriebs ist.', eigen: 'Sondervermögen mit eigener Rechnung, oder nach Landesrecht so geführt.', exempt: 'Dem Finanzamt liegt der Nachweis vor (§ 44a Abs. 7 EStG).' }
  return (
    <FormDialog title="Art und Verluste" action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, id, ...form, lossNote: form.lossNote || null })}>
      <Field label="Art des Betriebs" hint={kinds[form.kind]}><Select<BusinessKind> value={form.kind} onChange={(kind) => set({ kind })} options={businessKinds} /></Field>
      <Field label="Macht der Betrieb auf Dauer Verlust?" hint="Dauerverlust heißt: Nach der Prognose ist weder ein ausgeglichenes Ergebnis noch über die ganze Zeit ein Gewinn zu erwarten. Einzelne Gewinnjahre ändern daran nichts."><Segmented value={form.lasting === null ? 'open' : form.lasting ? 'yes' : 'no'} onChange={(v) => set({ lasting: v === 'open' ? null : v === 'yes' })} items={[{ value: 'open', label: 'Nicht entschieden' }, { value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }]} /></Field>
      {form.lasting && <>
        <Field label="Warum sind die Preise nicht kostendeckend?" hint={form.lossReason ? lossReasons[form.lossReason].examples : 'Das Gesetz nennt sechs Bereiche, die Liste ist abschließend.'}><Select<LossReason> value={form.lossReason} empty="Bitte wählen" onChange={(lossReason) => set({ lossReason: lossReason || null })} options={Object.entries(lossReasons).map(([value, r]) => ({ value: value as LossReason, label: r.label }))} /></Field>
        <Checkbox checked={form.lossSelf} onChange={(lossSelf) => set({ lossSelf })} label="Der Betrieb macht das Geschäft selbst, er verpachtet oder überlässt nicht nur" />
      </>}
      {form.lasting !== null && <Field label="Prognose" hint="Zum Beispiel: Eintritt deckt 40 % der Kosten, Preise bleiben sozial gestaffelt"><TextArea rows={3} value={form.lossNote} onChange={(lossNote) => set({ lossNote })} /></Field>}
    </FormDialog>
  )
}

function YearDialog({ clientId, id, year, data, onClose }: { clientId: number; id: number; year: number; data: Data; onClose: () => void }) {
  const { booked, entered: e, kind, result } = data
  const [form, setForm] = useState({
    profit: e?.profit ?? null, turnover: e?.turnover ?? null, kept: e?.kept ?? 0, keptOn: e?.keptOn ?? null, invested: e?.invested ?? 0, paidOut: e?.paidOut ?? 0, paidOutOn: e?.paidOutOn ?? null, adoptedOn: e?.adoptedOn ?? null,
    released: e?.released ?? 0, releasedOn: e?.releasedOn ?? null, hidden: e?.hidden ?? 0, paidIn: e?.paidIn ?? 0, equity: e?.equity ?? null, nominal: e?.nominal ?? 0, opening: e?.opening ?? null, certified: e?.certified ?? false, note: e?.note ?? '',
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveBusinessYield.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const money = (key: 'kept' | 'invested' | 'paidOut' | 'released' | 'hidden' | 'paidIn' | 'nominal', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={form[key]} onChange={(n) => set({ [key]: n ?? 0 })} /></Field>
  const known = (key: 'profit' | 'turnover' | 'equity', label: string, found: number | null, hint: string) => <Field label={label} hint={found === null ? hint : `Leer: ${formatEuro(found)} aus den Büchern`}><MoneyInput value={form[key]} onChange={(n) => set({ [key]: n })} /></Field>
  return (
    <FormDialog size="lg" title={`Angaben zum Jahr ${year}`} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, id, year, ...form, note: form.note || null })}>
      <Fields>
        {known('profit', 'Gewinn nach Steuern', booked.profit, 'Jahresüberschuss, wie ihn eine Bilanz zeigt')}
        {known('turnover', 'Umsatz', booked.turnover, 'Mit steuerfreien Umsätzen')}
        <Field label="Abschluss festgestellt am" hint={`Leer: Die Steuer entsteht am ${formatDate(`${year + 1}-08-31`)}`}><DateInput value={form.adoptedOn} onChange={(adoptedOn) => set({ adoptedOn })} /></Field>
        {money('hidden', 'Verdeckte Gewinnausschüttung', data.proposed ? `Aus der Körperschaftsteuer: ${formatEuro(data.proposed)}` : undefined)}
      </Fields>
      {kind === 'regie' && <Fields columns={3}>
        {money('kept', 'Rücklage durch Beschluss', 'Der Rat lässt den Gewinn im Betrieb')}
        <Field label="Beschlossen am" hint={`Bis ${formatDate(`${year + 1}-08-31`)}`}><DateInput value={form.keptOn} onChange={(keptOn) => set({ keptOn })} /></Field>
        {money('invested', 'Schon im Jahr verwendet', 'Investiert oder Schulden des Betriebs getilgt. Ein Beschluss ist nicht nötig.')}
      </Fields>}
      {kind === 'eigen' && <Fields>
        {money('paidOut', `Gewinn ${year} an die Gemeinde abgeführt`, 'Was nicht abgeführt wird, bleibt als Rücklage')}
        <Field label="Beschlossen am"><DateInput value={form.paidOutOn} onChange={(paidOutOn) => set({ paidOutOn })} /></Field>
      </Fields>}
      <Fields>
        {money('released', `Im Jahr ${year} aufgelöste Rücklagen`, 'Für Zwecke außerhalb des Betriebs')}
        <Field label="Beschlossen am"><DateInput value={form.releasedOn} onChange={(releasedOn) => set({ releasedOn })} /></Field>
      </Fields>
      <Details label="Einlagekonto (§ 27 KStG)" open={result.account.opening !== 0}>
        <div className="flex flex-col gap-4 pt-2">
          <Fields>
            <Field label="Stand am Anfang" hint="Leer: aus dem Vorjahr. Beim ersten Jahr steht er im letzten Feststellungsbescheid."><MoneyInput value={form.opening} onChange={(opening) => set({ opening })} /></Field>
            {money('paidIn', 'Einlagen der Gemeinde im Jahr', 'Ohne den Ausgleich des Verlusts, den rechnet das Programm')}
            {known('equity', `Eigenkapital am ${formatDate(`${year - 1}-12-31`)}`, booked.equity, 'Aus der Bilanz des Betriebs')}
            {money('nominal', 'Davon Stammkapital')}
          </Fields>
          <Checkbox checked={form.certified} onChange={(certified) => set({ certified })} label="Einlagenrückgewähr ist bescheinigt" />
        </div>
      </Details>
    </FormDialog>
  )
}
