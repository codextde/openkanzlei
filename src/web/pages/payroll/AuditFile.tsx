import { useState } from 'react'
import { Download, FileSearch, Pencil } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, Dialog, Empty, Facts, Field, Fields, Form, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { file, nextMonth, plural } from './parts.tsx'

type Audit = Out<'payroll', 'audit'>
type Result = Out<'payroll', 'auditWages'>
const reasons = [{ value: 1 as const, label: 'Betriebsprüfung ist angekündigt' }, { value: 2 as const, label: 'Wechsel des Lohnprogramms' }, { value: 3 as const, label: 'Wechsel des Dienstleisters' }]

/** Files for the electronic audit of the pension insurance (euBP). */
export function AuditFile() {
  const client = useClient()
  const { year } = usePeriod()
  const [mayWrite, mayBooks] = [useCan('lohn:write'), useCan('rewe:read')]
  const { data: a } = api.payroll.audit.use({ clientId: client.id })
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const { from, to } = period ?? { from: a?.first ?? '', to: a?.last ?? '' }
  const ready = Boolean(a?.companyNumber && from && to)
  const wages = api.payroll.auditWages.use(ready ? { clientId: client.id, from, to } : false)
  const books = api.payroll.auditBooks.use(ready && mayBooks ? { clientId: client.id, fiscalYearId: year.id } : false)
  if (!a) return <Spinner />
  if (!a.first || !a.last) return <Card><Empty icon={FileSearch} title="Noch keine festgeschriebene Abrechnung">Die Dateien für die Betriebsprüfung entstehen aus festgeschriebenen Abrechnungen.</Empty></Card>
  if (!a.companyNumber) return <Card><Empty icon={FileSearch} title="Betriebsnummer fehlt" action={<Button href="/lohn-einstellungen">Eintragen</Button>}>Ohne die Betriebsnummer des Mandanten lässt sich keine Datei erstellen.</Empty></Card>
  const months: string[] = []
  for (let m = a.first; m <= a.last; m = nextMonth(m)) months.push(m)
  const options = months.map((m) => ({ value: m, label: formatMonth(m) }))
  const s = a.settings
  return (
    <>
      <Callout tone="warn" title="OpenKanzlei kann diese Dateien nicht senden">
        Die Rentenversicherung nimmt sie nur aus Programmen mit einem Zertifikat der ITSG an (§ 28p Abs. 6a, § 95b SGB IV). Die beiden Felder für die Nummern des Zertifikats bleiben deshalb leer. Rechnet der Mandant nur mit OpenKanzlei ab, beantragt er bei seinem Rentenversicherungsträger die Befreiung von der elektronischen Übermittlung. Mit den Dateien prüfen Sie vorab, ob die Lohndaten vollständig sind.
      </Callout>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
        <div className="flex flex-col gap-4">
          <Card title="Lohn" flush actions={<Button size="sm" look="primary" icon={Download} disabled={!wages.data || Boolean(wages.error)} href={wages.data && !wages.error ? file(client.id, `audit-wages?from=${from}&to=${to}`) : undefined}>Datei Lohn</Button>}>
            <div className="px-4 pb-4 flex flex-col gap-3">
              <Fields>
                <Field label="Von" hint="Januar des Jahres vor dem Prüfzeitraum"><Select value={from} onChange={(v) => setPeriod({ from: v, to: v > to ? v : to })} options={options} /></Field>
                <Field label="Bis" hint="Letzter abgerechneter Monat"><Select value={to} onChange={(v) => setPeriod({ from: v < from ? v : from, to: v })} options={options} /></Field>
              </Fields>
              <Outcome result={wages.data} error={wages.error?.message}>{(r) => `${plural(r.people, 'Person', 'Personen')}, ${plural(r.slips, 'Abrechnung', 'Abrechnungen')} mit Korrekturen, Beitragsnachweise und Stammdaten.`}</Outcome>
            </div>
            {wages.data && <Findings result={wages.data} />}
          </Card>
          {mayBooks && (
            <Card title={`Buchführung ${year.name}`} flush actions={<Button size="sm" icon={Download} disabled={!books.data || Boolean(books.error)} href={books.data && !books.error ? file(client.id, `audit-books?fiscalYear=${year.id}`) : undefined}>Datei Buchführung</Button>}>
              <div className="px-4 pb-4 flex flex-col gap-3"><Outcome result={books.data} error={books.error?.message}>{(r) => `${plural(r.slips, 'Konto', 'Konten')} mit allen Buchungen, ohne die Konten der Kunden. Je Wirtschaftsjahr gibt es eine eigene Datei.`}</Outcome></div>
              {books.data && <Findings result={books.data} />}
            </Card>
          )}
        </div>
        <Card title="Angaben" actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}>
          <Facts items={[
            ['Anlass', reasons.find((r) => r.value === s.reason)?.label], ['Betriebsnummer der Kanzlei', s.sender || 'keine, der Mandant ist Absender'],
            ['Ansprechpartner', [s.contact.name, s.contact.phone, s.contact.email].filter(Boolean).join(', ') || 'fehlt'],
            ['Fragebogen', s.questions ? 'beantwortet' : 'nicht beantwortet'], ['Ergebnis elektronisch', s.resultMail ? `an ${s.resultMail}` : 'nein, per Post'],
          ]} />
          <p className="text-sm text-muted mt-3">{`Aufbau nach Version ${a.version.version} der Rentenversicherung, gültig bis ${formatDate(a.version.until)}. Mit dem kostenlosen euBP-Datentool der Rentenversicherung lesen und prüfen Sie die Dateien am eigenen Rechner.`}</p>
        </Card>
      </div>
      {editing && <SettingsForm audit={a} onClose={() => setEditing(false)} />}
    </>
  )
}

