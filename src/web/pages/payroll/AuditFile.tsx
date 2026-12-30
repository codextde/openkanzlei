import { useState } from 'react'
import { Link } from 'wouter'
import { Download, FilePlus, Pencil, Undo2 } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Facts, Field, Fields, Select, Spinner, Table } from '../../kit/index.ts'
import { AuditSettings, reasons } from './AuditSettings.tsx'
import { file, nextMonth, plural } from './parts.tsx'
import { StoredFiles, TransportNote, useTransport } from './Transport.tsx'

type Result = Out<'payroll', 'auditWages'>

/** Files for the electronic audit of the pension insurance (euBP). */
export function AuditFile() {
  const client = useClient()
  const [mayWrite, mayBooks] = [useCan('lohn:write'), useCan('rewe:read')]
  const { data: a } = api.payroll.audit.use({ clientId: client.id })
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const transport = useTransport()
  const [chosen, setChosen] = useState<{ from: number; to: number } | null>(null)
  const written = { success: 'Zum Senden geschrieben' }
  const [writeWages, writeBooks] = [api.payroll.writeAuditWages.useMutation(written), api.payroll.writeAuditBooks.useMutation(written)]
  const cancel = api.payroll.cancelAudit.useMutation({ success: 'Die Stornierung ist geschrieben und kann hinaus.' })
  const { from, to } = period ?? a?.wages ?? { from: '', to: '' }
  const years = chosen ?? a?.books ?? null
  const ready = Boolean(a?.companyNumber && from && to)
  const wages = api.payroll.auditWages.use(ready ? { clientId: client.id, from, to } : false)
  const books = api.payroll.auditBooks.use(a?.companyNumber && mayBooks && years ? { clientId: client.id, ...years } : false)
  if (!a || !transport) return <Spinner />
  const months: string[] = []
  if (a.first && a.last) for (let m = a.first; m <= a.last; m = nextMonth(m)) months.push(m)
  const options = months.map((m) => ({ value: m, label: formatMonth(m) }))
  const s = a.settings
  const byStart = client.fiscalYears.filter((y) => y.start <= today()).sort((x, y) => x.start.localeCompare(y.start))
  const startOf = (id: number) => byStart.find((y) => y.id === id)!.start
  const pickYear = (end: 'from' | 'to', id: number) => {
    const next = { from: id, to: id, ...years, [end]: id }
    setChosen(startOf(next.from) > startOf(next.to) ? { from: id, to: id } : next)
  }
  const yearOptions = byStart.map((y) => ({ value: y.id, label: y.name }))
  const withdraw = async (procedure: (typeof a.lies)[number]) => {
    if (await confirm({ title: 'Sendung stornieren?', text: `Die Rentenversicherung löscht die ganze letzte Sendung, ${procedure === 'auditWages' ? 'Lohn' : 'Buchführung'}. Dafür entsteht eine eigene Datei, die Sie danach senden.`, action: 'Stornierung schreiben', danger: true })) cancel.mutate({ clientId: client.id, procedure })
  }
  return (
    <>
      <TransportNote s={transport}>Bis dahin beantragt ein Mandant, der nur mit OpenKanzlei abrechnet, bei seinem Rentenversicherungsträger die Befreiung von der elektronischen Übermittlung (§ 126 SGB IV). Mit den Dateien prüfen Sie vorab, ob die Lohndaten vollständig sind.</TransportNote>
      {!a.companyNumber && <Callout tone="warn" actions={mayWrite && <Button size="sm" onClick={() => setEditing(true)}>Eintragen</Button>}>Die Betriebsnummer des Mandanten fehlt. Ohne sie lässt sich keine Datei erstellen.</Callout>}
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
        <div className="flex flex-col gap-4">
          {!a.first && <p className="text-muted">Hier ist noch kein Lohn festgeschrieben. {mayBooks ? 'Die Buchführung lässt sich trotzdem liefern, zum Beispiel wenn die Löhne woanders abgerechnet werden.' : ''}</p>}
          {a.first && a.companyNumber && <Card title="Lohn" flush actions={<><Button size="sm" icon={Download} disabled={!wages.data || Boolean(wages.error)} href={wages.data && !wages.error ? file(client.id, `audit-wages?from=${from}&to=${to}`) : undefined}>Datei Lohn</Button>{mayWrite && <Button size="sm" look="primary" icon={FilePlus} disabled={!wages.data || Boolean(wages.error) || wages.data.total > 0} busy={writeWages.isPending} onClick={() => writeWages.mutate({ clientId: client.id, from, to })}>Zum Senden schreiben</Button>}</>}>
            <div className="px-4 pb-4 flex flex-col gap-3">
              <Fields>
                <Field label="Von" hint={s.reason === 2 || s.reason === 3 ? 'Fünf Jahre vor dem Wechsel, oder ab dem Ende der letzten Prüfung' : 'Januar des Jahres vor dem Prüfzeitraum'}><Select value={from} onChange={(v) => setPeriod({ from: v, to: v > to ? v : to })} options={options} /></Field>
                <Field label="Bis" hint="Letzter abgerechneter Monat"><Select value={to} onChange={(v) => setPeriod({ from: v < from ? v : from, to: v })} options={options} /></Field>
              </Fields>
              <Outcome result={wages.data} error={wages.error?.message}>{(r) => `${plural(r.people, 'Person', 'Personen')}, ${plural(r.slips, 'Abrechnung', 'Abrechnungen')} mit Korrekturen, Beitragsnachweise und Stammdaten.`}</Outcome>
            </div>
            {wages.data && <Findings result={wages.data} />}
          </Card>}
          {mayBooks && a.companyNumber && years && (
            <Card title="Buchführung" flush actions={<><Button size="sm" icon={Download} disabled={!books.data || Boolean(books.error)} href={books.data && !books.error ? file(client.id, `audit-books?from=${years.from}&to=${years.to}`) : undefined}>Datei Buchführung</Button>{mayWrite && <Button size="sm" icon={FilePlus} disabled={!books.data || Boolean(books.error) || books.data.total > 0} busy={writeBooks.isPending} onClick={() => writeBooks.mutate({ clientId: client.id, ...years })}>Zum Senden schreiben</Button>}</>}>
              <div className="px-4 pb-4 flex flex-col gap-3">
                <Fields>
                  <Field label="Vom Wirtschaftsjahr"><Select value={years.from} onChange={(id) => pickYear('from', id)} options={yearOptions} /></Field>
                  <Field label="Bis" hint="Alle Jahre der Prüfung gehören in eine Sendung"><Select value={years.to} onChange={(id) => pickYear('to', id)} options={yearOptions} /></Field>
                </Fields>
                <Outcome result={books.data} error={books.error?.message}>{(r) => `${plural(r.slips, 'Konto', 'Konten')} mit allen Buchungen, ohne die Konten der Kunden. Je Wirtschaftsjahr entsteht eine Datei.`}</Outcome>
              </div>
              {books.data && <Findings result={books.data} />}
            </Card>
          )}
          {a.written.length > 0 && (
            <StoredFiles s={transport} files={a.written.map((f) => ({ ...f, reached: true, records: false, text: `${f.part ?? 'Inhalt nicht lesbar'}, Nummer ${f.number}`, badge: f.result && <Badge tone={f.result === 'accepted' ? 'good' : 'bad'}>{f.result === 'accepted' ? 'geprüft und angenommen' : 'abgewiesen'}</Badge> }))}
              actions={mayWrite && a.lies.map((p) => <Button key={p} size="sm" icon={Undo2} busy={cancel.isPending && cancel.variables?.procedure === p} onClick={() => void withdraw(p)}>{p === 'auditWages' ? 'Lohn stornieren' : 'Buchführung stornieren'}</Button>)} />
          )}
        </div>
        <Card title="Angaben" actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}>
          <Facts items={[
            ['Anlass', reasons.find((r) => r.value === s.reason)?.label ?? 'fehlt'],
            ...(s.reason === 1 ? [['Schreiben vom', s.announced ? formatDate(s.announced) : 'nicht eingetragen'], ['Prüfzeitraum', s.from || s.to ? `${s.from ? formatDate(s.from) : '…'} bis ${s.to ? formatDate(s.to) : '…'}` : 'nicht eingetragen']] as [string, string][] : []),
            ...(s.reason === 2 || s.reason === 3 ? [['Tag des Wechsels', s.changed ? formatDate(s.changed) : 'nicht eingetragen']] as [string, string][] : []),
            ['Betriebsnummer des Mandanten', a.companyNumber || 'fehlt'], ['Betriebsnummer der Kanzlei', s.sender || 'keine, der Mandant ist Absender'],
            ...(s.senderNumber ? [['Absendernummer', s.senderNumber]] as [string, string][] : []),
            ['Ansprechpartner', [s.contact.name, s.contact.phone, s.contact.email].filter(Boolean).join(', ') || 'fehlt'],
            ['Fragebogen', s.questions ? 'beantwortet' : 'nicht beantwortet, freiwillig'], ['Ergebnis elektronisch', s.electronic === null ? 'fehlt' : s.electronic ? `an ${s.resultMail}` : 'nein, per Post'],
          ]} />
          <p className="text-sm text-muted mt-3">{`Aufbau nach Version ${a.version.version} der Rentenversicherung, gültig bis ${formatDate(a.version.until)}. Mit dem kostenlosen euBP-Datentool der Rentenversicherung lesen und prüfen Sie die Dateien am eigenen Rechner. Ihre Antworten kommen mit den übrigen Rückmeldungen.`} <Link href="/lohn-meldungen?ansicht=dateien" className="text-accent hover:underline">Antworten abholen</Link></p>
        </Card>
      </div>
      {editing && <AuditSettings audit={a} onClose={() => setEditing(false)} onSaved={() => (setPeriod(null), setChosen(null))} />}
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
