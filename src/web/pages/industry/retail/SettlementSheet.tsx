import { useState } from 'react'
import { FileText, MoreHorizontal, Printer, Scissors, Trash2, Undo2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import type { ProposalLine } from '~/core/industry/retail/proposal.ts'
import { platforms, rowTypes } from '~/core/industry/retail/types.ts'
import { formatCents, formatEuro, sum } from '~/core/money.ts'
import { inSpan, ossCountry, ossRates, thresholdLaw } from '~/core/vat/oss.ts'
import { api, documentUrl } from '../../../api.ts'
import { useCan, useClient, useMe } from '../../../context.tsx'
import { AccountInput, Badge, Button, Callout, confirm, Dialog, Facts, Field, Fields, Form, Menu, Money, MoneyInput, NumberInput, Select, Sheet, Spinner, Table, TaxKeyInput, TextInput } from '../../../kit/index.ts'
import { FeeTaxCard } from './FeeTax.tsx'
import { RegistrationDialog } from '../../vat/Oss.tsx'
import { type Detail, type Shop, useShop } from './shared.tsx'

type Line = Detail['lines'][number]
/** A line of the proposal as it will be booked; a split adds more lines with the same key. */
interface Edited extends Line {
  id: string
}
type Entry = Detail['entries'][number]

export function SettlementSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const { data } = api.industry.retailSettlement.use({ clientId: client.id, id }, { keepPrevious: false })
  if (!data) return <Sheet open size="lg" title="Abrechnung" onClose={onClose}><Spinner /></Sheet>
  // A new proposal, after a change of the settings, starts afresh.
  return <Content key={`${data.id}.${data.status}.${data.lines.map((l) => `${l.key}${l.account}`).join()}`} data={data} onClose={onClose} />
}

