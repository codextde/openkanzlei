import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type FirmReason, firmReasons, ownReasons, withData } from '~/core/payroll/firmReasons.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Combobox, DateInput, Dialog, Facts, Field, Fields, Form, Select, TextInput } from '../../kit/index.ts'
import { InsurerInput } from './parts.tsx'
import { countries } from './recordFields.tsx'

type Data = Out<'payroll', 'svFiles'>
type Settings = Data['settings']
type Mandate = Omit<Settings['mandates'][number], 'insurer'> & { insurer: string | null }

const placeOf = (p: NonNullable<Settings['post']>) => [p.name, p.box ? `Postfach ${p.box}` : p.street, `${p.zip} ${p.city}`].filter(Boolean).join(', ')

/** Data of the firm for the Bundesagentur (DXBD) and the employer's accounts with the insurers (DSAK). */
export function FirmData({ data }: { data: Data }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const [editing, setEditing] = useState(false)
  const known = api.payroll.firmKnown.useMutation({ success: 'Vermerkt' })
  const { settings: s, firmLast: last } = data
  return (
    <Card title="Betriebsdaten" actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}>
      <Facts items={[
        ['Rechtsform', data.forms.find((f) => f.value === s.form)?.label ?? 'fehlt'],
        ['Wirtschaftsunterklasse', s.branch || 'nicht angegeben'],
        ['Postanschrift', s.post ? placeOf(s.post) : 'wie in den Stammdaten'],
        ['Lastschrift', s.mandates.length ? (s.mandates.length === 1 ? 'ein Mandat' : `${s.mandates.length} Mandate`) : 'keine'],
        ['Bundesagentur', s.firm ? `${firmReasons[s.firm.reason]}${s.firm.date ? ` am ${formatDate(s.firm.date)}` : ''}` : !last ? 'noch nichts gemeldet' : last.reason === 'A03' ? `Ende gemeldet zum ${formatDate(last.date)}` : last.date ? `zuletzt gemeldet, Stand ${formatDate(last.date)}` : 'an anderer Stelle gemeldet'],
      ]} />
      <div className="mt-3 empty:hidden">{data.firmDue && !last && !s.firm && mayWrite && (
        <Callout tone="accent" title="Einmal melden" actions={<Button size="sm" busy={known.isPending} onClick={() => known.mutate({ clientId: client.id })}>Schon gemeldet</Button>}>
          Die Bundesagentur bekommt die Betriebsdaten aus dem Lohnprogramm, sobald sie zum ersten Mal erfasst sind. Sind sie dort schon richtig, wird ab jetzt nur noch gemeldet, was sich ändert.
        </Callout>
      )}</div>
      {editing && <Edit data={data} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function Edit({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const s = data.settings
  const [form, setForm] = useState(s.form)
  const [branch, setBranch] = useState(s.branch)
  const [since, setSince] = useState(s.payerChange)
  const [post, setPost] = useState(s.post)
  const [mandates, setMandates] = useState<Mandate[]>(s.mandates)
  const [reason, setReason] = useState<FirmReason | ''>(s.firm?.reason ?? '')
  const [date, setDate] = useState(s.firm?.date ?? null)
  const save = api.payroll.saveFirmData.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const reasons = (Object.keys(firmReasons) as FirmReason[]).filter((r) => (ownReasons as readonly string[]).includes(r) || r === s.firm?.reason)
  const at = (change: Partial<NonNullable<typeof post>>) => setPost((p) => p && { ...p, ...change })
  const mandate = (n: number, change: Partial<Mandate>) => setMandates(mandates.map((m, i) => (i === n ? { ...m, ...change } : m)))
  return (
    <Dialog open size="lg" onClose={onClose} title="Betriebsdaten" hint="Name und Anschrift kommen aus den Stammdaten des Mandanten, Ansprechpartner und Unternehmensnummer aus den Angaben für die Dateien." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="firm-data" busy={save.isPending}>Speichern</Button></>}>
      <Form id="firm-data" className="flex flex-col gap-5" onSubmit={() => save.mutate({ clientId: client.id, form, branch, payerChange: since, post, notice: reason ? { reason, date: withData(reason) ? date : null } : null, mandates: mandates.map((m) => ({ ...m, insurer: m.insurer ?? '' })) })}>
        <Fields>
          <Field label="Rechtsform"><Combobox value={form} onChange={setForm} options={data.forms} placeholder="Rechtsform wählen" /></Field>
          <Field label="Wirtschaftsunterklasse" hint="Fünf Ziffern der Klassifikation der Wirtschaftszweige. Die Bundesagentur nennt sie in ihrer Rückmeldung."><TextInput value={branch} onChange={setBranch} maxLength={5} /></Field>
          <Field label="Neue Angaben gelten ab" hint="Tag, seit dem Name, Anschrift, Ansprechpartner oder Rechtsform neu sind. Steht in jeder Änderungsmeldung."><DateInput value={since} onChange={setSince} /></Field>
        </Fields>
        <Fields>
          <Field label="Postanschrift"><Select value={post ? 'other' : ''} onChange={(v) => setPost(v ? { name: client.name, street: '', box: '', zip: '', city: '', country: '' } : null)} options={{ '': 'Wie in den Stammdaten', other: 'Andere Anschrift für Briefe' }} /></Field>
          {post && <>
            <Field label="Name"><TextInput value={post.name} onChange={(name) => at({ name })} maxLength={90} /></Field>
            <Field label="Straße und Hausnummer"><TextInput value={post.street} onChange={(street) => at({ street, box: '' })} maxLength={42} /></Field>
            <Field label="Oder Postfach"><TextInput value={post.box} onChange={(box) => at({ box, street: '' })} maxLength={10} /></Field>
            <Field label="Postleitzahl"><TextInput value={post.zip} onChange={(zip) => at({ zip })} maxLength={10} /></Field>
            <Field label="Ort"><TextInput value={post.city} onChange={(city) => at({ city })} maxLength={34} /></Field>
            <Field label="Land"><Select value={post.country || 'DE'} onChange={(country) => at({ country: country === 'DE' ? '' : country })} options={countries} /></Field>
          </>}
        </Fields>
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3"><h3 className="font-medium">Lastschrift für die Beiträge</h3><Button size="sm" icon={Plus} onClick={() => setMandates([...mandates, { insurer: null, creditor: '', iban: '', from: today(), ...(data.companyNumber ? {} : { payer: true }) }])}>Mandat</Button></div>
          {mandates.map((m, n) => (
            <Fields key={n}>
              <Field label="Krankenkasse"><InsurerInput value={m.insurer} onChange={(insurer) => mandate(n, { insurer })} /></Field>
              {data.payer && data.companyNumber && <Field label="Beiträge aus"><Select value={m.payer ? 'pension' : 'wages'} onChange={(v) => mandate(n, { payer: v === 'pension' })} options={{ wages: 'Lohn', pension: 'Betriebsrenten' }} /></Field>}
              <Field label="Gläubiger-ID der Kasse"><TextInput value={m.creditor} onChange={(creditor) => mandate(n, { creditor })} maxLength={35} /></Field>
              <Field label="IBAN des Mandanten"><TextInput value={m.iban} onChange={(iban) => mandate(n, { iban })} maxLength={42} /></Field>
              <Field label="Gilt ab"><div className="flex gap-2"><DateInput value={m.from} onChange={(from) => mandate(n, { from: from ?? today() })} /><Button size="sm" look="quiet" icon={Trash2} aria-label="Mandat widerrufen" onClick={() => setMandates(mandates.filter((_, i) => i !== n))} /></div></Field>
            </Fields>
          ))}
          <p className="text-sm text-muted">{mandates.length ? 'Das Mandat gilt für alle fälligen Beiträge, auch für Mahngebühren und Säumniszuschläge. Es geht mit der nächsten Datei an die Kasse, ein Widerruf ebenso.' : 'Ohne Mandat werden die Beiträge überwiesen.'}</p>
        </section>
        <Fields>
          <Field label="Von Hand an die Bundesagentur melden" hint="Neue und geänderte Daten meldet das Programm ab 2027 von selbst. Von Hand geht es für das Ende des Betriebs und für eine Abfrage."><Select value={reason} onChange={(r) => setReason(r as FirmReason | '')} options={[{ value: '', label: 'Nichts' }, ...reasons.map((value) => ({ value, label: firmReasons[value] }))]} /></Field>
          {reason && withData(reason) && <Field label={reason === 'A03' ? 'Letzter Tag des Betriebs' : 'Seit wann'}><DateInput value={date} onChange={setDate} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}
