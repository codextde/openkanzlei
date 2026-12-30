import { useEffect, useRef, useState } from 'react'
import { Trash2, Upload } from 'lucide-react'
import { addDays, today } from '~/core/dates.ts'
import { circles, type Circle, emptyLine, formatNumber, isPattern, type SalesKind, salesKinds } from '~/core/einvoice/sales.ts'
import { api, fileUrl, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Field, Fields, NumberInput, Page, Segmented, Select, Spinner, Switch, Table, Tabs, TextArea, TextInput, toast } from '../../kit/index.ts'
import { formats } from './CustomerForm.tsx'
import { blankDoc, LivePreview, type Settings } from './shared.tsx'

type Tab = 'layout' | 'texts' | 'defaults' | 'numbers'
type Values = Pick<Settings, 'color' | 'logoPosition' | 'logoHeight' | 'showName' | 'footer' | 'articleNumbers' | 'giroCode' | 'format' | 'smallBusiness' | 'exemptionReason' | 'grossPrices' | 'termDays' | 'skontoDays' | 'skontoPercent' | 'quoteDays' | 'texts'>
const valuesOf = (s: Settings): Values => ({ color: s.color, logoPosition: s.logoPosition, logoHeight: s.logoHeight, showName: s.showName, footer: s.footer, articleNumbers: s.articleNumbers, giroCode: s.giroCode, format: s.format, smallBusiness: s.smallBusiness, exemptionReason: s.exemptionReason, grossPrices: s.grossPrices, termDays: s.termDays, skontoDays: s.skontoDays, skontoPercent: s.skontoPercent, quoteDays: s.quoteDays, texts: s.texts })

export default function Layout() {
  const client = useClient()
  const settings = api.invoicing.settings.use({ clientId: client.id })
  if (!settings.data) return <Spinner />
  return <LayoutForm settings={settings.data} />
}

function LayoutForm({ settings }: { settings: Settings }) {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const [tab, setTab] = useState<Tab>('layout')
  const [values, setValues] = useState(() => valuesOf(settings))
  const [kind, setKind] = useState<Exclude<SalesKind, 'cancel'>>('invoice')
  const [language, setLanguage] = useState<'de' | 'en'>('de')
  const saved = useRef(JSON.stringify(values))
  const save = api.invoicing.saveSettings.useMutation()
  const text = JSON.stringify(values)
  const ready = /^#[0-9a-f]{6}$/i.test(values.color)
  useEffect(() => {
    if (!mayWrite || saved.current === text || !ready) return
    const timer = setTimeout(() => save.mutate({ clientId: client.id, settings: JSON.parse(text) as Values }, { onSuccess: () => (saved.current = text) }), 700)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, mayWrite, ready])
  const set = (change: Partial<Values>) => setValues({ ...values, ...change })

  const day = today()
  const sample = { ...blankDoc(kind, { ...settings, ...values }, day), language, deliveryDate: addDays(day, -2), periodStart: null, periodEnd: null, lines: [{ ...emptyLine(), articleNumber: 'A-100', name: language === 'en' ? 'Sample item' : 'Beispielartikel', details: language === 'en' ? 'With a description' : 'Mit einer Beschreibung', quantity: 2, unitPrice: 12_500 }, { ...emptyLine(), articleNumber: 'S-010', name: language === 'en' ? 'Installation' : 'Montage', quantity: 1.5, unit: 'HUR', unitPrice: 6200 }] }
  const status = save.isPending ? 'Speichert' : saved.current === text ? 'Änderungen werden sofort gespeichert' : 'Speichert gleich'

  return (
    <Page title="Vorlage und Nummern" hint={mayWrite ? status : undefined} fill>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'layout', label: 'Aussehen' }, { value: 'texts', label: 'Texte' }, { value: 'defaults', label: 'Vorgaben' }, { value: 'numbers', label: 'Nummern' }]} />
      {tab === 'numbers' ? <Numbers settings={settings} /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,44%)] lg:flex-1 lg:min-h-0">
          <fieldset disabled={!mayWrite} className="grid gap-4 content-start lg:overflow-y-auto lg:pb-4 min-w-0">
            {tab === 'layout' && <Look values={values} set={set} logo={settings.logo} />}
            {tab === 'texts' && <Texts values={values} set={set} settings={settings} kind={kind} setKind={setKind} language={language} setLanguage={setLanguage} />}
            {tab === 'defaults' && <Defaults values={values} set={set} vat={client.vatMethod} />}
          </fieldset>
          <LivePreview clientId={client.id} body={{ kind, doc: sample, settings: { ...values, logoHeight: Math.min(40, Math.max(8, values.logoHeight)) }, logo: settings.logo?.sha }} className="min-h-[520px] lg:min-h-0! lg:aspect-[210/303] lg:max-h-full w-full self-start" />
        </div>
      )}
    </Page>
  )
}

