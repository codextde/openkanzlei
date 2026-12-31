import { useState } from 'react'
import { Copy, ExternalLink, Megaphone, MoreHorizontal, Rss, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { type Employment, employments, salaryText, type SalaryUnit, salaryUnits } from '~/core/hr/openings.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Details, Dialog, Empty, Field, Fields, Form, Menu, MoneyInput, Select, Sheet, Spacer, Switch, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { Risky } from './ApplicantSheet.tsx'
import { copy } from './LinkBox.tsx'

type Opening = Out<'hr', 'openings'>['list'][number]
const states = { draft: ['Entwurf', 'plain'], open: ['ausgeschrieben', 'good'], over: ['abgelaufen', 'warn'], closed: ['beendet', 'plain'] } as const
/** § 11 AGG: the advert has to be open to everybody. */
const oneSex = (title: string) => title.trim().length > 2 && !/[mwdx]\s*[/|]\s*[mwdx]|[:*_/(]-?in|kraft\b|leitung\b|personal\b/i.test(title)

/** Job adverts with their public page, where people apply. */
export function Openings({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.openings.use({ clientId: client.id })
  const [shown, setShown] = useState<number | null>(null)
  const [boards, setBoards] = useState(false)
  const current = data?.list.find((o) => o.id === shown)
  const base = data?.base ?? location.origin
  return (
    <>
      {data?.feed && <Toolbar><Spacer /><Button icon={Rss} onClick={() => setBoards(true)}>Für Stellenbörsen</Button></Toolbar>}
      <Card flush>
        <Table rows={data?.list} rowKey={(o) => o.id} onRow={(o) => setShown(o.id)} current={shown} empty={<Empty icon={Megaphone} title="Noch keine Stelle ausgeschrieben">Sie schreiben den Text, das Programm macht daraus eine öffentliche Seite. Wer sich dort bewirbt, steht sofort unter „Bewerber“.</Empty>} columns={[
          { key: 'title', label: 'Stelle', render: (o) => <>{o.title}<span className="block md:hidden text-sm text-muted">{o.applicants === 1 ? '1 Bewerbung' : `${o.applicants} Bewerbungen`}</span></> },
          { key: 'city', label: 'Ort', wide: true, render: (o) => (o.remote ? 'von zu Hause' : o.city) }, { key: 'employment', label: 'Umfang', wide: true, render: (o) => employments[o.employment] }, { key: 'until', label: 'Bis', type: 'date', wide: true },
          { key: 'applicants', label: 'Bewerbungen', type: 'number', wide: true, render: (o) => o.applicants || '' }, { key: 'state', label: 'Stand', render: (o) => <Badge tone={states[o.state][1]}>{states[o.state][0]}</Badge> },
        ]} />
      </Card>
      {(adding || current) && <OpeningSheet key={current?.id ?? 'new'} opening={current ?? null} base={base} write={write} onClose={() => (onAdded(), setShown(null))} onSaved={(id) => (onAdded(), setShown(id))} />}
      {boards && data?.feed && <Boards base={base} feed={data.feed} known={data.base !== null} onClose={() => setBoards(false)} />}
    </>
  )
}

function OpeningSheet({ opening: o, base, write, onClose, onSaved }: { opening: Opening | null; base: string; write: boolean; onClose: () => void; onSaved: (id: number) => void }) {
  const client = useClient()
  const [v, setV] = useState({
    title: o?.title ?? '', text: o?.text ?? '', employment: o?.employment ?? ('full' as Employment), street: o ? o.street : client.street, zip: o ? o.zip : client.zip, city: o ? o.city : client.city, remote: o?.remote ?? false, salaryFrom: o?.salaryFrom ?? null, salaryTo: o?.salaryTo ?? null,
    salaryUnit: o?.salaryUnit ?? ('month' as SalaryUnit), start: o?.start ?? null, until: o?.until ?? null, contact: o?.contact ?? null, phone: o?.phone ?? null, email: o?.email ?? null, positionId: o?.positionId ?? null,
  })
  const [saved, setSaved] = useState(v)
  const [error, setError] = useState<ApiError | null>(null)
  const positions = api.hr.applicants.use({ clientId: client.id }).data?.positions ?? []
  const set = (patch: Partial<typeof v>) => (setV({ ...v, ...patch }), setError(null))
  const fail = (e: ApiError) => (setError(e), true)
  const publish = api.hr.publishOpening.useMutation({ success: (_, i) => (i.open ? 'Die Stelle ist öffentlich' : 'Die Stelle ist beendet'), onError: fail })
  const save = api.hr.saveOpening.useMutation({ success: 'Gespeichert', onError: fail })
  const remove = api.hr.removeOpening.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const changed = !o || JSON.stringify(v) !== JSON.stringify(saved)
  const store = async (then?: 'publish') => {
    const { id } = await save.mutateAsync({ clientId: client.id, id: o?.id ?? null, ...v })
    setSaved(v)
    if (then) await publish.mutateAsync({ clientId: client.id, id, open: true })
    onSaved(id)
  }
  const link = o?.token ? `${base}/stelle/${o.token}` : null
  const live = o?.state === 'open'
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const close = async () => { if (await confirm({ title: 'Ausschreibung beenden?', text: 'Die Seite nimmt dann keine Bewerbungen mehr an. Die eingegangenen bleiben.', action: 'Beenden' })) publish.mutate({ clientId: client.id, id: o!.id, open: false }) }
  return (
    <Sheet open size="lg" title={o ? o.title : 'Stelle ausschreiben'} hint={o && (o.applicants === 1 ? '1 Bewerbung' : `${o.applicants} Bewerbungen`)} onClose={onClose} footer={write && <>
      {o && <span className="mr-auto"><Menu align="start" trigger={(p) => <Button icon={MoreHorizontal} {...p}>Mehr</Button>} items={[live && { label: 'Ausschreibung beenden', onSelect: close }, !live && { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => { if (await confirm({ title: `„${o.title}“ löschen?`, text: 'Die Bewerbungen bleiben.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: o.id }) } }]} /></span>}
      <Button type="submit" form="opening" look={live ? 'primary' : 'plain'} busy={save.isPending} disabled={!changed || v.title.trim().length < 3}>Speichern</Button>
      {!live && <Button look="primary" busy={publish.isPending} disabled={v.title.trim().length < 3} onClick={() => void store('publish').catch(() => {})}>Veröffentlichen</Button>}
    </>}>
      <Form id="opening" className="grid gap-5" onSubmit={() => void store().catch(() => {})}>
        {live && link && <Callout tone="good" title="Die Seite ist öffentlich" actions={<><Button size="sm" icon={Copy} onClick={() => copy(link)}>Link kopieren</Button><Button size="sm" icon={ExternalLink} href={link}>Ansehen</Button></>}><span className="break-all">{link}</span></Callout>}
        {o?.state === 'over' && <Callout tone="warn" title={`Die Stelle war bis zum ${formatDate(o.until)} ausgeschrieben`}>Tragen Sie einen neuen Tag ein und veröffentlichen Sie sie noch einmal.</Callout>}
        <Fields>
          <Field label="Bezeichnung" error={at('title')} hint={oneSex(v.title) ? 'Ein Zusatz wie (m/w/d) zeigt, dass die Stelle allen offensteht (§ 11 AGG).' : undefined}><TextInput autoFocus={!o} value={v.title} maxLength={120} onChange={(title) => set({ title })} placeholder="Tischler (m/w/d)" /></Field>
          <Field label="Umfang"><Select value={v.employment} options={employments} onChange={(employment) => set({ employment: employment as Employment })} /></Field>
        </Fields>
        <Field label="Text" error={at('text')} hint="Aufgaben, was Sie erwarten und was Sie bieten. Eine leere Zeile trennt Absätze, ein Strich am Anfang der Zeile macht eine Liste."><TextArea rows={12} value={v.text} maxLength={10_000} onChange={(text) => set({ text })} placeholder={'Sie bauen Möbel nach Maß und montieren sie beim Kunden.\n\nDas bringen Sie mit:\n- Gesellenbrief als Tischler\n- Führerschein B'} /></Field>
        <Risky text={`${v.title}\n${v.text}`} />
        <div className="grid gap-3">
          <Switch label="Arbeit nur von zu Hause" checked={v.remote} onChange={(remote) => set({ remote })} />
          {!v.remote && <Fields><Field label="Straße und Hausnummer"><TextInput value={v.street} onChange={(street) => set({ street })} /></Field><Field label="PLZ und Ort" error={at('city')}><div className="grid grid-cols-[90px_1fr] gap-2"><TextInput aria-label="PLZ" value={v.zip} onChange={(zip) => set({ zip })} /><TextInput aria-label="Ort" value={v.city} onChange={(city) => set({ city })} /></div></Field></Fields>}
        </div>
        <Fields>
          <Field label="Gehalt brutto" error={at('salaryTo')} hint="Freiwillig, zum Beispiel 3.200 bis 3.800 € im Monat."><div className="grid grid-cols-[1fr_1fr_110px] gap-2"><MoneyInput aria-label="Gehalt von" value={v.salaryFrom} onChange={(salaryFrom) => set({ salaryFrom: salaryFrom || null })} /><MoneyInput aria-label="Gehalt bis" value={v.salaryTo} onChange={(salaryTo) => set({ salaryTo: salaryTo || null })} /><Select aria-label="Zeitraum" value={v.salaryUnit} options={salaryUnits} onChange={(salaryUnit) => set({ salaryUnit: salaryUnit as SalaryUnit })} /></div></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Beginn" hint="Leer: ab sofort"><DateInput value={v.start} onChange={(start) => set({ start })} /></Field><Field label="Ausgeschrieben bis" error={at('until')} hint="Leer: bis Sie beenden"><DateInput value={v.until} onChange={(until) => set({ until })} /></Field></div>
        </Fields>
        <Details label="Ansprechperson und Stellenplan" open={Boolean(v.contact || v.phone || v.email || v.positionId)}><Fields>
          <Field label="Ansprechperson"><TextInput value={v.contact} onChange={(contact) => set({ contact })} /></Field><Field label="Telefon" hint={client.phone ? `Leer: ${client.phone}` : undefined}><TextInput value={v.phone} onChange={(phone) => set({ phone })} /></Field>
          <Field label="E-Mail" error={at('email')} hint={client.email ? `Leer: ${client.email}` : undefined}><TextInput type="email" value={v.email} onChange={(email) => set({ email })} /></Field>
          {positions.length > 0 && <Field label="Stelle im Stellenplan"><Select value={v.positionId} empty="keine" options={positions.map((p) => ({ value: p.id, label: p.title }))} onChange={(positionId) => set({ positionId: positionId || null })} /></Field>}
        </Fields></Details>
        {error && !['title', 'text', 'city', 'salaryTo', 'until', 'email'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        {!live && salaryText(v) === null && <p className="text-sm text-muted">Die Seite nennt {client.name} als Arbeitgeber und enthält Bewerbungsformular und Datenschutzhinweis.</p>}
      </Form>
    </Sheet>
  )
}

function Boards({ base, feed, known, onClose }: { base: string; feed: string; known: boolean; onClose: () => void }) {
  const link = (kind: 'xml' | 'json') => `${base}/api/hr/stellen/${feed}.${kind}`
  return (
    <Dialog open title="Stellen an Stellenbörsen geben" onClose={onClose} footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      <div className="grid gap-4">
        <p className="text-muted">Unter diesen Adressen stehen immer alle offenen Stellen. Geben Sie eine davon der Stellenbörse oder Ihrer Agentur. Ob und zu welchem Preis eine Börse Listen abholt, entscheidet sie selbst.</p>
        {(['xml', 'json'] as const).map((kind) => <Field key={kind} label={kind === 'xml' ? 'XML, für die meisten Stellenbörsen' : 'JSON nach schema.org, für die eigene Website'}><div className="grid grid-cols-[1fr_auto] gap-2"><input readOnly aria-label={kind} className="control" value={link(kind)} onFocus={(e) => e.target.select()} /><Button icon={Copy} onClick={() => copy(link(kind))}>Kopieren</Button></div></Field>)}
        <p className="text-sm text-muted">Suchmaschinen lesen jede Stelle auch direkt von ihrer Seite.</p>
        {!known && <Callout tone="warn" title="Die Adresse dieser Installation fehlt">Börsen und Bewerber erreichen die Seiten nur, wenn diese Installation im Internet steht. Die Adresse trägt die Kanzlei in der Verwaltung unter „E-Mail“ ein.</Callout>}
      </div>
    </Dialog>
  )
}
