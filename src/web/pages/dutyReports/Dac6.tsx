import { useState } from 'react'
import { ChevronLeft, FileText, PenLine, Plus, Trash2 } from 'lucide-react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { euCountries } from '~/core/einvoice/ids.ts'
import { type Dac6, type Dac6Party, dac6Problems, dutyRoles, emptyDac6, emptyParty, type Hallmark, hallmarks, reasons, userGrounds } from '~/core/tax/reliefs/dac6.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, DateInput, Empty, Facts, Field, Fields, MoneyInput, Spinner, Table, TextArea } from '../../kit/index.ts'
import { whole } from '../advisory/shared.tsx'
import { useParam } from '../taxes/shared.tsx'
import { Choice, Editor, Files, Group, Line, Missing, newId, State, stateName, Text, useReport, type View } from './shared.tsx'

export default function Dac6Page(props: View) {
  const client = useClient()
  const [id, setId] = useParam<string>('nr', '')
  const { data: rows } = api.reliefs.arrangements.use({ clientId: client.id })
  if (id) return <Arrangement {...props} id={Number(id) || null} onBack={() => setId('')} onSaved={(n) => setId(String(n))} />
  if (!rows) return <Spinner />
  const add = props.mayWrite && <Button icon={Plus} look="primary" onClick={() => setId('neu')}>Gestaltung</Button>
  return (
    <Card flush title="Gestaltungen" actions={rows.length > 0 && add}>
      {rows.length === 0 ? <Empty title="Keine Gestaltung erfasst" action={add}>Zu melden ist innerhalb von 30 Tagen, wer eine grenzüberschreitende Gestaltung mit einem Kennzeichen nach § 138e AO konzipiert, bereitstellt oder nutzt.</Empty> : (
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => setId(String(r.id))} columns={[
          { key: 'name', label: 'Bezeichnung', render: (r) => r.name || 'Ohne Bezeichnung' }, { key: 'implementedOn', label: 'Umsetzung', type: 'date' },
          { key: 'files', label: 'Stand', render: (r) => (r.files ? <Badge tone="good">Datei erstellt</Badge> : <Badge tone="warn">In Arbeit</Badge>) },
        ]} />
      )}
    </Card>
  )
}

