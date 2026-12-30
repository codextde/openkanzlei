import { useState } from 'react'
import { FileText, PenLine, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { activities, type Activity, type Cbcr, type CbcrCountry, type CbcrEntity, cbcrProblems, emptyCountry, emptyEntity, entityRoles, reportingRoles } from '~/core/tax/reliefs/cbcr.ts'
import { fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Checkbox, DateInput, Empty, Facts, Field, Fields, Spinner, Table, TextArea } from '../../kit/index.ts'
import { Cash, Num, whole } from '../advisory/shared.tsx'
import { Choice, Editor, Files, Group, Line, Missing, newId, State, stateName, Text, useReport, type View } from './shared.tsx'

export default function CbcrPage({ year, mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('cbcr', year)
  const [head, setHead] = useState(false)
  const [country, setCountry] = useState<CbcrCountry | null>(null)
  if (!report || !data) return <Spinner />
  const known = data.countries.some((c) => c.id === country?.id)
  const problems = cbcrProblems(data)
  const keep = (countries: CbcrCountry[]) => save({ ...data, countries }, () => setCountry(null))
  const add = mayWrite && <Button size="sm" look={data.countries.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setCountry(emptyCountry(newId(), data.countries.length ? '' : 'DE'))}>Land</Button>
  return (
    <>
      {data.countries.length > 0 && <Missing items={problems} />}
      <Card title="Konzern und berichtende Gesellschaft" actions={mayWrite && <Button size="sm" icon={PenLine} onClick={() => setHead(true)}>Ändern</Button>}>
        <Facts columns={2} items={[['Konzern', data.group], ['Zeitraum', `${formatDate(data.start)} bis ${formatDate(data.end)}`], ['Berichtende Gesellschaft', data.entity.name], ['Rolle', reportingRoles[data.role]], ['Steuernummer', data.entity.taxNumber], ['BZSt-Nummer', data.bzNumber]]} />
      </Card>
      <Card flush title="Länder" actions={data.countries.length > 0 && add}>
        {data.countries.length === 0 ? <Empty title="Noch kein Land" action={add}>Tragen Sie je Staat die zusammengefassten Zahlen und die Gesellschaften ein. Pflicht ist der Bericht ab 750 Mio. € Konzernumsatz im Vorjahr.</Empty> : (
          <Table rows={data.countries} rowKey={(c) => c.id} onRow={setCountry} columns={[
            { key: 'country', label: 'Land', value: (c) => stateName(c.country) },
            { key: 'revenue', label: 'Erträge', type: 'money', value: (c) => c.unrelated + c.related, render: (c) => whole(c.unrelated + c.related) },
            { key: 'profit', label: 'Ergebnis vor Steuern', type: 'money', wide: true, render: (c) => whole(c.profit) },
            { key: 'taxPaid', label: 'Gezahlte Steuern', type: 'money', wide: true, render: (c) => whole(c.taxPaid) },
            { key: 'employees', label: 'Beschäftigte', type: 'number', wide: true },
            { key: 'entities', label: 'Gesellschaften', type: 'number', value: (c) => c.entities.length },
          ]} />
        )}
      </Card>
      <Files report={report} kind="cbcr" ready={problems.length === 0} mayWrite={mayWrite}>
        XML nach dem Schema des BZSt mit dem Bericht im Format der OECD. Hochladen im BZSt online.portal, spätestens ein Jahr nach Ablauf des Wirtschaftsjahres. Ändern sich später Zahlen, meldet die nächste Datei nur das Geänderte.
      </Files>
      <div><Button icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/cbcr/${year}/sheet.pdf`)}>Bericht als PDF</Button></div>
      {head && <HeadEditor data={data} busy={busy} onClose={() => setHead(false)} onSave={(d) => save(d, () => setHead(false))} />}
      {country && <CountryEditor country={country} busy={busy} onClose={() => setCountry(null)} onSave={mayWrite ? (c) => keep(known ? data.countries.map((x) => (x.id === c.id ? c : x)) : [...data.countries, c]) : undefined} onRemove={known ? () => keep(data.countries.filter((x) => x.id !== country.id)) : undefined} />}
    </>
  )
}

const HeadEditor = ({ data, busy, onSave, onClose }: { data: Cbcr; busy: boolean; onSave: (d: Cbcr) => void; onClose: () => void }) => (
  <Editor start={data} title="Konzern und berichtende Gesellschaft" busy={busy} onSave={onSave} onClose={onClose}>
    {(d, set) => {
      const own = (change: Partial<Cbcr['entity']>) => set({ entity: { ...d.entity, ...change } })
      return <>
        <Fields>
          <Text label="Name des Konzerns" value={d.group} onChange={(group) => set({ group })} />
          <Choice label="Rolle der berichtenden Gesellschaft" value={d.role} onChange={(role) => set({ role })} options={reportingRoles} />
          <Field label="Wirtschaftsjahr von"><DateInput value={d.start} onChange={(start) => start && set({ start })} /></Field>
          <Field label="bis"><DateInput value={d.end} onChange={(end) => end && set({ end })} /></Field>
        </Fields>
        <Group title="Berichtende Gesellschaft">
          <Fields>
            <Text label="Name" value={d.entity.name} onChange={(name) => own({ name })} /><Text label="Steuernummer" value={d.entity.taxNumber} onChange={(taxNumber) => own({ taxNumber: taxNumber.replace(/\D/g, '') })} hint="Bundesschema, 12 Ziffern" />
            <Text label="Straße" value={d.entity.street} onChange={(street) => own({ street })} /><Text label="PLZ" value={d.entity.zip} onChange={(zip) => own({ zip })} /><Text label="Ort" value={d.entity.city} onChange={(city) => own({ city })} />
          </Fields>
        </Group>
        <Group title="Übermittlung">
          <Fields>
            <Text label="Wer lädt die Datei hoch" value={d.sender} onChange={(sender) => set({ sender })} /><Text label="BZSt-Nummer" value={d.bzNumber} onChange={(bzNumber) => set({ bzNumber: bzNumber.toUpperCase().replace(/\s/g, '') })} hint="Zwei Buchstaben und neun Ziffern" />
          </Fields>
          <Field label="Erläuterungen" hint="Zum Beispiel, aus welchen Abschlüssen die Zahlen stammen"><TextArea rows={3} value={d.info} onChange={(info) => set({ info })} /></Field>
        </Group>
      </>
    }}
  </Editor>
)

const figures = { unrelated: 'Erträge mit fremden Dritten', related: 'Erträge mit Nahestehenden', profit: 'Ergebnis vor Ertragsteuern', taxPaid: 'Gezahlte Ertragsteuern', taxAccrued: 'Ertragsteuern des Jahres, noch zu zahlen', capital: 'Eigenkapital', earnings: 'Einbehaltener Gewinn', assets: 'Materielle Vermögenswerte' } as const
function CountryEditor({ country, busy, onSave, onRemove, onClose }: { country: CbcrCountry; busy: boolean; onSave?: (c: CbcrCountry) => void; onRemove?: () => void; onClose: () => void }) {
  const [entity, setEntity] = useState<CbcrEntity | null>(null)
  return (
    <Editor start={country} title={country.country ? stateName(country.country) : 'Land'} hint="Zahlen aller Gesellschaften dieses Staates zusammen" busy={busy} onSave={onSave} onRemove={onRemove} onClose={onClose}>
      {(c, set) => entity ? (
        <EntityFields start={entity} onClose={() => setEntity(null)} onSave={(e) => { set({ entities: c.entities.some((x) => x.id === e.id) ? c.entities.map((x) => (x.id === e.id ? e : x)) : [...c.entities, e] }); setEntity(null) }}
          onRemove={c.entities.some((x) => x.id === entity.id) ? () => { set({ entities: c.entities.filter((x) => x.id !== entity.id) }); setEntity(null) } : undefined} />
      ) : <>
        <Fields>
          <State label="Steuerhoheitsgebiet" value={c.country} onChange={(code) => set({ country: code })} /><Num label="Beschäftigte, Vollzeit" digits={0} value={c.employees} onChange={(employees) => set({ employees })} />
          {(Object.keys(figures) as (keyof typeof figures)[]).map((key) => <Cash key={key} label={figures[key]} value={c[key]} onChange={(n) => set({ [key]: n })} />)}
        </Fields>
        <Group title="Gesellschaften und Betriebsstätten">
          {c.entities.length > 0 && <ul className="border border-line rounded-md">{c.entities.map((e) => <Line key={e.id} title={e.name || 'Ohne Namen'} sub={e.activities.map((a) => activities[a]).join(', ') || 'Tätigkeit fehlt'} onClick={() => setEntity(e)} />)}</ul>}
          {onSave && <div><Button size="sm" icon={Plus} onClick={() => setEntity(emptyEntity(newId()))}>Gesellschaft</Button></div>}
        </Group>
      </>}
    </Editor>
  )
}
function EntityFields({ start, onSave, onRemove, onClose }: { start: CbcrEntity; onSave: (e: CbcrEntity) => void; onRemove?: () => void; onClose: () => void }) {
  const [e, setE] = useState(start)
  const set = (change: Partial<CbcrEntity>) => setE({ ...e, ...change })
  const toggle = (a: Activity, on: boolean) => set({ activities: on ? [...e.activities, a] : e.activities.filter((x) => x !== a) })
  return (
    <Group title="Gesellschaft">
      <Fields>
        <Text label="Name" value={e.name} onChange={(name) => set({ name })} /><Text label="Steuernummer in diesem Staat" value={e.tin} onChange={(tin) => set({ tin })} hint="Leer lassen, wenn es keine gibt" />
        <Text label="Straße" value={e.street} onChange={(street) => set({ street })} /><Text label="PLZ" value={e.zip} onChange={(zip) => set({ zip })} /><Text label="Ort" value={e.city} onChange={(city) => set({ city })} />
        <State label="Gegründet nach dem Recht von" value={e.incorporated} onChange={(incorporated) => set({ incorporated })} hint="Nur wenn es ein anderer Staat ist" />
        <Choice label="Besondere Rolle" value={e.role} onChange={(role) => set({ role })} options={entityRoles} />
      </Fields>
      <Field label="Wichtigste Tätigkeiten"><div className="grid gap-2 sm:grid-cols-2">{(Object.keys(activities) as Activity[]).map((a) => <Checkbox key={a} checked={e.activities.includes(a)} onChange={(on) => toggle(a, on)} label={activities[a]} />)}</div></Field>
      {e.activities.includes('CBC513') && <Text label="Sonstige Tätigkeit" value={e.other} onChange={(other) => set({ other })} />}
      <div className="flex gap-2">{onRemove && <Button size="sm" look="quiet" onClick={onRemove}>Entfernen</Button>}<span className="flex-1" /><Button size="sm" onClick={onClose}>Zurück</Button><Button size="sm" look="primary" onClick={() => onSave(e)}>Zum Land</Button></div>
    </Group>
  )
}