function Look({ values, set, logo }: { values: Values; set: (change: Partial<Values>) => void; logo: Settings['logo'] }) {
  const client = useClient()
  const input = useRef<HTMLInputElement>(null)
  const remove = api.invoicing.removeLogo.useMutation({ success: 'Logo entfernt' })
  const [colour, setColour] = useState(values.color)
  return (
    <>
      <Card title="Logo und Farbe">
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="w-40 h-20 rounded-md border border-line bg-white flex items-center justify-center overflow-hidden">{logo ? <img src={`${fileUrl(`invoicing/${client.id}/logo`)}?${logo.sha.slice(0, 8)}`} alt="Logo" className="w-full h-full object-contain p-2" /> : <span className="text-[#8c8e95] text-sm">Kein Logo</span>}</div>
            <div className="flex gap-2">
              <Button icon={Upload} onClick={() => input.current?.click()}>{logo ? 'Logo ersetzen' : 'Logo hochladen'}</Button>
              {logo && <Button look="quiet" icon={Trash2} aria-label="Logo entfernen" onClick={() => remove.mutate({ clientId: client.id })} />}
              <input ref={input} type="file" hidden accept="image/png,image/jpeg" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) upload(`invoicing/${client.id}/logo`, files).then(() => toast('Logo gespeichert')).catch((x: Error) => toast(x.message, 'bad')) }} />
            </div>
            <span className="text-muted">PNG oder JPG, gern 600 Punkte breit</span>
          </div>
          <Fields columns={3}>
            <Field label="Logo steht"><Segmented value={values.logoPosition} onChange={(logoPosition) => set({ logoPosition })} items={[{ value: 'left', label: 'Links' }, { value: 'right', label: 'Rechts' }]} /></Field>
            <Field label="Höhe in mm"><NumberInput digits={0} value={values.logoHeight} onChange={(v) => v && set({ logoHeight: v })} /></Field>
            <Field label="Farbe" hint="Überschrift und Linien"><div className="flex gap-2"><input type="color" aria-label="Farbe wählen" className="control w-12! p-1!" value={values.color} onChange={(e) => (set({ color: e.target.value }), setColour(e.target.value))} /><TextInput aria-label="Farbwert" value={colour} onChange={(v) => (setColour(v), /^#[0-9a-f]{6}$/i.test(v) && set({ color: v }))} /></div></Field>
          </Fields>
          <Switch label="Firmennamen oben zeigen" hint="Aus, wenn er schon im Logo steht." checked={values.showName} onChange={(showName) => set({ showName })} />
        </div>
      </Card>
      <Card title="Fußzeile">
        <div className="grid gap-3">
          <p className="text-muted">Leer gelassen stehen dort Anschrift, Kontakt, Bankverbindung und Steuernummer aus den Stammdaten.</p>
          <Fields>{[0, 1, 2, 3].map((i) => <Field key={i} label={`Spalte ${i + 1}`}><TextArea rows={3} value={values.footer[i] ?? ''} onChange={(v) => set({ footer: Array.from({ length: 4 }, (_, k) => (k === i ? v : (values.footer[k] ?? ''))) })} /></Field>)}</Fields>
        </div>
      </Card>
      <Card title="Inhalt">
        <Switch label="Artikelnummern zeigen" checked={values.articleNumbers} onChange={(articleNumbers) => set({ articleNumbers })} />
        <Switch label="GiroCode zeigen" hint="Der Kunde scannt ihn mit der Banking-App und muss nichts abtippen." checked={values.giroCode} onChange={(giroCode) => set({ giroCode })} />
      </Card>
    </>
  )
}

