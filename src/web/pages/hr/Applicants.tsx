import { useState } from 'react'
import { Settings2, UserSearch } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Segmented, Select, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { ApplicantSheet } from './ApplicantSheet.tsx'
import { Invite, LinkDialog } from './Joiners.tsx'

export type Applicant = Out<'hr', 'applicants'>['list'][number]
export const stageText = { new: 'eingegangen', review: 'in Prüfung', interview: 'Gespräch', offer: 'Angebot', hired: 'eingestellt', rejected: 'abgesagt', withdrawn: 'zurückgezogen' } as const
export const stageTone = { new: 'accent', review: 'plain', interview: 'warn', offer: 'good', hired: 'good', rejected: 'plain', withdrawn: 'plain' } as const

/** Everybody who applied, by stage; what is decided goes by itself after the period. */
export function Applicants({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.applicants.use({ clientId: client.id })
  const [view, setView] = useState<'open' | 'done'>('open')
  const [shown, setShown] = useState<number | null>(null)
  const [form, setForm] = useState<Applicant | null>(null)
  const [hiring, setHiring] = useState<Applicant | null>(null)
  const [link, setLink] = useState<{ id: number; token: string; email: string | null } | null>(null)
  const [settings, setSettings] = useState(false)
  const rows = data?.list.filter((a) => (a.decided !== null) === (view === 'done'))
  const current = data?.list.find((a) => a.id === shown)
  return (
    <>
      <Toolbar>
        <Segmented value={view} onChange={setView} label="Ansicht" items={[{ value: 'open', label: 'Offen' }, { value: 'done', label: 'Entschieden' }]} />
        <Spacer />
        {write && data && <Button icon={Settings2} onClick={() => setSettings(true)}>Löschen nach {data.months} Monaten</Button>}
      </Toolbar>
      {data?.hold && <Callout tone="warn" title="Für diesen Mandanten gilt eine Löschsperre">{data.hold}. Solange sie gilt, bleiben auch entschiedene Bewerbungen.</Callout>}
      <Card flush>
        <Table<Applicant> rows={rows} rowKey={(a) => a.id} onRow={(a) => setShown(a.id)} current={shown}
          empty={view === 'open' ? <Empty icon={UserSearch} title="Keine offenen Bewerbungen">Erfassen Sie eine Bewerbung mit ihren Unterlagen. Absagen schreiben Sie aus der Vorlage, gelöscht wird nach der Frist von selbst.</Empty> : <Empty title="Noch keine Entscheidungen" />}
          columns={[
            { key: 'name', label: 'Name' }, { key: 'job', label: 'Stelle' }, { key: 'received', label: 'Eingang', type: 'date', wide: true }, { key: 'source', label: 'Quelle', wide: true }, { key: 'files', label: 'Unterlagen', type: 'number', wide: true, render: (a) => a.files || '' },
            ...(view === 'done' ? [{ key: 'until', label: 'Wird gelöscht', render: (a: Applicant) => formatDate(a.until) }] : []), { key: 'stage', label: 'Stand', render: (a) => <Badge tone={stageTone[a.stage]}>{stageText[a.stage]}</Badge> },
          ]} />
      </Card>
      {(adding || form) && <ApplicantForm applicant={form} positions={data?.positions ?? []} onClose={() => (onAdded(), setForm(null))} onSaved={(id) => (onAdded(), setForm(null), setShown(id))} />}
      {current && !form && !hiring && <ApplicantSheet id={current.id} mail={data!.mail} write={write} onClose={() => setShown(null)} onEdit={() => setForm(current)} onHire={() => setHiring(current)} />}
      {hiring && <Invite applicant={hiring} onClose={() => setHiring(null)} onDone={(l) => (setLink({ ...l, email: hiring.email }), setHiring(null), setShown(null))} />}
      {link && <LinkDialog id={link.id} token={link.token} joiner={link} mail={data?.mail ?? false} onClose={() => setLink(null)} />}
      {settings && data && <Period months={data.months} onClose={() => setSettings(false)} />}
    </>
  )
}

function ApplicantForm({ applicant: a, positions, onClose, onSaved }: { applicant: Applicant | null; positions: { id: number; title: string }[]; onClose: () => void; onSaved: (id: number) => void }) {
  const client = useClient()
  const [v, setV] = useState({ name: a?.name ?? '', job: a?.job ?? '', email: a?.email ?? '', phone: a?.phone ?? '', street: a?.street ?? '', zip: a?.zip ?? '', city: a?.city ?? '', source: a?.source ?? '' })
  const [positionId, setPosition] = useState<number | null>(a?.positionId ?? null)
  const [received, setReceived] = useState<string | null>(a?.received ?? today())
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.saveApplicant.useMutation({ success: 'Gespeichert', onSuccess: (r) => onSaved(r.id), onError: (e) => (setError(e), true) })
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const ready = v.name.trim().length > 1 && v.job.trim().length > 1 && received !== null
  const pick = (id: number | null) => {
    setPosition(id)
    const title = positions.find((p) => p.id === id)?.title
    if (title) set({ job: title })
  }
  return (
    <Dialog open title={a ? 'Angaben ändern' : 'Bewerbung erfassen'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="applicant" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="applicant" className="grid grid-cols-1 gap-3.5" onSubmit={() => ready && save.mutate({ clientId: client.id, id: a?.id ?? null, positionId: positionId || null, received, ...v, email: v.email || null })}>
        <Fields>
          <Field label="Name"><TextInput autoFocus value={v.name} onChange={(name) => set({ name })} /></Field><Field label="Eingang"><DateInput value={received} onChange={setReceived} /></Field>
          {positions.length > 0 && <Field label="Stelle im Stellenplan"><Select value={positionId} onChange={pick} empty="keine" options={positions.map((p) => ({ value: p.id, label: p.title }))} /></Field>}<Field label="Beworben als"><TextInput value={v.job} onChange={(job) => set({ job })} placeholder="Tischler (m/w/d)" /></Field>
          <Field label="E-Mail" error={error?.field === 'email' ? error.message : undefined}><TextInput type="email" value={v.email} onChange={(email) => set({ email })} /></Field><Field label="Telefon"><TextInput value={v.phone} onChange={(phone) => set({ phone })} /></Field>
          <Field label="Straße und Hausnummer" hint="Nur für Briefe nötig."><TextInput value={v.street} onChange={(street) => set({ street })} /></Field><Field label="PLZ und Ort"><div className="grid grid-cols-[90px_1fr] gap-2"><TextInput aria-label="PLZ" value={v.zip} onChange={(zip) => set({ zip })} /><TextInput aria-label="Ort" value={v.city} onChange={(city) => set({ city })} /></div></Field>
          <Field label="Quelle"><TextInput value={v.source} onChange={(source) => set({ source })} placeholder="Stellenbörse, Empfehlung" /></Field>
        </Fields>
        {error && error.field !== 'email' && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}

function Period({ months: initial, onClose }: { months: number; onClose: () => void }) {
  const client = useClient()
  const [months, setMonths] = useState<number | null>(initial)
  const [error, setError] = useState<string>()
  const save = api.hr.saveApplicantSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" title="Wann Bewerbungen gelöscht werden" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="period" busy={save.isPending} disabled={!months}>Speichern</Button></>}>
      <Form id="period" className="grid grid-cols-1 gap-3.5" onSubmit={() => months && save.mutate({ clientId: client.id, months })}>
        <Field label="Monate nach der Entscheidung" error={error}><NumberInput autoFocus digits={0} value={months} onChange={setMonths} /></Field>
        <p className="text-sm text-muted">Nach einer Absage hat die Person zwei Monate Zeit für eine Forderung (§ 15 Abs. 4 AGG) und danach drei Monate für eine Klage (§ 61b ArbGG). Sechs Monate decken das ab. Danach gibt es keinen Grund mehr, die Daten zu behalten.</p>
      </Form>
    </Dialog>
  )
}
