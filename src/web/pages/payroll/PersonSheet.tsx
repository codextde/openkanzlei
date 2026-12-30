import { useState } from 'react'
import { FileText, Trash2 } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { employmentKinds, endReasons, exitFields, netPays } from '~/core/payroll/kinds.ts'
import type { EmployeeRecord } from '~/core/payroll/record.ts'
import { type Place, stepName } from '~/core/payroll/tariff.ts'
import { api, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, DropZone, Empty, Field, Menu, Money, Select, Sheet, Spinner, Table, Tabs, TextInput, toast } from '../../kit/index.ts'
import { CarryDialog } from './CarryDialog.tsx'
import { file, type Person, plural } from './parts.tsx'
import { PayItems } from './PayItems.tsx'
import { ContractFields, type FormProps, PersonFields, SocialFields, TaxFields } from './recordFields.tsx'
import { SocialCertificates } from './SocialCertificates.tsx'

type Tab = 'person' | 'contract' | 'tax' | 'social' | 'pay' | 'slips' | 'files' | 'history'
/** Which tab a finding belongs to. */
const tabOf = (field: string): Tab => (/^(tax|factor|child|church|spouse|allow|addition|mainJob|elstam|activePension|car|bike|abroad|commuter|inbound)/.test(field) && !/^child(ren|Count)$/.test(field) ? 'tax' : /^(sv|insurer|personGroup|contribution|activity|hazard|parent|child|private|pensionFund|otherJobs|jobs|disability)/.test(field) ? 'social' : /^(kind|start|end|limited|salary|netPay|tariff|official|week|vacation|costs|job|construction|minWage|pension|partialRetirement|timeCredit|sea$)/.test(field) ? 'contract' : 'person')

export function PersonSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const { data, error } = api.payroll.person.use({ clientId: client.id, id }, { keepPrevious: false })
  if (error) return <Sheet open onClose={onClose} title="Mitarbeiter"><Callout tone="bad">{error.message}</Callout></Sheet>
  if (!data) return <Sheet open size="xl" onClose={onClose} title="Mitarbeiter"><Spinner /></Sheet>
  return <Loaded key={id} person={data} onClose={onClose} />
}