function Texts({ values, set, settings, kind, setKind, language, setLanguage }: { values: Values; set: (change: Partial<Values>) => void; settings: Settings; kind: SalesKind; setKind: (kind: Exclude<SalesKind, 'cancel'>) => void; language: 'de' | 'en'; setLanguage: (language: 'de' | 'en') => void }) {
  const field = (key: string, standard: string, label: string, rows = 4) => {
    const own = values.texts[key]
    return <Field label={label} hint={own !== undefined && own !== standard ? <button type="button" className="text-accent" onClick={() => { const { [key]: _, ...texts } = values.texts; set({ texts }) }}>Wieder den Standardtext nehmen</button> : undefined}><TextArea rows={rows} value={own ?? standard} onChange={(v) => set({ texts: { ...values.texts, [key]: v } })} /></Field>
  }
  const { cancel: _, ...kinds } = salesKinds
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <div className="w-56"><Select aria-label="Dokument" value={kind as Exclude<SalesKind, 'cancel'>} options={(Object.keys(kinds) as Exclude<SalesKind, 'cancel'>[]).map((k) => ({ value: k, label: salesKinds[k].title }))} onChange={setKind} /></div>
        <Segmented value={language} onChange={setLanguage} items={[{ value: 'de', label: 'Deutsch' }, { value: 'en', label: 'Englisch' }]} />
      </div>
      <Card><div className="grid gap-4">
        {field(`${kind}.${language}.intro`, settings.standard[`${kind}.${language}.intro`] ?? '', 'Vor den Positionen')}
        {field(`${kind}.${language}.closing`, settings.standard[`${kind}.${language}.closing`] ?? '', 'Am Ende')}
      </div></Card>
      <Card title="E-Mail"><div className="grid gap-4">
        {field(`mail.${language}.subject`, settings.mailTexts[`mail.${language}.subject`] ?? '', 'Betreff', 1)}
        {field(`mail.${language}.text`, settings.mailTexts[`mail.${language}.text`] ?? '', 'Nachricht', 7)}
      </div></Card>
      <p className="text-muted">Platzhalter: {'{Titel} {Nummer} {Datum} {Betrag} {Faellig} {Kunde} {Firma}'}, bei Korrekturen auch {'{Bezug}'}. Zahlungsziel, Skonto und die Steuerhinweise setzt das Programm selbst ein.</p>
    </>
  )
}

function Defaults({ values, set, vat }: { values: Values; set: (change: Partial<Values>) => void; vat: string }) {
  return (
    <>
      <Card title="Zahlung"><Fields columns={3}>
        <Field label="Zahlungsziel in Tagen"><NumberInput digits={0} min={0} max={365} value={values.termDays} onChange={(v) => set({ termDays: v ?? 0 })} /></Field>
        <Field label="Skonto in %"><NumberInput min={0} max={50} value={values.skontoPercent} onChange={(skontoPercent) => set({ skontoPercent })} /></Field>
        <Field label="Skonto bei Zahlung in Tagen"><NumberInput digits={0} min={0} max={365} value={values.skontoDays} onChange={(skontoDays) => set({ skontoDays })} /></Field>
        <Field label="Angebote gelten Tage"><NumberInput digits={0} min={1} max={365} value={values.quoteDays} onChange={(v) => set({ quoteDays: v ?? 30 })} /></Field>
      </Fields></Card>
      <Card title="Umsatzsteuer"><div className="grid gap-3">
        <Switch label="Kleinunternehmer (§ 19 UStG)" hint="Rechnungen kommen ohne Umsatzsteuer, mit dem Hinweis, den das Gesetz verlangt." checked={values.smallBusiness} onChange={(smallBusiness) => set({ smallBusiness })} />
        {values.smallBusiness && vat !== 'none' && <Callout tone="warn" title="In den Stammdaten ist Umsatzsteuer eingerichtet">Bitte klären Sie mit der Kanzlei, ob die Kleinunternehmerregelung gilt.</Callout>}
        <Switch label="Preise mit Umsatzsteuer eingeben" hint="Für Unternehmen, die vor allem an Privatkunden verkaufen. Gilt auch für die Preise der Artikel." checked={values.grossPrices} onChange={(grossPrices) => set({ grossPrices })} />
        <Field label="Grund bei steuerfreien Leistungen"><TextInput placeholder="Heilbehandlung, steuerfrei nach § 4 Nr. 14 UStG" value={values.exemptionReason} onChange={(exemptionReason) => set({ exemptionReason })} /></Field>
      </div></Card>
      <Card title="E-Rechnung"><div className="grid gap-3">
        <Field label="Format neuer Rechnungen"><Select value={values.format} options={formats} onChange={(format) => set({ format })} /></Field>
        <p className="text-muted">Zwischen Unternehmen im Inland ist die E-Rechnung Pflicht, für Aussteller mit Übergangsfristen bis Ende 2026 und bis Ende 2027 bei höchstens 800.000 € Vorjahresumsatz (§ 27 Abs. 38 UStG). „PDF mit Rechnungsdaten“ erfüllt sie und lässt sich trotzdem wie jedes PDF lesen.</p>
      </div></Card>
    </>
  )
}

