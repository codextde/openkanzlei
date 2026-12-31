import { useState } from 'react'
import { Clock, Download, FileText, Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { shortTimeKinds } from '~/core/payroll/shortTime.ts'
import { lastDay, noConditions } from '~/core/payroll/transfer.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Select, Sheet, Spinner, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { file, span } from './parts.tsx'
import { TransferConditionFields, TransferUnits } from './TransferUnits.tsx'

type Data = Out<'payroll', 'shortTime'>
type Case = Data['cases'][number]
type Claim = Data['claims'][number]
const states = { open: ['offen', 'warn'], submitted: ['beantragt', 'accent'], paid: ['bezahlt', 'good'] } as const
const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Claims for Kurzarbeitergeld in its three forms, from the approval to the money. */
export function ShortTimeTab({ year }: { year: number }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.shortTime.use({ clientId: client.id, year })
  const [editing, setEditing] = useState<Case | 'new' | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const remove = api.payroll.removeShortTime.useMutation({ success: 'Gelöscht' })
  if (!data) return <Spinner />
  const shown = data.claims.find((c) => c.key === openKey)
  const check = data.check
  return (
    <>
      <p className="text-muted">Die Ausfallstunden erfassen Sie bei den Bewegungsdaten: Lohnart 6000 für Kurzarbeitergeld, 6001 in der Schlechtwetterzeit am Bau, 6002 bei Krankheit seit der Zeit davor. In einer Transfergesellschaft rechnet das Programm sie selbst, sobald beim Mitarbeiter die Zeit dort eingetragen ist. Nach dem Festschreiben steht hier der Antrag an die Agentur für Arbeit, für jeden Monat einzeln. Er muss innerhalb von drei Monaten dort sein.</p>
      <Card flush title="Bewilligungen" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Kurzarbeit</Button>}>
        <Table rows={data.cases} rowKey={(c) => c.id} empty={<Empty icon={Clock} title="Keine Kurzarbeit eingetragen">Tragen Sie die Nummern und den Zeitraum aus dem Bescheid der Agentur für Arbeit ein. Monate ohne Bewilligung fallen dann auf.</Empty>} columns={[
          { key: 'start', label: 'Zeitraum', render: (c) => <><div>{span(c.start, c.end)}</div><div className="text-sm text-muted">{shortTimeKinds[c.kind]}{c.kind === 'transfer' ? c.department && `, ${c.department}` : c.department ? `, Abteilung ${c.department}` : ', ganzer Betrieb'}</div></> },
          { key: 'kugNumber', label: 'Kug-Nummer', width: 130, wide: true }, { key: 'caseNumber', label: 'Arbeitsausfall-Nr.', width: 150, wide: true }, { key: 'companyNumber', label: 'Betriebsnummer', width: 130, wide: true },
          { key: 'x', label: '', width: 88, sortable: false, render: (c) => mayWrite && <div className="flex justify-end"><Button size="sm" look="quiet" icon={Pencil} aria-label="Ändern" onClick={() => setEditing(c)} /><Button size="sm" look="quiet" icon={Trash2} aria-label="Löschen" onClick={() => void confirm({ title: 'Kurzarbeit löschen', text: 'Die Abrechnungen bleiben, wie sie sind.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: c.id }))} /></div> },
        ]} />
      </Card>
      <TransferUnits units={data.units} />
      <Card flush title={`Anträge ${year}`}>
        <Table rows={data.claims} rowKey={(c) => c.key} onRow={(c) => setOpenKey(c.key)} empty={<Empty icon={Clock} title="Keine Ansprüche">In {year} ist kein Monat mit Kurzarbeit festgeschrieben.</Empty>} columns={[
          { key: 'month', label: 'Monat', render: (c) => <><div>{formatMonth(c.month)}</div><div className="text-sm text-muted">{shortTimeKinds[c.kind]}{c.case?.department && `, ${c.case.department}`}</div></> },
          { key: 'people', label: 'Personen', type: 'number', width: 90, wide: true, value: (c) => c.people.length }, { key: 'hours', label: 'Stunden', type: 'number', width: 90, wide: true, value: (c) => c.sums.hours, render: (c) => hours(c.sums.hours) },
          { key: 'total', label: 'Anspruch', type: 'money', width: 120, value: (c) => c.sums.total, total: true }, { key: 'deadline', label: 'Frist', type: 'date', width: 110, value: (c) => c.deadline },
          { key: 'state', label: 'Stand', width: 170, value: (c) => c.state, render: (c) => <span className="flex flex-wrap gap-1"><Badge tone={states[c.state][1]}>{states[c.state][0]}</Badge>{c.warnings.length > 0 && <Badge tone="warn">prüfen</Badge>}</span> },
        ]} />
      </Card>
      {data.sick.length > 0 && (
        <Card flush title="Krankengeld für die Krankenkassen">
          <Table rows={data.sick} rowKey={(c) => `${c.month}:${c.insurer}`} columns={[
            { key: 'month', label: 'Monat', render: (c) => <><div>{formatMonth(c.month)}</div><div className="text-sm text-muted">{c.name}</div></> },
            { key: 'people', label: 'Personen', type: 'number', width: 90, wide: true, value: (c) => c.people.length }, { key: 'total', label: 'Erstattung', type: 'money', width: 120, total: true },
            { key: 'files', label: '', width: 170, sortable: false, render: (c) => { const path = `sick-claim?month=${c.month}&insurer=${c.insurer}`; return <div className="flex justify-end gap-1"><Button size="sm" look="quiet" icon={FileText} href={file(client.id, path)}>Liste</Button><Button size="sm" look="quiet" icon={Download} href={file(client.id, `${path}&format=xlsx`)}>Excel</Button></div> } },
          ]} />
          <p className="px-4 pb-4 text-sm text-muted">Wer schon vor dem ersten Monat der Kurzarbeit krank war, bekommt für die Ausfallstunden Krankengeld statt Kurzarbeitergeld (Lohnart 6002). Sie zahlen es aus, die Krankenkasse erstattet es auf Antrag.</p>
        </Card>
      )}
      {(check.claimed !== 0 || check.posted !== 0) && (
        <Card title={`Abgleich mit dem Hauptbuch, Konto ${check.account}`}>
          <Facts columns={2} items={[
            ['Ansprüche laut Abrechnung', <Money cents={check.claimed} euro />], ['Davon noch nicht bezahlt', <Money cents={check.open} euro />],
            ['Beim Festschreiben gebucht', <Money cents={check.posted} euro />], ['Saldo des Kontos', <Money cents={check.balance} euro />],
          ]} />
          {check.claimed !== check.posted && <p className="mt-3 text-sm text-warn">Abrechnung und Buchung unterscheiden sich um <Money cents={check.claimed - check.posted} euro />. Vielleicht ist das Buchen der Löhne in den Einstellungen abgeschaltet.</p>}
          {check.claimed === check.posted && check.open !== check.balance && <p className="mt-3 text-sm text-muted">Der Saldo weicht um <Money cents={check.balance - check.open} euro /> ab: Zahlungen sind noch nicht gebucht oder vermerkt, oder auf dem Konto steht etwas anderes.</p>}
        </Card>
      )}
      {editing && <CaseForm data={data} value={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {shown && <ClaimSheet claim={shown} iban={data.iban} onClose={() => setOpenKey(null)} onCase={mayWrite ? () => setEditing('new') : undefined} />}
    </>
  )
}

function CaseForm({ data, value, onClose }: { data: Data; value: Case | null; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState({ kind: value?.kind ?? (data.seasonal ? 'seasonal' as const : 'normal' as const), department: value?.department ?? null, companyNumber: value?.companyNumber ?? data.companyNumber, kugNumber: value?.kugNumber ?? null, caseNumber: value?.caseNumber ?? null, agency: value?.agency ?? null, council: Boolean(value?.council), start: value?.start ?? `${today().slice(0, 7)}-01`, end: value?.end ?? null, note: value?.note ?? null, conditions: value?.conditions ?? noConditions })
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const save = api.payroll.saveShortTime.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const [seasonal, transfer] = [v.kind === 'seasonal', v.kind === 'transfer']
  return (
    <Dialog open onClose={onClose} title={value ? 'Kurzarbeit ändern' : 'Kurzarbeit eintragen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="shorttime" busy={save.isPending}>Speichern</Button></>}>
      <Form id="shorttime" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: value?.id ?? null, data: v })}>
        <Fields>
          <Field label="Art"><Select value={v.kind} onChange={(kind) => set({ kind, ...(kind === 'transfer' && !v.end ? { end: lastDay(v.start) } : {}) })} options={shortTimeKinds} /></Field>
          {transfer ? <Field label="Name der Transfergesellschaft" hint="Gibt es mehrere, steht derselbe Name beim Mitarbeiter als Abteilung"><TextInput value={v.department} maxLength={80} onChange={(d) => set({ department: d || null })} /></Field> : <Field label="Gilt für"><Select value={v.department ?? ''} onChange={(d) => set({ department: d || null })} options={{ '': 'Ganzer Betrieb', ...Object.fromEntries(data.departments.map((d) => [d, `Abteilung ${d}`])) }} /></Field>}
          <Field label={seasonal || transfer ? 'Beginn' : 'Bewilligt ab'}><DateInput value={v.start} onChange={(start) => start && set({ start })} /></Field>
          <Field label={seasonal || transfer ? 'Ende' : 'Bewilligt bis'} hint={seasonal ? 'Leer: gilt weiter' : transfer ? 'Höchstens zwölf Monate' : undefined}><DateInput value={v.end} onChange={(end) => set({ end })} /></Field>
          <Field label={transfer ? 'TK-Nummer' : 'Kug-Nummer'} hint={transfer ? 'TK- und sechs Ziffern, steht im Bescheid zur Anzeige' : 'K und acht Ziffern, steht im Bescheid'}><TextInput value={v.kugNumber} onChange={(n) => set({ kugNumber: n || null })} /></Field>
          {!transfer && <Field label="Arbeitsausfall-Nummer" hint="AA- und bis zu vier Ziffern, steht im Bescheid"><TextInput value={v.caseNumber} onChange={(n) => set({ caseNumber: n || null })} /></Field>}
          <Field label="Betriebsnummer"><TextInput value={v.companyNumber} maxLength={8} onChange={(companyNumber) => set({ companyNumber })} /></Field>
        </Fields>
        {transfer && <TransferConditionFields value={v.conditions} onChange={(conditions) => set({ conditions })} />}
        <Field label="Anschrift der Agentur für Arbeit"><TextArea rows={3} value={v.agency} onChange={(agency) => set({ agency: agency || null })} /></Field>
        <Switch checked={v.council} onChange={(council) => set({ council })} label="Es gibt einen Betriebsrat" hint="Er unterschreibt den Antrag mit" />
      </Form>
    </Dialog>
  )
}

function ClaimSheet({ claim: c, iban, onClose, onCase }: { claim: Claim; iban: string | null; onClose: () => void; onCase?: () => void }) {
  const client = useClient()
  const maySubmit = useCan('lohn:commit')
  const [step, setStep] = useState<'submit' | 'pay' | null>(null)
  const [date, setDate] = useState<string | null>(today())
  const [amount, setAmount] = useState<number | null>(c.sums.total)
  const done = { onSuccess: () => setStep(null) }
  const submit = api.payroll.submitShortTime.useMutation({ success: 'Als beantragt vermerkt', ...done })
  const pay = api.payroll.payShortTime.useMutation({ success: 'Gespeichert', ...done })
  const reopen = api.payroll.reopenShortTime.useMutation({ success: 'Wieder offen' })
  const [seasonal, transfer] = [c.kind === 'seasonal', c.kind === 'transfer']
  const path = `short-time?month=${c.month}&key=${encodeURIComponent(c.key)}`
  const claim = c.case && { clientId: client.id, caseId: c.case.id, month: c.month }
  const start = (next: 'submit' | 'pay') => { setDate(today()); setAmount(c.sums.total); setStep(next) }
  return (
    <Sheet open size="xl" onClose={onClose} title={`${shortTimeKinds[c.kind]} ${formatMonth(c.month)}`} hint={!c.case ? 'Ohne Bewilligung' : transfer ? (c.case.department ?? undefined) : c.case.department ? `Abteilung ${c.case.department}` : 'Ganzer Betrieb'}>
      <div className="flex flex-col gap-4">
        {c.warnings.length > 0 && <Callout tone="warn" actions={!c.case && onCase && <Button size="sm" onClick={onCase}>Eintragen</Button>}><ul className="flex flex-col gap-1">{c.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Callout>}
        {c.case && !iban && <Callout tone="warn" actions={<Button size="sm" href="/stammdaten">Stammdaten</Button>}>Im Antrag fehlt die IBAN des Mandanten.</Callout>}
        <div className="flex flex-wrap items-center gap-2 no-print">
          <Button icon={FileText} href={file(client.id, `${path}&format=pdf`)}>Antrag und Liste</Button><Button icon={Download} href={file(client.id, `${path}&format=xlsx`)}>Excel</Button>
          {maySubmit && claim && (c.state === 'open' || c.claimed !== null) && <Button look="primary" onClick={() => start('submit')}>{c.state === 'open' ? 'Beantragt' : 'Korrektur beantragt'}</Button>}
          {maySubmit && claim && c.state === 'submitted' && c.claimed === null && <Button look="primary" onClick={() => start('pay')}>Geld eingegangen</Button>}
          {maySubmit && claim && c.state === 'submitted' && <Button look="quiet" busy={reopen.isPending} onClick={() => reopen.mutate(claim)}>Doch nicht beantragt</Button>}
          {maySubmit && claim && c.state === 'paid' && <Button look="quiet" busy={pay.isPending} onClick={() => pay.mutate({ ...claim, paid: null })}>Zahlung zurücknehmen</Button>}
        </div>
        <Facts columns={2} items={[
          ['Stand', [states[c.state][0], c.submittedAt && `am ${formatDate(c.submittedAt)}`, c.ticket && `Nummer ${c.ticket}`, c.corrected > 0 && `${c.corrected} × korrigiert`].filter(Boolean).join(', ')], ['Eingang bei der Agentur spätestens', formatDate(c.deadline)],
          ...(transfer ? [] : [['Beschäftigte insgesamt', c.employed] as [string, React.ReactNode]]), ['Kurzarbeitende', c.people.filter((p) => p.hours > 0).length],
          [shortTimeKinds[c.kind], <Money cents={c.sums.benefit} euro />], ...(seasonal ? [['Erstattung der Beiträge', <Money cents={c.sums.refund} euro />], ['Mehraufwands-Wintergeld', <Money cents={c.sums.extra} euro />], ['Zuschuss-Wintergeld', <Money cents={c.sums.bonus} euro />], ['Zusammen', <Money cents={c.sums.total} euro />]] as [string, React.ReactNode][] : []),
          ['Eingegangen', c.paidAt && <>{formatDate(c.paidAt)}, <Money cents={c.paidAmount} euro /></>],
        ]} />
        <Table rows={c.people} rowKey={(p) => p.employeeId} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (p) => <><div>{p.name}</div><div className="text-sm text-muted">{[p.svNumber, p.change].filter(Boolean).join(', ')}</div></> },
          { key: 'hours', label: 'Stunden', type: 'number', width: 85, render: (p) => hours(p.hours) }, { key: 'target', label: 'Soll-Entgelt', type: 'money', width: 110, wide: true, value: (p) => p.figures?.target, total: true }, { key: 'actual', label: 'Ist-Entgelt', type: 'money', width: 110, wide: true, value: (p) => p.figures?.actual, total: true },
          { key: 'rate', label: 'Satz', width: 70, wide: true, sortable: false, render: (p) => p.figures && (p.figures.rate === 1 ? '67 %' : '60 %') }, { key: 'benefit', label: seasonal ? 'S-Kug' : transfer ? 'T-Kug' : 'Kug', type: 'money', width: 105, total: true },
          ...(seasonal ? [{ key: 'extra', label: 'Wintergeld', type: 'money' as const, width: 105, value: (p: Claim['people'][number]) => p.extra.amount + p.bonus.amount, total: true }, { key: 'refund', label: 'Beiträge', type: 'money' as const, width: 105, wide: true, total: true }] : []),
        ]} />
        <p className="text-sm text-muted">Das Programm übermittelt den Antrag nicht. Sie senden das unterschriebene PDF oder laden es im Portal der Agentur für Arbeit hoch. Krankengeld in Höhe des Kurzarbeitergeldes (Lohnart 6002) gehört nicht in diese Liste, dafür gibt es eine eigene für jede Krankenkasse.</p>
      </div>
      {step && claim && (
        <Dialog open size="sm" onClose={() => setStep(null)} title={step === 'submit' ? 'Antrag abgegeben' : 'Geld eingegangen'} footer={<><Button onClick={() => setStep(null)}>Abbrechen</Button><Button look="primary" type="submit" form="claim" busy={submit.isPending || pay.isPending} disabled={!date}>Vermerken</Button></>}>
          <Form id="claim" onSubmit={() => date && (step === 'submit' ? submit.mutate({ ...claim, date }) : pay.mutate({ ...claim, paid: { date, amount: amount ?? 0 } }))}>
            <Fields><Field label={step === 'submit' ? 'Abgegeben am' : 'Eingegangen am'}><DateInput value={date} onChange={setDate} /></Field>{step === 'pay' && <Field label="Betrag"><MoneyInput value={amount} onChange={setAmount} /></Field>}</Fields>
          </Form>
        </Dialog>
      )}
    </Sheet>
  )
}
