import { useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { today, year as yearOf } from '~/core/dates.ts'
import { beneficialOwners, emptyHolder, emptyPerson, fictionReasons, foundationRoles, type OwnerHolder, type OwnerPerson, ownerProblems } from '~/core/tax/reliefs/beneficialOwners.ts'
import { fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, DateInput, Empty, Field, Fields, NumberInput, Spinner } from '../../kit/index.ts'
import { Num, percent } from '../advisory/shared.tsx'
import { Choice, Codes, Editor, Line, Missing, newId, State, Text, useReport, type View } from './shared.tsx'

const nameOf = (p: OwnerPerson) => [p.first, p.name].filter(Boolean).join(' ') || 'Ohne Namen'
export default function Owners({ mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('owners', 0)
  const [person, setPerson] = useState<OwnerPerson | null>(null)
  const [holder, setHolder] = useState<OwnerHolder | null>(null)
  if (!report || !data) return <Spinner />
  const { foundation } = report
  const found = beneficialOwners(data, foundation)
  const close = () => (setPerson(null), setHolder(null))
  const persons = (list: OwnerPerson[]) => save({ ...data, persons: list }, close)
  const holders = (list: OwnerHolder[]) => save({ ...data, holders: list }, close)
  const knownPerson = data.persons.some((p) => p.id === person?.id)
  const knownHolder = data.holders.some((h) => h.id === holder?.id)
  const add = mayWrite && <><Button size="sm" icon={Plus} onClick={() => setPerson(emptyPerson(newId()))}>Person</Button>{!foundation && <Button size="sm" icon={Plus} onClick={() => setHolder(emptyHolder(newId()))}>Gesellschaft</Button>}</>
  const empty = !data.persons.length && !data.holders.length
  return (
    <>
      {!empty && <Missing items={ownerProblems(data, foundation, today())} />}
      <Card flush title={foundation ? 'Personen der Stiftung' : 'Beteiligte und Vertreter'} actions={!empty && add}>
        {empty ? <Empty title="Noch niemand eingetragen" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>{foundation ? 'Tragen Sie Stifter, Vorstand und Begünstigte ein.' : 'Tragen Sie Gesellschafter und Geschäftsführer ein. Das Programm bestimmt, wer wirtschaftlich berechtigt ist.'}</Empty> : <ul>
          {data.persons.map((p) => <Line key={p.id} title={nameOf(p)} sub={foundation ? foundationRoles[p.role] : [`${percent(p.capital, 2)} am Kapital`, p.manager && 'gesetzlicher Vertreter'].filter(Boolean).join(', ')} value={found.some((f) => f.person.id === p.id) && <Badge tone="accent">Berechtigt</Badge>} onClick={() => setPerson(p)} />)}
          {data.holders.map((h) => <Line key={h.id} title={h.name || 'Ohne Namen'} sub={`${percent(h.capital, 2)} am Kapital, ${h.by === 'none' ? 'niemand beherrscht sie' : h.by ? `beherrscht von ${nameOf(data.persons.find((p) => p.id === h.by) ?? emptyPerson(''))}` : 'wer sie beherrscht, fehlt'}`} onClick={() => setHolder(h)} />)}
        </ul>}
      </Card>
      {found.length > 0 && <Card title="Für das Transparenzregister">
        <ul className="grid gap-3">{found.map((f) => <li key={f.person.id}><span className="block font-medium">{nameOf(f.person)}</span><span className="block text-muted">{f.grounds.join('; ')}</span></li>)}</ul>
        {found[0]!.fictive && <div className="mt-4"><Choice label="Warum die gesetzlichen Vertreter gelten" value={data.why} onChange={(why) => mayWrite && save({ ...data, why })} options={fictionReasons} /></div>}
      </Card>}
      {found.length > 0 && report.id && <div><Button icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/owners/${yearOf(today())}/sheet.pdf`)}>Angaben als PDF</Button></div>}
      {!empty && !report.id && mayWrite && <div><Button look="primary" busy={busy} onClick={() => save(data)}>Aus den Stammdaten übernehmen</Button></div>}
      {person && <Editor start={person} title={person.name ? nameOf(person) : 'Person'} busy={busy} onClose={close} onSave={mayWrite ? (p) => persons(knownPerson ? data.persons.map((x) => (x.id === p.id ? p : x)) : [...data.persons, p]) : undefined}
        onRemove={knownPerson && mayWrite ? () => save({ ...data, persons: data.persons.filter((x) => x.id !== person.id), holders: data.holders.map((h) => (h.by === person.id ? { ...h, by: '' } : h)) }, close) : undefined}>
        {(p, set) => <>
          <Fields>
            <Text label="Vorname" value={p.first} onChange={(first) => set({ first })} /><Text label="Nachname" value={p.name} onChange={(name) => set({ name })} /><Field label="Geburtsdatum"><DateInput value={p.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field><Text label="Geburtsort" value={p.birthPlace ?? ''} onChange={(birthPlace) => set({ birthPlace })} hint="Pflicht ab 10. Juli 2027, vorher freiwillig" />
            <Text label="Wohnort" value={p.city} onChange={(city) => set({ city })} /><State label="Wohnsitzstaat" value={p.country} onChange={(country) => set({ country })} /><Codes label="Alle Staatsangehörigkeiten" value={p.nationalities} onChange={(nationalities) => set({ nationalities })} />
          </Fields>
          {foundation ? <Choice label="Funktion" value={p.role} onChange={(role) => set({ role })} options={foundationRoles} /> : <>
            <Fields>
              <Num label="Anteil am Kapital in Prozent" digits={2} value={p.capital} onChange={(capital) => set({ capital })} hint="Nur unmittelbar" /><Field label="Stimmrechte in Prozent" hint="Leer lassen, wenn sie dem Kapital entsprechen"><NumberInput digits={2} value={p.votes} onChange={(votes) => set({ votes })} /></Field>
            </Fields>
            <Text label="Kontrolle auf andere Weise" value={p.control} onChange={(control) => set({ control })} hint="Zum Beispiel Stimmbindung, Treuhand oder das Recht, die Geschäftsführung zu bestellen" />
            <Checkbox checked={p.manager} onChange={(manager) => set({ manager })} label="Gesetzlicher Vertreter oder geschäftsführender Gesellschafter" />
          </>}
        </>}
      </Editor>}
      {holder && <Editor start={holder} title={holder.name || 'Gesellschaft'} hint="Ihr Anteil zählt ganz bei dem, der sie beherrscht (§ 3 Abs. 2 Satz 2 GwG)." busy={busy} onClose={close} onSave={mayWrite ? (h) => holders(knownHolder ? data.holders.map((x) => (x.id === h.id ? h : x)) : [...data.holders, h]) : undefined}
        onRemove={knownHolder && mayWrite ? () => holders(data.holders.filter((x) => x.id !== holder.id)) : undefined}>
        {(h, set) => <Fields>
          <Text label="Name" value={h.name} onChange={(name) => set({ name })} /><Num label="Anteil am Kapital in Prozent" digits={2} value={h.capital} onChange={(capital) => set({ capital })} />
          <Field label="Stimmrechte in Prozent" hint="Leer lassen, wenn sie dem Kapital entsprechen"><NumberInput digits={2} value={h.votes} onChange={(votes) => set({ votes })} /></Field>
          <Choice label="Wer beherrscht sie" value={h.by} onChange={(by) => set({ by })} options={{ '': 'Bitte wählen', ...Object.fromEntries(data.persons.map((p) => [p.id, nameOf(p)])), none: 'Niemand allein' }} />
        </Fields>}
      </Editor>}
    </>
  )
}