function Loaded({ person: p, onClose }: { person: Person; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const mayRemove = useCan('lohn:commit')
  const [tab, setTab] = useState<Tab>('person')
  const [patch, setPatch] = useState<Partial<EmployeeRecord>>({})
  const [from, setFrom] = useState<string | null>(p.from)
  const [note, setNote] = useState('')
  const [carry, setCarry] = useState(false)
  const save = api.payroll.changePerson.useMutation({ success: 'Gespeichert', onSuccess: () => (setPatch({}), setNote('')) })
  const remove = api.payroll.removePerson.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const r = { ...p.record, ...patch }
  const dirty = Object.entries(patch).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(p.record[k as keyof EmployeeRecord]))
  const form: FormProps = { r, set: (change) => setPatch({ ...patch, ...change }), disabled: !mayWrite, from, away: p.away }
  // An exit holds from the last day of the job, also when it is entered later.
  const isExit = (k: string) => (exitFields as readonly string[]).includes(k)
  const exit = Object.keys(patch).some(isExit) ? ([patch.end, p.record.end].filter((d) => d && from && d < from).sort()[0] ?? null) : null
  const onlyExit = exit !== null && Object.keys(patch).every(isExit)
  const first = exit ?? from
  const paid = first && p.lastLocked && first.slice(0, 7) <= p.lastLocked
  const close = async () => {
    if (!dirty || (await confirm({ title: 'Änderungen verwerfen', text: 'Die Eingaben sind noch nicht gespeichert.', action: 'Verwerfen', danger: true }))) onClose()
  }
  const stops = p.findings.filter((f) => f.level === 'stop')
  return (
    <Sheet
      open size="xl" onClose={() => void close()} title={p.name} hint={[`Personalnummer ${p.number}`, r.jobTitle, r.end ? `${r.end < today() ? 'ausgetreten' : 'Austritt'} ${formatDate(r.end)}` : `seit ${formatDate(r.start)}`].filter(Boolean).join(', ')}
      footer={dirty ? (
        <div className="flex flex-wrap items-end justify-end gap-2 w-full">
          {paid && <p className="text-sm text-warn flex-1 min-w-52">{exit && !onlyExit && `Der Austritt gilt ab ${formatDate(exit)}. `}{formatMonth(first)} ist schon abgerechnet. Den Unterschied rechnet die nächste Abrechnung nach.</p>}
          <Field label="Gilt ab" className="w-32"><DateInput value={onlyExit ? exit : from} onChange={setFrom} disabled={onlyExit} /></Field>
          <Field label="Grund" className="w-56"><TextInput value={note} onChange={setNote} placeholder="z. B. Gehaltserhöhung" /></Field>
          <Button onClick={() => setPatch({})}>Verwerfen</Button>
          <Button look="primary" busy={save.isPending} disabled={!from} onClick={() => from && save.mutate({ clientId: client.id, id: p.id, validFrom: from, note: note.trim() || null, patch })}>Speichern</Button>
        </div>
      ) : (
        <Menu trigger={(t) => <Button {...t}>Mehr</Button>} items={[
          p.slips.length > 0 && { label: 'Verdienstbescheinigung', icon: FileText, href: file(client.id, `income/${p.id}`) },
          p.record.partialRetirement?.model === 'block' && p.lastLocked !== null && { label: 'Wertguthaben Altersteilzeit', icon: FileText, href: file(client.id, `retirement/${p.id}?month=${p.lastLocked}`) },
          p.record.timeCredit && p.lastLocked !== null && { label: 'Wertguthaben', icon: FileText, href: file(client.id, `time-credit/${p.id}?month=${p.lastLocked}`) },
          p.slips.length > 0 && { label: 'Angaben zur Arbeitsbescheinigung', icon: FileText, href: file(client.id, `employer/${p.id}`) },
          mayWrite && { label: 'Vortrag aus anderem Lohnprogramm', onSelect: () => setCarry(true) },
          mayRemove && { label: 'Löschen', icon: Trash2, danger: true, disabled: p.slips.length > 0, onSelect: () => void confirm({ title: `${p.name} löschen`, text: 'Alle Angaben und Bewegungsdaten gehen verloren.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: p.id })) },
        ]} />
      )}
    >
      <div className="flex flex-col gap-5">
        {p.state === 'draft' && <Callout tone="warn">Diese Angaben kamen über den Fragebogen und sind noch nicht übernommen. Abgerechnet wird erst danach.</Callout>}
        <Tabs value={tab} onChange={setTab} items={[{ value: 'person', label: 'Person' }, { value: 'contract', label: 'Vertrag' }, { value: 'tax', label: 'Steuer' }, { value: 'social', label: 'Sozialversicherung' }, { value: 'pay', label: 'Bezüge und Abzüge' }, { value: 'slips', label: 'Abrechnungen' }, { value: 'files', label: 'Dokumente', count: p.documents.length || undefined }, { value: 'history', label: 'Verlauf' }]} />
        {p.findings.length > 0 && ['person', 'contract', 'tax', 'social'].includes(tab) && (
          <Callout tone={stops.length ? 'bad' : 'warn'}>
            <ul>{p.findings.map((f, i) => <li key={i}><button type="button" className="text-left hover:underline" onClick={() => setTab(tabOf(f.field))}>{f.text}</button></li>)}</ul>
          </Callout>
        )}
        {tab === 'person' && <PersonFields {...form} />}
        {tab === 'contract' && <ContractFields {...form} />}
        {tab === 'tax' && <TaxFields {...form} />}
        {tab === 'social' && <SocialFields {...form} />}
        {tab === 'pay' && <PayItems person={p} mayWrite={mayWrite} />}
        {tab === 'slips' && <Slips person={p} />}
        {tab === 'files' && <Files person={p} mayWrite={mayWrite} />}
        {tab === 'history' && <History person={p} mayWrite={mayWrite} />}
      </div>
      {carry && <CarryDialog person={p} onClose={() => setCarry(false)} />}
    </Sheet>
  )
}

function Slips({ person: p }: { person: Person }) {
  const client = useClient()
  return (
    <div className="flex flex-col gap-5">
      <Table rows={p.slips} rowKey={(s) => s.id} empty={<Empty title="Noch keine Abrechnung" />} columns={[
        { key: 'payMonth', label: 'Monat', render: (s) => (s.month === s.payMonth ? formatMonth(s.payMonth) : `${formatMonth(s.payMonth)}, Korrektur für ${formatMonth(s.month)}`) },
        { key: 'gross', label: 'Brutto', type: 'money', width: 120 }, { key: 'net', label: 'Netto', type: 'money', width: 120 }, { key: 'payout', label: 'Auszahlung', type: 'money', width: 120 },
        { key: 'pdf', label: '', width: 90, render: (s) => <Button size="sm" look="quiet" icon={FileText} href={file(client.id, `slip/${s.id}`)}>PDF</Button> },
      ]} />
      <SocialCertificates employeeId={p.id} />
      {p.absences.length > 0 && <Card title="Fehlzeiten" flush><Table rows={p.absences} rowKey={(a) => a.id} columns={[{ key: 'label', label: 'Art' }, { key: 'start', label: 'Von', type: 'date', width: 120 }, { key: 'end', label: 'Bis', type: 'date', width: 120 }, { key: 'days', label: 'Arbeitstage', type: 'number', width: 110 }]} /></Card>}
    </div>
  )
}

function Files({ person: p, mayWrite }: { person: Person; mayWrite: boolean }) {
  const client = useClient()
  const [folder, setFolder] = useState<string>('Vertrag')
  const [busy, setBusy] = useState(false)
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      for (const f of files) await upload(`payroll/${client.id}/document/${p.id}`, [f], { folder })
      toast('Abgelegt')
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-4">
      {mayWrite && (
        <div className="grid sm:grid-cols-[200px_1fr] gap-3 items-end">
          <Field label="Ordner"><Select value={folder} onChange={setFolder} options={p.folders.map((f) => ({ value: f as string, label: f }))} /></Field>
          <DropZone compact busy={busy} accept=".pdf,.jpg,.jpeg,.png" onFiles={(f) => void send(f)}>PDF oder Foto ablegen</DropZone>
        </div>
      )}
      <Table rows={p.documents} rowKey={(d) => d.id} onRow={(d) => window.open(file(client.id, `document/${p.id}/${d.id}`), '_blank', 'noopener')} empty={<Empty title="Keine Dokumente">Verträge, Bescheinigungen und Nachweise liegen hier getrennt von den Belegen der Buchführung.</Empty>}
        columns={[{ key: 'name', label: 'Dokument' }, { key: 'folder', label: 'Ordner', width: 160 }, { key: 'createdAt', label: 'Abgelegt', width: 120, render: (d) => formatDate(d.createdAt.slice(0, 10)) }, { key: 'expires', label: 'Gültig bis', type: 'date', width: 120 }]} />
    </div>
  )
}

const labels: Partial<Record<keyof EmployeeRecord, string>> = {
  firstName: 'Vorname', lastName: 'Nachname', nameAddition: 'Namenszusatz', birthNameAddition: 'Namenszusatz beim Geburtsnamen', street: 'Straße', addressExtra: 'Adresszusatz', zip: 'Postleitzahl', city: 'Ort', email: 'E-Mail', phone: 'Telefon', kind: 'Beschäftigung', start: 'Eintritt', trainingFrom: 'Beginn der Ausbildung', end: 'Austritt', endReason: 'Grund des Austritts', endGiven: 'Kündigung oder Vereinbarung vom', jobTitle: 'Tätigkeit', department: 'Abteilung', payKind: 'Vergütung', salary: 'Gehalt', tariff: 'Einstufung', official: 'Beamter: Laufbahn, Familie, Zulagen', week: 'Arbeitszeit', vacationDays: 'Urlaubstage', costs: 'Kostenstellen',
  taxMode: 'Besteuerung', taxIdNumber: 'Steuer-ID', taxClass: 'Steuerklasse', factor: 'Faktor', childAllowance: 'Kinderfreibeträge', church: 'Kirchensteuer', spouseChurch: 'Kirche Ehepartner', allowance: 'Freibetrag', addition: 'Hinzurechnung', mainJob: 'Hauptbeschäftigung', elstamDate: 'ELStAM verglichen', activePension: 'Aktivrente', svNumber: 'SV-Nummer', insurer: 'Krankenkasse', personGroup: 'Personengruppe', contributionGroup: 'Beitragsgruppen', activityKey: 'Tätigkeitsschlüssel', hazardClass: 'Gefahrtarifstelle', family: 'Angehörige des Arbeitgebers', seasonal: 'Saisonarbeit', birthCountry: 'Geburtsland', parent: 'Elterneigenschaft', otherJobs: 'Weitere Beschäftigung', jobs: 'Weitere Beschäftigungen', children: 'Kinder', childCount: 'Kinder laut Bundeszentralamt', privateHealth: 'Private Krankenversicherung', privateCare: 'Private Pflegeversicherung', disability: 'Behinderung', pension: 'Betriebsrente', partialRetirement: 'Altersteilzeit', timeCredit: 'Wertguthaben', sea: 'Seefahrt', abroad: 'Auslandseinsätze', commuter: 'Grenzgänger', inbound: 'Entsandt nach Deutschland', netPay: 'Nettolohn', iban: 'IBAN', payBy: 'Auszahlung', car: 'Firmenwagen', bike: 'Dienstrad', construction: 'Sozialkasse', minWageGroup: 'Mindestlohn der Branche', notes: 'Notizen',
}
const shown = (key: string, value: unknown): string => {
  if (value === null || value === '') return 'leer'
  if (typeof value === 'number' && ['salary', 'allowance', 'addition', 'privateHealth', 'privateCare', 'pensionFund'].includes(key)) return formatEuro(value)
  if (typeof value === 'boolean') return value ? 'ja' : 'nein'
  if (key === 'endReason') return endReasons[value as keyof typeof endReasons]
  if (key === 'netPay') return netPays[value as keyof typeof netPays]
  if (key === 'kind') return employmentKinds[value as keyof typeof employmentKinds]
  if (typeof value === 'string') return /^\d{4}-\d\d-\d\d$/.test(value) ? formatDate(value) : value
  if (key === 'tariff') {
    const { group, step, table } = value as Place
    return `${group}, ${stepName({ training: /^tva/.test(table) }, step)}`
  }
  if (key === 'week') return `${(value as number[]).reduce((n, h) => n + h, 0).toLocaleString('de-DE')} Std.`
  if (key === 'costs') return (value as { nr: string; percent: number }[]).map((c) => `${c.nr} ${c.percent} %`).join(', ')
  return typeof value === 'number' ? value.toLocaleString('de-DE') : 'geändert'
}
function History({ person: p, mayWrite }: { person: Person; mayWrite: boolean }) {
  const client = useClient()
  const remove = api.payroll.removeChange.useMutation({ success: 'Änderung gelöscht' })
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted">Jede Änderung gilt ab einem Tag. Frühere Werte bleiben erhalten, damit Monate richtig nachgerechnet werden.</p>
      {p.recalc.length > 0 && <Callout>{`Wird mit der nächsten Abrechnung nachgerechnet: ab ${formatMonth(p.recalc[0]!.month)} (${p.recalc.map((x) => x.reason).filter((x, i, a) => a.indexOf(x) === i).join(', ')}).`}</Callout>}
      <Table rows={p.changes} rowKey={(ch) => (ch.derived ? ch.validFrom : ch.id)} columns={[
        { key: 'validFrom', label: 'Gilt ab', type: 'date', width: 110, sortable: false },
        { key: 'patch', label: 'Änderung', sortable: false, render: (ch) => <><div>{ch.first ? `Angelegt, ${plural(Object.values(ch.patch).filter((v) => v !== null && v !== '').length, 'Angabe', 'Angaben')}` : Object.entries(ch.patch).map(([k, v]) => `${labels[k as keyof EmployeeRecord] ?? k}: ${shown(k, v)}`).join('; ')}</div>{ch.note && !ch.first && <div className="text-sm text-muted">{ch.note}</div>}</> },
        { key: 'createdAt', label: 'Erfasst', width: 170, sortable: false, wide: true, render: (ch) => <span className="text-muted">{ch.derived ? (ch.note?.startsWith('Altersteilzeit') ? 'aus der Vereinbarung' : 'aus der Tariftabelle') : [formatDate(ch.createdAt.slice(0, 10)), ch.by].filter(Boolean).join(', ')}</span> },
        { key: 'x', label: '', width: 44, render: (ch) => mayWrite && !ch.first && !ch.derived && <Button size="sm" look="quiet" icon={Trash2} aria-label="Änderung löschen" onClick={() => void confirm({ title: 'Änderung löschen', text: `Ab ${formatDate(ch.validFrom)} gelten dann wieder die Werte davor.`, action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: p.id, changeId: ch.id }))} /> },
      ]} />
      <p className="text-sm text-muted">Stand heute: <Money cents={p.record.salary} euro />{p.record.payKind === 'hourly' ? ' je Stunde' : ' im Monat'}</p>
    </div>
  )
}
