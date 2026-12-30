import { useState } from 'react'
import { Baby, House, Landmark, Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type ApiError, type Out } from '../../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Dialog, Facts, Field, Fields, Form, Spinner, TextInput } from '../../../kit/index.ts'
import { SelfPage, useJob } from './frame.tsx'

type Data = Out<'hr', 'myData'>
type Patch = Data['requests'][number]['patch']
type Section = 'person' | 'bank' | 'children'
const titles: Record<Section, string> = { person: 'Name und Anschrift ändern', bank: 'Bankverbindung ändern', children: 'Kinder ändern' }

/** Own master data. Changes go to the employer first. */
export default function MyData() {
  const jobs = useJob()
  const { data: d } = api.hr.myData.use({ job: jobs.job })
  const [edit, setEdit] = useState<Section | null>(null)
  if (!d) return <Spinner />
  const pencil = (section: Section) => <Button look="quiet" size="sm" icon={Pencil} onClick={() => setEdit(section)}>Ändern</Button>
  const hours = d.week.reduce((n, h) => n + h, 0)
  return (
    <SelfPage jobs={jobs} title="Meine Daten" hint={d.employer}>
      {d.requests.filter((r) => r.status === 'open').map((r) => <Callout key={r.id} tone="accent" title={`Geschickt am ${formatDate(r.createdAt.slice(0, 10))}`}>Ihr Arbeitgeber prüft die Änderung ab {formatDate(r.validFrom)}.</Callout>)}
      <Card title={<span className="flex items-center gap-2"><House size={16} className="text-muted" />Name und Anschrift</span>} actions={pencil('person')}><Facts items={[['Name', `${d.firstName} ${d.lastName}`], ['Geboren', d.birthDate && formatDate(d.birthDate)], ['Anschrift', [d.street, [d.zip, d.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Telefon', d.phone], ['E-Mail', d.email]]} /></Card>
      <Card title={<span className="flex items-center gap-2"><Landmark size={16} className="text-muted" />Bankverbindung</span>} actions={pencil('bank')}><Facts items={[['IBAN', d.iban?.replace(/(.{4})/g, '$1 ').trim()], ['BIC', d.bic], ['Kontoinhaber', d.accountHolder]]} /></Card>
      <Card title={<span className="flex items-center gap-2"><Baby size={16} className="text-muted" />Kinder</span>} actions={pencil('children')}>{d.children.length ? <Facts items={d.children.map((c) => [c.name || 'Kind', formatDate(c.birthDate)])} /> : <p className="text-muted">Keine eingetragen. Kinder unter 25 senken den Beitrag zur Pflegeversicherung.</p>}</Card>
      <Card title="Arbeitsvertrag"><Facts items={[['Personalnummer', d.number], ['Tätigkeit', d.jobTitle], ['Abteilung', d.department], ['Beginn', formatDate(d.start)], ['Ende', d.end && formatDate(d.end)], ['Stunden je Woche', hours.toLocaleString('de-DE')], ['Urlaubstage im Jahr', d.vacationDays.toLocaleString('de-DE')]]} /></Card>
      <Card title="Steuer und Versicherung"><Facts items={[['Steuerklasse', d.taxClass], ['Kinderfreibeträge', d.childAllowance ? d.childAllowance.toLocaleString('de-DE') : null], ['Steuer-ID', d.taxIdNumber], ['Rentenversicherungsnummer', d.svNumber], ['Krankenkasse', d.insurer]]} /><p className="text-sm text-muted mt-2">Steuerklasse und Freibeträge meldet das Finanzamt. Ein Wechsel der Krankenkasse läuft über die neue Kasse.</p></Card>
      {edit && <Edit section={edit} data={d} job={jobs.job} onClose={() => setEdit(null)} />}
    </SelfPage>
  )
}

function Edit({ section, data: d, job, onClose }: { section: Section; data: Data; job?: number; onClose: () => void }) {
  const [v, setV] = useState({ lastName: d.lastName, street: d.street ?? '', zip: d.zip ?? '', city: d.city ?? '', phone: d.phone ?? '', email: d.email ?? '', iban: d.iban ?? '', bic: d.bic ?? '', accountHolder: d.accountHolder ?? '' })
  const [children, setChildren] = useState<{ name: string; birthDate: string | null }[]>(d.children)
  const [validFrom, setFrom] = useState<string | null>(today())
  const [error, setError] = useState<ApiError | null>(null)
  const send = api.hr.myChange.useMutation({ success: 'Ihr Arbeitgeber prüft die Änderung', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const input = (key: keyof typeof v, label: string, autoFocus = false) => <Field label={label} error={at(key)}><TextInput autoFocus={autoFocus} value={v[key]} onChange={(x) => set({ [key]: x })} /></Field>
  const submit = () => {
    const { lastName, street, zip, city, phone, email, iban, bic, accountHolder } = v
    const patch: Patch = section === 'person' ? { lastName, street, zip, city, phone, email } : section === 'bank' ? { iban, bic, accountHolder } : { children: children.filter((c) => c.birthDate).map((c) => ({ name: c.name, birthDate: c.birthDate! })) }
    if (validFrom) send.mutate({ job, patch, validFrom })
  }
  return (
    <Dialog open size="sm" title={titles[section]} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="data" busy={send.isPending} disabled={!validFrom}>Abschicken</Button></>}>
      <Form id="data" onSubmit={submit} className="grid grid-cols-1 gap-3.5">
        {section === 'person' && <>{input('street', 'Straße und Hausnummer', true)}<div className="grid grid-cols-[100px_1fr] gap-3">{input('zip', 'PLZ')}{input('city', 'Ort')}</div><Fields>{input('phone', 'Telefon')}{input('email', 'E-Mail')}</Fields>{input('lastName', 'Nachname')}</>}
        {section === 'bank' && <>{input('iban', 'IBAN', true)}{input('bic', 'BIC (nur im Ausland nötig)')}{input('accountHolder', 'Kontoinhaber, wenn nicht Sie selbst')}</>}
        {section === 'children' && (
          <>
            {children.map((c, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label="Vorname" className="flex-1"><TextInput value={c.name} onChange={(name) => setChildren(children.map((x, j) => (j === i ? { ...x, name } : x)))} /></Field><Field label="Geboren am" className="w-32"><DateInput value={c.birthDate} onChange={(birthDate) => setChildren(children.map((x, j) => (j === i ? { ...x, birthDate } : x)))} /></Field>
                <Button look="quiet" icon={Trash2} aria-label="Entfernen" onClick={() => setChildren(children.filter((_, j) => j !== i))} />
              </div>
            ))}
            <div><Button size="sm" icon={Plus} onClick={() => setChildren([...children, { name: '', birthDate: null }])}>Kind</Button></div>
            <p className="text-sm text-muted">Bitte geben Sie eine Kopie der Geburtsurkunde beim Arbeitgeber ab.</p>
          </>
        )}
        <Field label="Gilt ab"><DateInput value={validFrom} onChange={setFrom} /></Field>
        {error && !error.field && <Callout tone="bad">{error.message}</Callout>}
        {section === 'bank' && <Badge tone="plain">Zum Schutz vor Betrug fragt Ihr Arbeitgeber vielleicht nach.</Badge>}
      </Form>
    </Dialog>
  )
}