function Outcome({ result, error, children }: { result: Result | undefined; error: string | undefined; children: (r: Result) => string }) {
  if (error) return <p className="text-bad">{error}</p>
  if (!result) return <Spinner />
  return (
    <>
      <p>{children(result)}{result.files.length > 1 && ` ${result.files.length} Dateien, zusammen in einem ZIP.`}</p>
      {result.total === 0 && <Callout tone="good">Alle veröffentlichten Feldprüfungen sind bestanden, bis auf die beiden Nummern des Zertifikats.</Callout>}
      {result.hints.length > 0 && <ul className="text-sm text-muted list-disc pl-5">{result.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
    </>
  )
}

function Findings({ result }: { result: Result }) {
  if (!result.findings.length) return null
  return (
    <Table rows={result.findings} rowKey={(f) => `${f.record}${f.field}${f.line}${f.text}${f.who}`} columns={[
      { key: 'who', label: plural(result.total, 'Fehler', 'Fehler'), sortable: false, render: (f) => <><div>{`${f.label} ${f.text}`}{f.times > 1 && `, ${f.times}-mal`}</div><div className="text-sm text-muted">{[f.who, f.place && `Eintragen: ${f.place}`].filter(Boolean).join(', ')}</div></> },
      { key: 'code', label: 'Fehlernummer', width: 150, wide: true, sortable: false, render: (f) => <span className="text-sm text-muted">{f.code.split(',')[0] || f.record}</span> },
    ]} />
  )
}

function SettingsForm({ audit, onClose }: { audit: Audit; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(audit.settings)
  const contact = (change: Partial<typeof v.contact>) => setV({ ...v, contact: { ...v.contact, ...change } })
  const save = api.payroll.saveAudit.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Angaben zur Betriebsprüfung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="audit-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="audit-settings" onSubmit={() => save.mutate({ clientId: client.id, settings: v })} className="flex flex-col gap-4">
        <Fields>
          <Field label="Anlass"><Select value={v.reason} onChange={(reason) => setV({ ...v, reason })} options={reasons} /></Field>
          <Field label="Betriebsnummer der Kanzlei" hint="Leer: Der Mandant ist selbst Absender."><TextInput value={v.sender} maxLength={8} inputMode="numeric" onChange={(sender) => setV({ ...v, sender: sender.replace(/\s/g, '') })} /></Field>
          <Field label="Ansprechpartner"><TextInput value={v.contact.name} maxLength={30} onChange={(name) => contact({ name })} /></Field>
          <Field label="Anrede"><Select value={v.contact.sex} onChange={(sex) => contact({ sex })} options={{ W: 'Frau', M: 'Herr' }} /></Field>
          <Field label="Telefon"><TextInput value={v.contact.phone} maxLength={20} onChange={(phone) => contact({ phone })} /></Field>
          <Field label="E-Mail"><TextInput value={v.contact.email} type="email" maxLength={70} onChange={(email) => contact({ email })} /></Field>
        </Fields>
        <Field label="E-Mail für das Prüfergebnis" hint="Leer: Das Ergebnis kommt mit der Post."><TextInput value={v.resultMail} type="email" maxLength={70} onChange={(resultMail) => setV({ ...v, resultMail })} /></Field>
        <Checkbox checked={v.questions !== null} onChange={(on) => setV({ ...v, questions: on ? { wageTaxAudit: false, family: false } : null })} label="Fragebogen der Prüfung beantworten" />
        {v.questions && (
          <div className="pl-7 flex flex-col gap-2">
            <Checkbox checked={v.questions.wageTaxAudit} onChange={(wageTaxAudit) => setV({ ...v, questions: { ...v.questions!, wageTaxAudit } })} label="Seit Beginn des Prüfzeitraums lief eine Lohnsteuer-Außenprüfung" />
            <Checkbox checked={v.questions.family} onChange={(family) => setV({ ...v, questions: { ...v.questions!, family } })} label="Ehegatte, Lebenspartner, Kinder oder Enkel arbeiten mit, ohne gemeldet zu sein und ohne Bescheid über ihren Status (nur Einzelunternehmen)" />
          </div>
        )}
      </Form>
    </Dialog>
  )
}