function Content({ data, onClose }: { data: Detail; onClose: () => void }) {
  const client = useClient()
  const shop = useShop()
  const mayWrite = useCan('rewe:write')
  const [lines, setLines] = useState<Edited[]>(() => data.lines.map((l) => ({ ...l, id: l.key })))
  const [edit, setEdit] = useState<Edited | null>(null)
  const [fxRate, setFxRate] = useState<number | null>(data.rate)
  const book = api.industry.retailBook.useMutation({ success: (r) => `${r.entryIds.length} Buchungen angelegt` })
  const undo = api.industry.retailUndo.useMutation({ success: 'Buchungen zurückgenommen' })
  const remove = api.industry.retailRemove.useMutation({ success: 'Abrechnung entfernt', onSuccess: onClose })
  const settings = api.industry.retailSaveSettings.useMutation()
  const foreign = data.currency !== 'EUR'
  const booked = data.status === 'booked'
  const decide = (oss: boolean) => shop && settings.mutate({ clientId: client.id, settings: { ...shop.settings, oss } })
  const answer = (change: Partial<Edited>) => setLines(lines.map((l) => (l.check === 'small' ? { ...l, ...change, check: undefined } : l)))
  const run = () => book.mutate({ clientId: client.id, id: data.id, fxRate, lines: lines.map(({ key, account, taxKey, country, vatRate, amount }) => ({ key, account, taxKey, country, vatRate, amount })) })
  const takeBack = async () => {
    if (await confirm({ title: 'Buchungen zurücknehmen?', text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert. Danach lässt sich die Abrechnung neu buchen.', action: 'Zurücknehmen' })) undo.mutate({ clientId: client.id, id: data.id })
  }
  const drop = async () => {
    if (await confirm({ title: 'Abrechnung entfernen?', text: 'Die Datei bleibt bei den Dokumenten und lässt sich neu einlesen.', action: 'Entfernen', danger: true })) remove.mutate({ clientId: client.id, id: data.id })
  }
  const paid = sum(data.payouts.map((p) => p.amount))
  const unit = foreign ? data.currency : '€'
  const missing = lines.some((l) => !l.account)
  const print = `/api/industry/retail/${client.id}/abrechnung/${data.id}`
  return (
    <Sheet
      open size="lg" title={`${platforms[data.platform]} ${data.payoutId}`} hint={`${formatDate(data.start)} bis ${formatDate(data.end)}`} onClose={onClose}
      footer={
        <>
          <Menu trigger={(p) => <Button icon={MoreHorizontal} aria-label="Mehr" {...p} />} items={[
            { label: 'Als PDF', icon: Printer, href: print }, { label: 'Als Excel', icon: FileText, href: `${print}?format=xlsx` },
            data.documentId !== null && { label: 'Eingelesene Datei', icon: FileText, href: documentUrl(client.id, data.documentId, true) },
            mayWrite && !booked && { label: 'Entfernen', icon: Trash2, danger: true, onSelect: () => void drop() },
          ]} />
          <span className="flex-1" />
          {mayWrite && (booked ? <Button icon={Undo2} busy={undo.isPending} onClick={() => void takeBack()}>Zurücknehmen</Button> : <Button look="primary" busy={book.isPending} disabled={missing || data.askEu || data.askOss || data.fees.ask || (foreign && !fxRate)} onClick={run}>Buchen</Button>)}
        </>
      }
    >
      <div className="grid gap-4">
        {data.difference !== 0 && <Callout tone="bad" title={`${formatCents(Math.abs(data.difference))} ${unit} nicht erklärt`}>Die Zeilen der Datei ergeben {formatCents(data.amount)} {unit}, ausgezahlt wurden {formatCents(data.total)} {unit}. Der Rest bleibt auf dem Verrechnungskonto {data.clearing} stehen.</Callout>}
        {data.askEu && !booked && (
          <Callout tone="warn" title="Verkäufe in andere EU-Länder">
            Wo werden sie versteuert? Bis 10.000 € netto im Jahr gilt deutsche Steuer, darüber oder nach einem Verzicht die des Ziellandes ({thresholdLaw(data.date)}). Die Antwort gilt auch für spätere Abrechnungen.
            {mayWrite && <span className="flex flex-wrap gap-2 mt-2"><Button size="sm" busy={settings.isPending} onClick={() => decide(false)}>Deutsche Steuer</Button><Button size="sm" busy={settings.isPending} onClick={() => decide(true)}>Zielland, über OSS</Button></span>}
          </Callout>
        )}
        {data.askOss && !booked && <RegistrationQuestion />}
        {!booked && lines.some((l) => l.check === 'small') && (
          <Callout tone="warn" title="Ein Kleinunternehmer mit One-Stop-Shop">
            Der Mandant ist angemeldet. Seine Verkäufe in andere EU-Länder werden deshalb dort versteuert (§ 3f UStG), und § 19 UStG befreit nur Umsätze in Deutschland. Ist er in diesem Land auch als Kleinunternehmer befreit (§ 19a UStG)?
            {mayWrite && shop && <span className="flex flex-wrap gap-2 mt-2"><Button size="sm" onClick={() => answer({ account: shop.settings.accounts.oss })}>Nein, Steuer des Ziellandes</Button><Button size="sm" onClick={() => answer({ account: shop.settings.accounts.small, vatRate: null })}>Ja, dort befreit</Button></span>}
          </Callout>
        )}
        {!booked && shop?.waiver && lines.some((l) => l.check === 'refund') && <Callout title="Rückgaben ohne ihren Verkauf">Die Steuer einer Rückgabe folgt ihrem Verkauf, und der steht nicht im Programm. Vorgeschlagen ist, was am Tag der Rückgabe gilt. War der Verkauf {shop.waiver.until && data.start > shop.waiver.until ? `bis ${formatDate(shop.waiver.until)}, gilt die Steuer des Ziellandes` : `vor dem ${formatDate(shop.waiver.from)}, war es deutsche Steuer`}. Ein Klick auf die Zeile ändert Konto und Satz.</Callout>}
        {!booked && <FeeTaxCard data={data} />}
        {foreign && !booked && <Field label={`Kurs: 1 Euro in ${data.currency}`} hint={`Für die Umsatzsteuer gelten die Durchschnittskurse des Bundesfinanzministeriums, mit Zustimmung des Finanzamts der Tageskurs (§ 16 Abs. 6 UStG).${data.rate ? ` Vorgeschlagen ist der Kurs, zu dem ${platforms[data.platform]} umgerechnet hat.` : ''}`} className="max-w-80"><NumberInput digits={6} value={fxRate} onChange={setFxRate} /></Field>}
        {booked ? <Entries entries={data.entries} /> : (
          <>
            <Table<Edited>
              rows={lines} rowKey={(l) => l.id} onRow={mayWrite ? setEdit : undefined}
              columns={[
                { key: 'type', label: 'Art', sortable: false, className: 'md:min-w-60', render: (l) => <LineName line={l} />, total: 'Summe' },
                { key: 'account', label: 'Konto', sortable: false, render: (l) => (l.account ? <span className="block py-1">{l.account}<span className="hidden md:block text-sm text-muted">{data.names[l.account] ?? ''}</span></span> : <Badge tone="warn">Wählen</Badge>) },
                { key: 'amount', label: `Betrag${foreign ? ` in ${data.currency}` : ''}`, type: 'money', sortable: false, render: (l) => <Money cents={l.amount} signed />, total: true },
              ]}
            />
            {mayWrite && <p className="text-sm text-muted">Ein Klick auf eine Zeile ändert Konto, Land und Satz oder teilt den Betrag auf.</p>}
          </>
        )}
        <Facts items={[
          ...data.payouts.map((p, i) => [`${p.name} am ${formatDate(p.date)}`, <Money key={i} cents={p.amount} euro={!foreign} />] as [string, React.ReactNode]),
          ['Verrechnungskonto', `${data.clearing} ${data.names[data.clearing] ?? ''}`],
          ['Danach auf dem Verrechnungskonto', data.amount === paid ? '' : `${formatCents(Math.abs(data.amount - paid))} ${unit} ${data.amount > paid ? 'mehr' : 'weniger'} als vorher`],
        ]} />
      </div>
      {edit && shop && <LineDialog line={edit} shop={shop} currency={data.currency} onClose={() => setEdit(null)} onSave={(next) => (setLines(lines.flatMap((l) => (l.id === edit.id ? next : [l]))), setEdit(null))} />}
    </Sheet>
  )
}

/** Asked once for a client: the answer belongs to its VAT settings. */
function RegistrationQuestion() {
  const client = useClient()
  const mayAnswer = useCan('steuern:write') && useMe().kind === 'staff'
  const [editing, setEditing] = useState(false)
  const no = api.vat.noOss.useMutation({ success: 'Gespeichert' })
  return (
    <Callout tone="warn" title="Ist der Mandant zum One-Stop-Shop angemeldet?">
      Seit 2027 gilt dann für Verkäufe an Privatkunden in anderen EU-Ländern vom ersten Euro an die Steuer des Ziellandes (§ 3f UStG). Sonst bleibt es bis 10.000 € netto im Jahr, wie es ist. Das Programm fragt nur einmal.{!mayAnswer && ' Antworten kann, wer die Steuern dieses Mandanten bearbeiten darf.'}
      {mayAnswer && <span className="flex flex-wrap gap-2 mt-2"><Button size="sm" onClick={() => setEditing(true)}>Ja, Beginn eintragen</Button><Button size="sm" busy={no.isPending} onClick={() => no.mutate({ clientId: client.id })}>Nein, nicht angemeldet</Button></span>}
      {editing && <RegistrationDialog scheme="eu" onClose={() => setEditing(false)} />}
    </Callout>
  )
}

const LineName = ({ line: l }: { line: ProposalLine }) => (
  <span className="block py-1.5">
    {rowTypes[l.type]}{l.country && ` ${l.country}`}{l.vatRate !== null && <span className="text-muted whitespace-nowrap"> {l.vatRate.toLocaleString('de-DE')} %</span>}{l.check === 'refund' && <span className="ml-2"><Badge tone="warn">Prüfen</Badge></span>}
    <span className="block text-sm text-muted">bis {formatDate(l.date)}{l.parts.length > 1 && `, ${l.parts.slice(0, 3).map((p) => `${p.label} ${formatCents(p.amount)}`).join(', ')}${l.parts.length > 3 ? ' …' : ''}`}</span>
  </span>
)

const Entries = ({ entries }: { entries: Entry[] }) => (
  <Table<Entry>
    rows={entries} rowKey={(e) => e.id}
    columns={[
      { key: 'date', label: 'Datum', type: 'date', width: 100, sortable: false },
      { key: 'text', label: 'Text', sortable: false },
      { key: 'account', label: 'Soll', sortable: false, render: (e) => (e.side === 'S' ? e.account : e.contra) },
      { key: 'contra', label: 'Haben', sortable: false, render: (e) => (e.side === 'S' ? e.contra : e.account) },
      { key: 'amount', label: 'Betrag', type: 'money', sortable: false },
    ]}
  />
)

/** Country and rate of a sale lead to its account; `there`: taxed in the country of the customer. */
function follow({ settings: s }: Shop, there: boolean, country: string | null, rate: number | null): Pick<Edited, 'country' | 'vatRate' | 'account'> {
  const abroad = country && country !== 'DE' && country.length === 2 ? country : null
  const eu = abroad ? ossCountry(abroad) : undefined
  if (abroad && !eu) return { country, vatRate: null, account: s.accounts.export }
  if (eu && there) return { country, vatRate: rate && ossRates(eu.code).includes(rate) ? rate : eu.standard, account: s.accounts.oss }
  const own = rate === 7 || rate === 19 ? rate : s.rate
  return { country, vatRate: own, account: s.accounts[own === 7 ? 'sale7' : 'sale19'] }
}

function LineDialog({ line, shop, currency, onClose, onSave }: { line: Edited; shop: Shop; currency: string; onClose: () => void; onSave: (lines: Edited[]) => void }) {
  const [v, setV] = useState(line)
  const [part, setPart] = useState<number | null>(null)
  const set = (change: Partial<Edited>) => setV({ ...v, ...change })
  const deal = line.type === 'sale' || line.type === 'refund'
  const small = useClient().vatMethod === 'none'
  const abroad = v.country && v.country !== 'DE' ? ossCountry(v.country) : undefined
  // Registered for the One-Stop-Shop; what goes back was sorted by the day of its sale.
  const there = shop.settings.oss !== false || line.check === 'small' || line.account === shop.settings.accounts.oss || (line.type === 'sale' && inSpan(shop.waiver, line.date))
  const rates = v.country && v.country !== 'DE' && !abroad ? [] : abroad && there ? ossRates(abroad.code) : [19, 7]
  const sign = line.amount < 0 ? -1 : 1
  const cut = part === null ? null : sign * Math.abs(part)
  const tooMuch = cut !== null && Math.abs(cut) >= Math.abs(line.amount)
  const submit = () => {
    const next = { ...v, account: v.account || null, country: v.country || null }
    if (cut === null || cut === 0) return onSave([next])
    if (!tooMuch) onSave([{ ...line, amount: line.amount - cut }, { ...next, id: `${line.id}+${Date.now()}`, amount: cut, parts: [] }])
  }
  return (
    <Dialog open title={rowTypes[line.type]} hint={currency === 'EUR' ? formatEuro(line.amount) : `${formatCents(line.amount)} ${currency}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="retail-line" disabled={tooMuch}>Übernehmen</Button></>}>
      <Form id="retail-line" onSubmit={submit} className="grid gap-4">
        <Fields>
          <Field label="Konto" className="sm:col-span-2"><AccountInput only="ledger" value={v.account} onChange={(account) => set({ account })} /></Field>
          {deal && <Field label="Land" hint="Kürzel, etwa DE oder AT"><TextInput value={v.country} maxLength={2} onChange={(c) => set(small ? { country: c.toUpperCase() } : follow(shop, there, c.toUpperCase(), v.vatRate))} /></Field>}
          {deal && (!small || v.vatRate !== null) && rates.length > 0 && <Field label="Steuersatz"><Select value={v.vatRate ?? ''} empty="Keiner" onChange={(r) => set(r === '' ? { vatRate: null } : small ? { vatRate: Number(r) } : follow(shop, there, v.country, Number(r)))} options={rates.map((r) => ({ value: r, label: `${r.toLocaleString('de-DE')} %` }))} /></Field>}
          <Field label="Steuerschlüssel" hint="Leer: wie es das Konto vorgibt"><TaxKeyInput value={v.taxKey} onChange={(taxKey) => set({ taxKey: taxKey || null })} /></Field>
          <Field label="Nur einen Teil davon" hint={tooMuch ? undefined : 'Leer: der ganze Betrag'} error={tooMuch ? 'Der Teil muss kleiner sein als der Betrag.' : undefined}><MoneyInput value={part} onChange={setPart} /></Field>
        </Fields>
        {cut !== null && !tooMuch && cut !== 0 && <p className="flex items-center gap-2 text-muted"><Scissors size={15} /> {formatCents(cut)} mit diesen Angaben, {formatCents(line.amount - cut)} bleiben wie vorher.</p>}
        {line.parts.length > 0 && <Facts items={line.parts.map((p) => [p.label, <Money key={p.label} cents={p.amount} />])} />}
      </Form>
    </Dialog>
  )
}
