import { useState } from 'react'
import { FileDown, FileText, PenLine, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { agreementFrom, dealsOf, emptyDeal, emptySeller, exemptions, inEu, nexusReasons, payOf, type Platform, platformActivities, type PlatformActivity, type PlatformDeal, platformProblems, type PlatformQuarter, type PlatformSeller, propertyKinds, reportable, sellerName, sellerProblems } from '~/core/tax/reliefs/platform.ts'
import { fileUrl, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, DropZone, Empty, Facts, Field, Fields, MoneyInput, NumberInput, Spinner, Table, toast } from '../../kit/index.ts'
import { Choice, Codes, Editor, Files, Group, Line, Missing, newId, State, stateName, Text, useReport, type View } from './shared.tsx'

export default function PlatformPage({ year, mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('platform', year)
  const [head, setHead] = useState(false)
  const [states, setStates] = useState(false)
  const [seller, setSeller] = useState<PlatformSeller | null>(null)
  const [reading, setReading] = useState(false)
  if (!report || !data) return <Spinner />
  const known = data.sellers.some((s) => s.id === seller?.id)
  const problems = platformProblems(data)
  const keep = (sellers: PlatformSeller[]) => save({ ...data, sellers }, () => setSeller(null))
  const path = `reliefs/${client.id}/duty-sheets/platform/${year}`
  const read = (files: File[]) => {
    if (!files[0]) return
    setReading(true)
    upload<{ count: number }>(`reliefs/${client.id}/platform-sellers`, [files[0]], { year: String(year) }).then(({ count }) => toast(count === 1 ? 'Ein Anbieter eingelesen' : `${count.toLocaleString('de-DE')} Anbieter eingelesen`), (e: Error) => toast(e.message, 'bad')).finally(() => setReading(false))
  }
  const add = mayWrite && <><Button size="sm" icon={FileDown} href={fileUrl(`${path}/vorlage.csv`)}>Vorlage</Button><Button size="sm" icon={Plus} onClick={() => setSeller(emptySeller(newId()))}>Anbieter</Button></>
  const rows = data.sellers.map((s) => ({ s, id: s.id, name: sellerName(s), pay: payOf(s.deals), deals: dealsOf(s.deals), ...reported(s, data.agreement.states) }))
  return (
    <>
      {data.sellers.length > 0 && <Missing items={problems} />}
      {report.files.length > 0 && report.next === 'correction' && data.sellers.length > 0 && <Callout tone="accent">Die nächste Datei berichtigt nur. Neue Anbieter gehen danach in einer zweiten Datei, weil das BZSt beides nicht zusammen annimmt. Zeit ist bis zum Ende des Kalenderhalbjahres, in dem der Fehler bekannt wurde (§ 13 Abs. 1 PStTG).</Callout>}
      <Card title="Plattformbetreiber" actions={mayWrite && <Button size="sm" icon={PenLine} onClick={() => setHead(true)}>Ändern</Button>}>
        <Facts columns={2} items={[['Name', data.operator.name], ['Steuernummer', data.operator.taxNumber], ['Anschrift', [data.operator.street, [data.operator.zip, data.operator.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Plattform', data.operator.names.join(', ')], ['Warum in Deutschland', nexusReasons[data.operator.nexus]]]} />
      </Card>
      {year >= agreementFrom && (
        <Card title="Drittstaaten mit Abkommen" actions={mayWrite && <Button size="sm" icon={PenLine} onClick={() => setStates(true)}>Ändern</Button>}>
          {data.agreement.states.length > 0 && <Facts columns={2} items={[['Staaten', data.agreement.states.map(stateName).join(', ')], ['Bekanntgemacht am', data.agreement.date && formatDate(data.agreement.date)]]} />}
          <p className="text-muted">Ab {agreementFrom} ist auch zu melden, wer in einem solchen Staat ansässig ist oder dort eine Unterkunft vermietet (§ 1 Abs. 1 Nr. 2, § 4 Abs. 6 PStTG). {data.agreement.states.length === 0 && 'Welche Staaten das für Deutschland sind, war am 31.12.2026 noch nicht bekannt gemacht. Die letzte Übersicht des BZSt vom 19.11.2025 führt Kanada, Neuseeland und das Vereinigte Königreich, für Deutschland alle drei als nicht aktiviert. Sobald die Liste da ist, tragen Sie Tag und Staaten hier ein; bis dahin meldet die Datei nur Anbieter mit Bezug zur EU.'}</p>
        </Card>
      )}
      <Card flush title="Anbieter" actions={data.sellers.length > 0 && add}>
        {data.sellers.length === 0 ? <Empty title="Noch keine Anbieter" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>Lesen Sie die Liste ein, die der Mandant aus seiner Plattform ausgibt. Die Vorlage nennt alle Spalten, eine Zeile je Anbieter und Tätigkeit.</Empty> : (
          <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => setSeller(r.s)} height={rows.length > 200 ? 560 : undefined} columns={[
            { key: 'name', label: 'Anbieter', render: (r) => <><span className="block">{r.name}</span><span className="block text-sm text-muted">Nummer {r.id}</span></> },
            { key: 'state', label: 'Stand', wide: true, render: (r) => <><Badge tone={r.tone}>{r.state}</Badge>{r.note && <span className="block text-sm text-muted">{r.note}</span>}</> },
            { key: 'deals', label: 'Geschäfte', type: 'number', wide: true },
            { key: 'pay', label: 'Vergütung', type: 'money' },
          ]} />
        )}
        {mayWrite && <div className="p-4"><DropZone compact multiple={false} accept=".csv,.xlsx,.txt" busy={reading} onFiles={read}>{reading ? 'Wird eingelesen …' : data.sellers.length ? 'Neue Liste ablegen, sie ersetzt alle Anbieter' : 'CSV oder Excel ablegen'}</DropZone></div>}
      </Card>
      <Files report={report} kind="platform" ready={problems.length === 0 && report.next !== null} mayWrite={mayWrite}>
        XML nach dem amtlichen Datensatz 1.2 zum Hochladen im BZSt online.portal. Möglich ab dem 1. Januar nach dem Jahr. Ändert sich später etwas, meldet die nächste Datei nur das Geänderte.
      </Files>
      {rows.some((r) => r.reported) && <div><Button icon={FileText} href={fileUrl(`${path}/sheet.pdf`)}>Mitteilungen an die Anbieter</Button></div>}
      {head && <HeadEditor data={data} busy={busy} onClose={() => setHead(false)} onSave={(d) => save(d, () => setHead(false))} />}
      {states && (
        <Editor start={data.agreement} title="Drittstaaten mit Abkommen" size="md" busy={busy} onSave={(agreement) => save({ ...data, agreement }, () => setStates(false))} onClose={() => setStates(false)}>
          {(a, set) => <><Codes label="Staaten" value={a.states} onChange={(list) => set({ states: list.filter((code) => !inEu(code)) })} example="CA, GB" /><Field label="Bekanntgemacht am" hint="Tag der Liste, aus der die Staaten stammen"><DateInput value={a.date} onChange={(date) => set({ date })} /></Field></>}
        </Editor>
      )}
      {seller && <SellerEditor start={seller} busy={busy} onClose={() => setSeller(null)} onSave={mayWrite ? (s) => (data.sellers.some((x) => x.id === s.id && x.id !== seller.id) ? toast('Diese Nummer hat schon ein anderer Anbieter.', 'bad') : keep(known ? data.sellers.map((x) => (x.id === seller.id ? s : x)) : [...data.sellers, s])) : undefined} onRemove={known && mayWrite ? () => keep(data.sellers.filter((x) => x.id !== seller.id)) : undefined} />}
    </>
  )
}
function reported(s: PlatformSeller, agreed: string[]): { reported: boolean; state: string; tone: 'plain' | 'good' | 'warn'; note: string } {
  const { deals, reason } = reportable(s, agreed)
  if (!deals.length) return { reported: false, state: 'Nicht zu melden', tone: 'plain', note: reason ?? '' }
  const missing = sellerProblems(s, agreed)
  return missing.length ? { reported: true, state: 'Es fehlt etwas', tone: 'warn', note: missing.join(', ') } : { reported: true, state: 'Zu melden', tone: 'good', note: '' }
}

const HeadEditor = ({ data, busy, onSave, onClose }: { data: Platform; busy: boolean; onSave: (d: Platform) => void; onClose: () => void }) => (
  <Editor start={{ ...data.operator, text: data.operator.names.join(', ') }} title="Plattformbetreiber" busy={busy} onSave={({ text, ...o }) => onSave({ ...data, operator: { ...o, names: text.split(',').map((n) => n.trim()).filter(Boolean) } })} onClose={onClose}>
    {(o, set) => (
      <Fields>
        <Text label="Name" value={o.name} onChange={(name) => set({ name })} /><Text label="Steuernummer" value={o.taxNumber} onChange={(taxNumber) => set({ taxNumber: taxNumber.replace(/\D/g, '') })} hint="Bundesschema, 13 Ziffern" />
        <Text label="Straße" value={o.street} onChange={(street) => set({ street })} /><Text label="PLZ" value={o.zip} onChange={(zip) => set({ zip })} /><Text label="Ort" value={o.city} onChange={(city) => set({ city })} />
        <Text label="Name der Plattform" value={o.text} onChange={(text) => set({ text })} hint="Mehrere mit Komma trennen" />
        <Choice label="Warum in Deutschland" value={o.nexus} onChange={(nexus) => set({ nexus })} options={nexusReasons} />
      </Fields>
    )}
  </Editor>
)

function SellerEditor({ start, busy, onSave, onRemove, onClose }: { start: PlatformSeller; busy: boolean; onSave?: (s: PlatformSeller) => void; onRemove?: () => void; onClose: () => void }) {
  const [at, setAt] = useState<number | null>(null)
  return (
    <Editor start={start} title={start.name ? sellerName(start) : 'Anbieter'} busy={busy} onSave={onSave} onRemove={onRemove} onClose={onClose}>
      {(s, set) => {
        const deal = at === null ? undefined : s.deals[at]
        if (deal) return <DealFields deal={deal} onChange={(d) => set({ deals: s.deals.map((x, n) => (n === at ? d : x)) })} onBack={() => setAt(null)} onRemove={() => { set({ deals: s.deals.filter((_, n) => n !== at) }); setAt(null) }} />
        const person = s.kind === 'person'
        return <>
          <Fields>
            <Choice label="Art" value={s.kind} onChange={(kind) => set({ kind })} options={{ person: 'Natürliche Person, auch Einzelunternehmen', entity: 'Gesellschaft, auch GbR und Ehegatten zusammen' }} /><Text label="Anbieternummer" value={s.id} onChange={(id) => set({ id })} />
            {person && <Text label="Vorname" value={s.first} onChange={(first) => set({ first })} />}<Text label="Name" value={s.name} onChange={(name) => set({ name })} />
            <Text label="Straße" value={s.street} onChange={(street) => set({ street })} /><Text label="PLZ" value={s.zip} onChange={(zip) => set({ zip })} /><Text label="Ort" value={s.city} onChange={(city) => set({ city })} /><State label="Land" value={s.country} onChange={(country) => set({ country })} />
            <Text label={person ? 'Steuer-ID' : 'Steuernummer'} value={s.tin} onChange={(tin) => set({ tin: s.tinState === 'DE' ? tin.replace(/[\s/.]/g, '') : tin })} hint={s.tinState !== 'DE' ? undefined : person ? 'Elf Ziffern' : 'Bundesschema, 13 Ziffern'} /><State label="Erteilt von" value={s.tinState} onChange={(tinState) => set({ tinState })} />
            {person && <Field label="Geburtsdatum"><DateInput value={s.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field>}
            {person && !s.tin && <><Text label="Geburtsort" value={s.birthPlace} onChange={(birthPlace) => set({ birthPlace })} hint="Nur wenn es keine Steuer-ID gibt" /><State label="Geburtsstaat" value={s.birthState} onChange={(birthState) => set({ birthState })} /></>}
            {!person && <><Text label="Handelsregisternummer" value={s.register} onChange={(register) => set({ register })} /><Choice label="Freigestellt" value={s.exempt} onChange={(exempt) => set({ exempt })} options={exemptions} /></>}
            <Text label="USt-IdNr." value={s.vatId} onChange={(vatId) => set({ vatId: vatId.replace(/\s/g, '') })} />
            {!person && <Codes label="Betriebsstätten" value={s.branches} onChange={(branches) => set({ branches })} />}
          </Fields>
          <Group title="Tätigkeiten">
            {s.deals.length > 0 && <ul className="border border-line rounded-md">{s.deals.map((d, n) => <Line key={n} title={platformActivities[d.activity]} sub={[d.property && [d.property.street, d.property.city].filter(Boolean).join(', '), `${dealsOf([d]).toLocaleString('de-DE')} Geschäfte`].filter(Boolean).join(', ')} onClick={() => setAt(n)} />)}</ul>}
            {onSave && <div className="flex flex-wrap gap-2">{(Object.keys(platformActivities) as PlatformActivity[]).filter((a) => a === 'property' || !s.deals.some((d) => d.activity === a)).map((a) => <Button key={a} size="sm" icon={Plus} onClick={() => { setAt(s.deals.length); set({ deals: [...s.deals, emptyDeal(a)] }) }}>{platformActivities[a]}</Button>)}</div>}
          </Group>
        </>
      }}
    </Editor>
  )
}

function DealFields({ deal: d, onChange, onRemove, onBack }: { deal: PlatformDeal; onChange: (d: PlatformDeal) => void; onRemove: () => void; onBack: () => void }) {
  const p = d.property
  const own = (change: Partial<NonNullable<PlatformDeal['property']>>) => onChange({ ...d, property: { ...p!, ...change } })
  const quarter = (n: number, change: Partial<PlatformQuarter>) => onChange({ ...d, quarters: d.quarters.map((q, i) => (i === n ? { ...q, ...change } : q)) })
  return (
    <Group title={platformActivities[d.activity]}>
      {p && <Fields>
        <Text label="Straße" value={p.street} onChange={(street) => own({ street })} /><Text label="PLZ" value={p.zip} onChange={(zip) => own({ zip })} /><Text label="Ort" value={p.city} onChange={(city) => own({ city })} /><State label="Land" value={p.country} onChange={(country) => own({ country })} />
        <Choice label="Art der Unterkunft" value={p.kind} onChange={(kind) => own({ kind })} options={{ '': 'Nicht bekannt', ...propertyKinds }} />{p.kind === 'DPI910' && <Text label="Welche Art" value={p.other} onChange={(other) => own({ other })} />}
        <Text label="Grundbuchnummer" value={p.register} onChange={(register) => own({ register })} hint="Wenn bekannt" /><Field label="Vermietete Tage"><NumberInput digits={0} value={p.days} onChange={(days) => own({ days })} /></Field>
      </Fields>}
      <p className="text-sm text-muted">Vergütung ist, was der Anbieter nach Abzug von Gebühren und Steuern bekommen hat.</p>
      {d.quarters.map((q, n) => (
        <Fields key={n} columns={4}>
          <Field label={`Vergütung, ${n + 1}. Quartal`}><MoneyInput value={q.pay} onChange={(v) => quarter(n, { pay: v ?? 0 })} /></Field>
          <Field label="Geschäfte"><NumberInput digits={0} value={q.deals} onChange={(v) => quarter(n, { deals: v ?? 0 })} /></Field>
          <Field label="Gebühren"><MoneyInput value={q.fees} onChange={(v) => quarter(n, { fees: v ?? 0 })} /></Field>
          <Field label="Steuern"><MoneyInput value={q.taxes} onChange={(v) => quarter(n, { taxes: v ?? 0 })} /></Field>
        </Fields>
      ))}
      <div className="flex gap-2"><Button size="sm" look="quiet" onClick={onRemove}>Tätigkeit entfernen</Button><span className="flex-1" /><Button size="sm" onClick={onBack}>Zum Anbieter</Button></div>
    </Group>
  )
}
