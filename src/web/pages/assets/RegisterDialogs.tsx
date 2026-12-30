import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { ownBooks, type OwnValuation } from '~/core/assets/ownValuation.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Checkbox, CostInput, Dialog, downloadCsv, DropZone, Field, Fields, Form, Money, NumberInput, Select, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'
import { useMainBook } from './parts.tsx'

/** Text of a file in UTF-8 or, as Excel writes it, Windows-1252. */
export async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function BulkDialog({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [on, setOn] = useState<Record<string, boolean>>({})
  const [i, set] = useState({ location: '', cost1: '', supplier: '', condition: '', insured: 5 as number | null })
  const save = api.assets.bulk.useMutation({ success: (r) => `${r.count} Anlagen geändert`, onSuccess: onDone })
  const change = {
    ...(on.location ? { location: i.location } : {}), ...(on.cost1 ? { cost1: i.cost1 } : {}), ...(on.supplier ? { supplier: i.supplier } : {}), ...(on.condition ? { condition: i.condition } : {}),
    ...(on.insured ? { insuredFactor: 1 + (i.insured ?? 0) / 100 } : {}),
  }
  const line = (key: string, label: string, field: React.ReactNode) => (
    <div className="grid grid-cols-[190px_1fr] items-center gap-3"><Checkbox checked={Boolean(on[key])} onChange={(v) => setOn({ ...on, [key]: v })} label={label} />{on[key] && field}</div>
  )
  return (
    <Dialog open onClose={onClose} title={`${ids.length} Anlagen gemeinsam ändern`} hint="Leere Felder löschen den bisherigen Eintrag." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="bulk" busy={save.isPending} disabled={!Object.keys(change).length}>Ändern</Button></>}>
      <Form id="bulk" className="grid grid-cols-1 gap-3 min-h-52 content-start" onSubmit={() => save.mutate({ clientId: client.id, ids, change })}>
        {line('location', 'Standort', <TextInput aria-label="Standort" value={i.location} onChange={(location) => set({ ...i, location })} />)}
        {line('cost1', 'Kostenstelle', <CostInput dimension={1} value={i.cost1} onChange={(cost1) => set({ ...i, cost1 })} />)}
        {line('supplier', 'Lieferant', <TextInput aria-label="Lieferant" value={i.supplier} onChange={(supplier) => set({ ...i, supplier })} />)}
        {line('condition', 'Zustand', <TextInput aria-label="Zustand" value={i.condition} onChange={(condition) => set({ ...i, condition })} />)}
        {line('insured', 'Versicherungswert', <label className="flex items-center gap-2 text-muted">um <NumberInput className="w-20!" value={i.insured} onChange={(insured) => set({ ...i, insured })} /> % erhöhen</label>)}
      </Form>
    </Dialog>
  )
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [text, setText] = useState<string | null>(null)
  const [takeoverDate, setTakeover] = useState<string | null>(client.fiscalYears.at(-1)!.start)
  const columns = api.assets.importColumns.use({ clientId: client.id }).data
  const preview = api.assets.importPreview.use(text ? { clientId: client.id, text, takeoverDate } : false, { keepPrevious: false })
  const save = api.assets.importAssets.useMutation({ success: (r) => `${r.count} Anlagen importiert`, onSuccess: onClose })
  const lines = preview.data?.lines
  const bad = lines?.filter((l) => l.problem).length ?? 0
  const template = () => columns && downloadCsv('Anlagen Vorlage.csv', Object.values(columns).map((c) => c[0]!.toUpperCase() + c.slice(1)), [['1001', 'Transporter', client.chart === 'skr03' ? '0320' : '0520', '01.07.2023', '36000,00', '6', 'linear', '27000,00', '', '', 'Hof', '', 'Autohaus', '']])
  return (
    <Dialog open size="xl" onClose={onClose} title="Anlagen aus einer CSV-Datei" hint="Die erste Zeile nennt die Spalten. Nötig sind Bezeichnung, Konto, Anschaffungsdatum und Anschaffungskosten."
      footer={text ? <><Button onClick={() => setText(null)}>Andere Datei</Button><Button look="primary" busy={save.isPending} disabled={!lines?.length || bad > 0} onClick={() => save.mutate({ clientId: client.id, text, takeoverDate })}>{lines && !bad ? `${lines.length} Anlagen importieren` : 'Importieren'}</Button></> : <Button onClick={template}>Vorlage herunterladen</Button>}>
      <div className="grid grid-cols-1 gap-4">
        <Fields>
          <Field label="Buchwerte gelten zum" hint="Nur für Anlagen, die älter sind und eine Spalte „Buchwert“ haben">
            <select className="control" value={takeoverDate ?? ''} onChange={(e) => setTakeover(e.target.value || null)}>
              <option value="">Ohne Übernahme</option>
              {client.fiscalYears.map((y) => <option key={y.id} value={y.start}>{`Beginn ${y.name}`}</option>)}
            </select>
          </Field>
        </Fields>
        {!text && <DropZone multiple={false} accept=".csv,.txt,text/csv" onFiles={(f) => void readText(f[0]!).then(setText)}>CSV-Datei hierher ziehen oder auswählen</DropZone>}
        {preview.error && <Callout tone="bad" title={preview.error.message} />}
        {text && !lines && !preview.error && <Spinner label="Wird geprüft" />}
        {bad > 0 && <Callout tone="warn" title={bad === 1 ? 'Eine Zeile passt noch nicht.' : `${bad} Zeilen passen noch nicht.`}>Bitte in der Datei korrigieren und neu laden. Es wird nichts halb übernommen.</Callout>}
        {lines && (
          <div className="border border-line rounded-lg overflow-hidden">
            <Table height={380} rows={lines} rowKey={(l) => l.line} columns={[
              { key: 'line', label: 'Zeile', width: 60 }, { key: 'number', label: 'Nr.' }, { key: 'name', label: 'Bezeichnung' }, { key: 'account', label: 'Konto' }, { key: 'acquired', label: 'Zugang', wide: true }, { key: 'plan', label: 'Abschreibung', wide: true },
              { key: 'cost', label: 'Kosten', type: 'money', render: (l) => <Money cents={l.cost} /> },
              { key: 'problem', label: 'Prüfung', render: (l) => (l.problem ? <span className="text-bad">{l.problem}</span> : <Badge tone="good">passt</Badge>) },
            ]} />
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const main = useMainBook()
  const { data } = api.assets.settings.use({ clientId: client.id })
  const [draft, setDraft] = useState<typeof data>()
  const save = api.assets.saveSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const value = draft ?? data
  if (!value) return null
  const free = ownBooks.find((b) => !value.own[b])
  const setOwn = (book: (typeof ownBooks)[number], v: OwnValuation | undefined) => setDraft({ ...value, own: { ...value.own, [book]: v } })
  return (
    <Dialog open size="lg" onClose={onClose} title="Einstellungen für Anlagen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, ...value })}>Speichern</Button></>}>
      <Switch checked={value.lowValueGone} onChange={(lowValueGone) => setDraft({ ...value, lowValueGone })} label="Geringwertige Wirtschaftsgüter gelten als abgegangen" hint="Sie verlassen den Anlagenspiegel im Jahr des Zugangs, Sammelposten nach fünf Jahren." />
      {main === 'hgb' && <Switch checked={value.ifrs} onChange={(ifrs) => setDraft({ ...value, ifrs })} label="Bewertung nach IFRS" hint="Eigene Pläne mit Komponenten und Neubewertung, dazu eine Überleitung zum HGB. Gebucht wird davon nichts." />}
      {main === 'hgb' && value.ifrs && <Field label="Steuersatz für latente Steuern in Prozent" className="mt-3 max-w-72"><NumberInput value={value.ifrsTaxRate} onChange={(v) => setDraft({ ...value, ifrsTaxRate: v ?? 0 })} /></Field>}
      <section className="mt-5 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-semibold">Eigene Bewertungen</h3><p className="text-sm text-muted">Bis zu zwei, zum Beispiel für die Bank. Sie stehen im Verzeichnis und in den Auswertungen, gebucht wird davon nichts.</p></div>
          {free && <Button size="sm" icon={Plus} onClick={() => setOwn(free, { name: '', method: 'main', rate: null, life: 'main', value: null })}>Bewertung</Button>}
        </div>
        {ownBooks.map((b) => value.own[b] && <OwnFields key={b} value={value.own[b]} onChange={(v) => setOwn(b, v)} />)}
      </section>
      <Field label="Erste Inventarnummer" className="mt-3 max-w-52"><NumberInput digits={0} value={value.firstNumber} onChange={(v) => v && setDraft({ ...value, firstNumber: v })} /></Field>
    </Dialog>
  )
}

const ownMethods = { main: 'wie der Hauptplan', linear: 'Linear', declining: 'Degressiv' }
const ownLives = { main: 'wie der Hauptplan', years: 'feste Jahre', percent: 'Anteil in Prozent' }
/** Name, method and life of a valuation; single assets may have a plan of their own there. */
function OwnFields({ value, onChange }: { value: OwnValuation; onChange: (value: OwnValuation | undefined) => void }) {
  const set = (change: Partial<OwnValuation>) => onChange({ ...value, ...change })
  return (
    <div className="rounded-lg border border-line p-3 flex items-start gap-3">
      <div className="flex-1 min-w-0"><Fields columns={3}>
        <Field label="Name"><TextInput value={value.name} maxLength={30} placeholder="Bankbewertung" onChange={(name) => set({ name })} /></Field>
        <Field label="Methode"><Select value={value.method} onChange={(method) => set({ method, rate: method === 'declining' ? 2000 : null })} options={ownMethods} /></Field>
        {value.method === 'declining' && <Field label="Satz in Prozent"><NumberInput digits={2} value={value.rate ? value.rate / 100 : null} onChange={(v) => set({ rate: v ? Math.round(v * 100) : null })} /></Field>}
        <Field label="Nutzungsdauer"><Select value={value.life} onChange={(life) => set({ life, value: life === 'percent' ? 150 : life === 'years' ? 10 : null })} options={ownLives} /></Field>
        {value.life !== 'main' && <Field label={value.life === 'years' ? 'Jahre' : 'Prozent der Dauer'}><NumberInput value={value.value} onChange={(v) => set({ value: v })} /></Field>}
      </Fields></div>
      <Button size="sm" look="quiet" icon={X} aria-label="Bewertung entfernen" onClick={() => onChange(undefined)} />
    </div>
  )
}