function Arrangement({ mayWrite, id, onBack, onSaved }: View & { id: number | null; onBack: () => void; onSaved: (id: number) => void }) {
  const client = useClient()
  const { report, data, error, save, busy } = useReport('dac6', yearOf(today()), id)
  const [edit, setEdit] = useState<'main' | 'discloser' | { list: 'users' | 'helpers'; index: number } | null>(null)
  const remove = api.reliefs.removeDutyReport.useMutation({ success: 'Gelöscht', onSuccess: onBack })
  if (error) return <Empty title={error.message} action={<Button onClick={onBack}>Zur Liste</Button>} />
  if (!report || !data) return <Spinner />
  const keep = (d: Dac6) => save(d, (n) => { setEdit(null); if (n !== id) onSaved(n) })
  const problems = dac6Problems(data)
  const drop = () => void confirm({ title: 'Gestaltung löschen?', action: 'Löschen', danger: true }).then((yes) => yes && remove.mutate({ clientId: client.id, id: id! }))
  const change = mayWrite && ((what: 'main' | 'discloser') => <Button size="sm" icon={PenLine} onClick={() => setEdit(what)}>Ändern</Button>)
  const parties = (list: 'users' | 'helpers') => (list === 'users' ? data.users.map((u) => u.party) : data.helpers)
  const partyName = (p: Dac6Party) => [p.first, p.name].filter(Boolean).join(' ') || 'Ohne Namen'
  const shown = edit && typeof edit === 'object' ? { party: parties(edit.list)[edit.index] ?? emptyParty(newId()), date: edit.list === 'users' ? (data.users[edit.index]?.implementedOn ?? null) : null, isNew: edit.index >= parties(edit.list).length } : null
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" look="quiet" icon={ChevronLeft} onClick={onBack}>Alle Gestaltungen</Button><span className="flex-1" />
        {mayWrite && id && report.files.length === 0 && <Button size="sm" look="quiet" icon={Trash2} onClick={drop}>Löschen</Button>}
        {id && <Button size="sm" icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/dac6/${report.year}/sheet.pdf?id=${id}`)}>PDF</Button>}
      </div>
      <Missing items={id ? problems : []} />
      <Card title="Gestaltung" actions={change && change('main')}>
        {id ? <Facts columns={2} items={[['Bezeichnung', data.name], ['Umsetzung', formatDate(data.implementedOn) || 'offen'], ['Rolle', dutyRoles[data.role]], ['Wert', data.amount === null ? 'unbekannt' : whole(data.amount)], ['Staaten', data.states.map(stateName).join(', ')], ['Frist', '30 Tage nach dem Auslöser'], ['Kennzeichen', data.hallmarks.map((h) => hallmarks[h].split(' ')[0]).join(', ')], ['Arrangement-ID', data.arrangementId || 'vergibt das BZSt']]} />
          : <Empty title="Neue Gestaltung" action={mayWrite && <Button look="primary" onClick={() => setEdit('main')}>Angaben eintragen</Button>} />}
      </Card>
      {id && <>
        <Card title="Meldende Stelle" actions={change && change('discloser')}><Facts columns={2} items={[['Name', data.discloser.name], ['Nummer', data.discloser.tin], ['Ort', data.discloser.city], ['BZSt-Nummer oder Konto', data.account]]} /></Card>
        {([['users', data.role === 'user' ? 'Weitere Nutzer' : 'Nutzer'], ['helpers', 'Weitere Intermediäre']] as const).map(([list, title]) => (
          <Card key={list} flush title={title} actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit({ list, index: parties(list).length })}>{list === 'users' ? 'Nutzer' : 'Intermediär'}</Button>}>
            {parties(list).length === 0 ? <p className="px-4 py-3 text-muted">Niemand eingetragen.</p> : <ul>{parties(list).map((p, index) => <Line key={p.id} title={partyName(p)} sub={[p.city, stateName(p.country)].filter(Boolean).join(', ')} onClick={() => setEdit({ list, index })} />)}</ul>}
          </Card>
        ))}
        <Files report={report} kind="dac6" ready={problems.length === 0} mayWrite={mayWrite}>XML nach dem Schema DAC6DE 1.07 für „Massendaten hochladen“ im BZSt online.portal. Danach nennt das BZSt die Arrangement-ID und die Disclosure-ID. Beide geben Sie dem Nutzer für seine Steuererklärung.</Files>
      </>}
      {edit === 'main' && <MainEditor data={id ? data : { ...emptyDac6(), discloser: data.discloser }} busy={busy} onSave={keep} onClose={() => setEdit(null)} />}
      {edit === 'discloser' && <PartyEditor title="Meldende Stelle" party={data.discloser} account={data.account} busy={busy} onClose={() => setEdit(null)} onSave={(party, x) => keep({ ...data, discloser: party, account: x.account ?? '' })} />}
      {shown && typeof edit === 'object' && edit && <PartyEditor title={edit.list === 'users' ? 'Nutzer' : 'Intermediär'} party={shown.party} date={edit.list === 'users' ? shown.date : undefined} busy={busy} onClose={() => setEdit(null)}
        onRemove={shown.isNew ? undefined : () => keep({ ...data, [edit.list]: data[edit.list].filter((_, n) => n !== edit.index) })}
        onSave={mayWrite ? (party, x) => keep(edit.list === 'users' ? { ...data, users: replace(data.users, edit.index, { party, implementedOn: x.date ?? null }) } : { ...data, helpers: replace(data.helpers, edit.index, party) }) : undefined} />}
    </>
  )
}
const replace = <T,>(list: T[], index: number, item: T): T[] => (index < list.length ? list.map((x, n) => (n === index ? item : x)) : [...list, item])

const MainEditor = ({ data, busy, onSave, onClose }: { data: Dac6; busy: boolean; onSave: (d: Dac6) => void; onClose: () => void }) => (
  <Editor start={data} title="Gestaltung" busy={busy} onSave={onSave} onClose={onClose}>
    {(d, set) => <>
      <Text label="Bezeichnung" value={d.name} onChange={(name) => set({ name })} />
      <Field label="Zusammenfassung" hint="Inhalt der Gestaltung in sachlichen Worten, ohne Geschäftsgeheimnisse"><TextArea rows={4} value={d.summary} onChange={(summary) => set({ summary })} /></Field>
      <Field label="Einschlägige Vorschriften" hint="Aller betroffenen Staaten"><TextArea rows={2} value={d.provisions} onChange={(provisions) => set({ provisions })} /></Field>
      <Fields>
        <Choice label="Wer meldet" value={d.role} onChange={(role) => set({ role })} options={dutyRoles} />
        {d.role === 'user' && <Choice label="Warum der Nutzer meldet" value={d.ground} onChange={(ground) => set({ ground })} options={userGrounds} />}
        <Choice label="Auslöser der Pflicht" value={d.reason} onChange={(reason) => set({ reason })} options={reasons} />
        <Field label="Erster Schritt der Umsetzung"><DateInput value={d.implementedOn} onChange={(implementedOn) => set({ implementedOn })} /></Field>
        <Field label="Wert der Gestaltung" hint="Leer lassen, wenn unbekannt"><MoneyInput value={d.amount} onChange={(amount) => set({ amount })} /></Field>
        <Text label="Arrangement-ID" value={d.arrangementId} onChange={(arrangementId) => set({ arrangementId })} hint="Nur wenn schon jemand gemeldet hat" />
      </Fields>
      <Group title="Betroffene EU-Staaten"><div className="grid gap-2 grid-cols-2 sm:grid-cols-3">{euCountries.map((s) => <Checkbox key={s} checked={d.states.includes(s)} onChange={(on) => set({ states: on ? [...d.states, s] : d.states.filter((x) => x !== s) })} label={stateName(s)} />)}</div></Group>
      <Group title="Kennzeichen nach § 138e AO">
        <div className="grid gap-2">{(Object.keys(hallmarks) as Hallmark[]).map((h) => <Checkbox key={h} checked={d.hallmarks.includes(h)} onChange={(on) => set({ hallmarks: on ? [...d.hallmarks, h] : d.hallmarks.filter((x) => x !== h) })} label={hallmarks[h]} />)}</div>
        {d.hallmarks.includes('DAC6D1Other') && <Text label="Erläuterung zu D1" value={d.otherText} onChange={(otherText) => set({ otherText })} />}
      </Group>
      <div className="grid gap-2">
        <Checkbox checked={d.mainBenefit} onChange={(mainBenefit) => set({ mainBenefit })} label="Ein steuerlicher Vorteil ist der Hauptvorteil oder einer der Hauptvorteile" />
        <Checkbox checked={d.marketable} onChange={(marketable) => set({ marketable })} label="Marktfähig: ohne wesentliche Anpassung für mehrere Nutzer geeignet" />
      </div>
    </>}
  </Editor>
)

const PartyEditor = ({ title, party, date, account, busy, onSave, onRemove, onClose }: { title: string; party: Dac6Party; date?: string | null; account?: string; busy: boolean; onSave?: (p: Dac6Party, x: { date?: string | null; account?: string }) => void; onRemove?: () => void; onClose: () => void }) => (
  <Editor start={{ ...party, date, account }} title={title} busy={busy} onClose={onClose} onRemove={onRemove} onSave={onSave && (({ date: d, account: a, ...p }) => onSave(p, { date: d, account: a }))}>
    {(p, set) => (
      <Fields>
        <Choice label="Art" value={p.kind} onChange={(kind) => set({ kind })} options={{ organisation: 'Gesellschaft', person: 'Person' }} />
        <Text label="Steuernummer, Steuer-ID oder ausländische Nummer" value={p.tin} onChange={(tin) => set({ tin })} />
        {p.kind === 'person' && <Text label="Vorname" value={p.first} onChange={(first) => set({ first })} />}
        <Text label="Name" value={p.name} onChange={(name) => set({ name })} />
        {p.kind === 'person' && <><Field label="Geboren am"><DateInput value={p.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field><Text label="Geburtsort" value={p.birthPlace} onChange={(birthPlace) => set({ birthPlace })} /></>}
        <Text label="Straße" value={p.street} onChange={(street) => set({ street })} /><Text label="PLZ" value={p.zip} onChange={(zip) => set({ zip })} /><Text label="Ort" value={p.city} onChange={(city) => set({ city })} />
        <State label="Ansässig in" value={p.country} onChange={(country) => set({ country })} />
        {account !== undefined && <Text label="BZSt-Nummer oder Benutzerkonto" value={p.account ?? ''} onChange={(a) => set({ account: a.toUpperCase().replace(/\s/g, '') })} hint="Teil der Nummer der Meldung" />}
        {date !== undefined && <Field label="Umgesetzt am"><DateInput value={p.date} onChange={(d) => set({ date: d })} /></Field>}
      </Fields>
    )}
  </Editor>
)