function Numbers({ settings }: { settings: Settings }) {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const report = api.invoicing.numberReport.use({ clientId: client.id })
  const save = api.invoicing.setNumber.useMutation({ success: 'Gespeichert' })
  const [draft, setDraft] = useState<Partial<Record<Circle, { pattern: string; next: number | null }>>>({})
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <Card title="Aufbau der Nummern">
        <div className="grid gap-4">
          <p className="text-muted">{'{NNNN}'} ist der Zähler, {'{JJJJ}'} oder {'{JJ}'} das Jahr, {'{MM}'} der Monat. Steht das Jahr in der Nummer, beginnt der Zähler jedes Jahr bei 1.</p>
          {settings.numbers.map((n) => {
            const d = draft[n.circle] ?? { pattern: n.pattern, next: n.next.counter }
            const change = (c: Partial<typeof d>) => setDraft({ ...draft, [n.circle]: { ...d, ...c } })
            const valid = isPattern(d.pattern) && Boolean(d.next)
            const dirty = d.pattern !== n.pattern || d.next !== n.next.counter
            return (
              <div key={n.circle} className="grid grid-cols-[minmax(0,1fr)_84px_auto] gap-2 items-end">
                <Field label={n.label} hint={valid ? `Als Nächstes: ${formatNumber(d.pattern, d.next!, today())}` : undefined} error={!isPattern(d.pattern) && 'Es braucht genau einen Zähler wie {NNNN}.'}><TextInput disabled={!mayWrite} value={d.pattern} onChange={(pattern) => change({ pattern })} /></Field>
                <Field label="Zähler" hint={'\u00a0'}><NumberInput disabled={!mayWrite} digits={0} value={d.next} onChange={(next) => change({ next })} /></Field>
                <div className="pb-6"><Button disabled={!dirty || !valid || !mayWrite} busy={save.isPending && save.variables?.circle === n.circle} onClick={() => save.mutate({ clientId: client.id, circle: n.circle, pattern: d.pattern, next: d.next! }, { onSuccess: () => setDraft(({ [n.circle]: _, ...rest }) => rest) })}>Ändern</Button></div>
              </div>
            )
          })}
        </div>
      </Card>
      <Card title="Vergebene Nummern" flush>
        <Table rows={report.data} rowKey={(r) => `${r.circle}${r.year}`} empty={<p className="px-4 pb-4 text-muted">Noch keine Nummer vergeben.</p>} columns={[
          { key: 'circle', label: 'Kreis', render: (r) => circles[r.circle].label }, { key: 'year', label: 'Jahr', render: (r) => r.year || 'fortlaufend' }, { key: 'first', label: 'Von', className: 'whitespace-nowrap' }, { key: 'last', label: 'Bis', className: 'whitespace-nowrap' }, { key: 'count', label: 'Anzahl', type: 'number' },
          { key: 'missing', label: 'Lücken', render: (r) => (r.missing ? <Badge tone="warn">{r.missing} fehlen</Badge> : <Badge tone="good">keine</Badge>) },
        ]} />
        <p className="px-4 py-3 text-muted">Eine Nummer entsteht erst beim Fertigstellen. Gelöschte Entwürfe hinterlassen deshalb keine Lücke.</p>
      </Card>
    </div>
  )
}
