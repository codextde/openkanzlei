import { useState } from 'react'
import { ChartColumn, Download, Pencil } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Dialog, Empty, Facts, Field, Fields, Form, Select, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { file, movedFrom, plural } from './parts.tsx'

type SurveyMonth = Out<'payroll', 'survey'>
const noRun = 'Abrechnung des Monats'
const agreements = [{ value: 1, label: 'Branchentarifvertrag' }, { value: 2, label: 'Firmentarifvertrag' }, { value: 3, label: 'Orientierung an einem Branchentarifvertrag' }, { value: 4, label: 'Kein Tarifvertrag' }]
const flags = [['shortTime', 'Kurzarbeit aus wirtschaftlichen Gründen'], ['seasonal', 'Saison-Kurzarbeit'], ['strike', 'Streik'], ['merger', 'Zusammenschluss oder Aufspaltung'], ['other', 'Sonstige Gründe']] as const
const hours = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Monthly earnings survey of the statistical offices, for the businesses they have chosen. */
export function Survey({ month }: { month: string }) {
  const client = useClient()
  const [mayWrite, maySubmit] = [useCan('lohn:write'), useCan('lohn:commit')]
  const { data: s } = api.payroll.survey.use({ clientId: client.id, month })
  const [dialog, setDialog] = useState<'settings' | 'month' | null>(null)
  const submit = api.payroll.submitSurvey.useMutation({ success: 'Gespeichert' })
  if (!s) return <Spinner />
  if (!s.settings.unit) {
    return (
      <Card>
        <Empty icon={ChartColumn} title="Nicht in der Stichprobe" action={mayWrite && <Button onClick={() => setDialog('settings')}>Berichtseinheit eintragen</Button>}>
          Die Verdiensterhebung melden nur Betriebe, die das Statistische Landesamt angeschrieben hat, dann jeden Monat bis zum 10. des Folgemonats. Tragen Sie die Nummer aus dem Schreiben ein.
        </Empty>
        {dialog === 'settings' && <SettingsForm s={s} onClose={() => setDialog(null)} />}
      </Card>
    )
  }
  const reported = s.people.filter((p) => p.values)
  const left = s.people.filter((p) => p.left)
  const ready = s.gaps.length === 0
  // Before the payroll of the month the empty table says it.
  const gaps = reported.length ? s.gaps : s.gaps.filter((g) => g !== noRun)
  const given = flags.filter(([k]) => s.flags[k]).map(([, label]) => label)
  return (
    <>
      {gaps.length > 0 && <Callout tone="warn" title="Es fehlt noch"><ul>{gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout>}
      <Card title={`Verdiensterhebung ${formatMonth(month)}`} flush actions={<div className="flex flex-wrap items-center justify-end gap-2">
        {s.submittedAt ? <Badge tone="good">{`abgegeben ${formatDate(s.submittedAt)}`}</Badge> : <Badge tone={s.due < today() ? 'bad' : 'plain'}>{`bis ${formatDate(s.due)}${s.moved ? `, ${movedFrom(s.moved)}` : ''}`}</Badge>}
        <Button size="sm" icon={Download} disabled={!ready} href={ready ? file(client.id, `survey?month=${month}`) : undefined}>CSV für CORE</Button>
        {maySubmit && <Button size="sm" look={s.submittedAt ? 'quiet' : 'primary'} disabled={!ready} busy={submit.isPending} onClick={() => submit.mutate({ clientId: client.id, month, date: s.submittedAt ? null : today() })}>{s.submittedAt ? 'Wieder öffnen' : 'Abgegeben'}</Button>}
      </div>}>
        <Table rows={reported} rowKey={(p) => p.id} empty={<Empty title="Noch nichts festgeschrieben">{`Die Meldung entsteht aus der Abrechnung für ${formatMonth(month)}.`}</Empty>} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (p) => <><div>{p.name}</div>{p.gaps.length > 0 && <div className="text-sm text-bad">{`fehlt: ${p.gaps.join(', ')}`}</div>}</> },
          { key: 'hours', label: 'Stunden', type: 'number', width: 90, value: (p) => p.values!.hours, render: (p) => hours(p.values!.hours) }, { key: 'overtime', label: 'Überstunden', type: 'number', width: 110, wide: true, value: (p) => p.values!.overtime, render: (p) => (p.values!.overtime ? hours(p.values!.overtime) : '') },
          { key: 'gross', label: 'Brutto', type: 'money', width: 120, value: (p) => p.values!.gross, total: true }, { key: 'once', label: 'Sonstige Bezüge', type: 'money', width: 130, wide: true, value: (p) => p.values!.once, total: true },
          { key: 'overtimePay', label: 'Für Überstunden', type: 'money', width: 130, wide: true, value: (p) => p.values!.overtimePay, total: true }, { key: 'surcharges', label: 'Zuschläge', type: 'money', width: 110, wide: true, value: (p) => p.values!.surcharges, total: true },
          { key: 'conversion', label: 'Umwandlung', type: 'money', width: 120, wide: true, value: (p) => p.values!.conversion, total: true },
        ]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Angaben zum Betrieb" actions={mayWrite && <><Button size="sm" icon={Pencil} onClick={() => setDialog('month')}>Monat</Button><Button size="sm" look="quiet" onClick={() => setDialog('settings')}>Berichtseinheit</Button></>}>
          <Facts items={[['Berichtseinheit', s.settings.unit], ['Tarifbindung', agreements.find((a) => a.value === s.settings.agreement)?.label], ['Verdienste beeinflusst durch', given.join(', ') || 'nichts'], ['Bemerkung', s.flags.note]]} />
          {left.length > 0 && <p className="text-sm text-muted mt-3">{`${plural(left.length, 'Person wird', 'Personen werden')} nicht gemeldet: ${left.map((p) => `${p.name} (${p.left})`).join('; ')}.`}</p>}
        </Card>
        <Card title="Hochladen in CORE">
          <p>Melden Sie sich unter core.estatistik.de an, erstellen Sie eine Lieferung für die Verdiensterhebung und laden Sie die CSV-Datei hoch. Beim ersten Mal ordnen Sie die Spalten zu und speichern die Zuordnung als Vorlage. Die Nummer der Berichtseinheit steht in jeder Zeile an erster Stelle.</p>
          <p className="text-sm text-muted mt-2 break-words">{`Zeile je Person: ${s.columns.P.join(', ')}.`}</p>
          <p className="text-sm text-muted mt-1 break-words">{`Zeile zum Betrieb: ${s.columns.B.join(', ')}.`}</p>
        </Card>
      </div>
      {dialog === 'settings' && <SettingsForm s={s} onClose={() => setDialog(null)} />}
      {dialog === 'month' && <MonthForm s={s} onClose={() => setDialog(null)} />}
    </>
  )
}

function SettingsForm({ s, onClose }: { s: SurveyMonth; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(s.settings)
  const save = api.payroll.saveSurveySettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} size="sm" title="Verdiensterhebung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="survey-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="survey-settings" onSubmit={() => save.mutate({ clientId: client.id, ...v })} className="flex flex-col gap-4">
        <Field label="Nummer der Berichtseinheit" hint="Neun Ziffern, im Schreiben des Statistischen Landesamts. Leer: Der Betrieb meldet nicht."><TextInput value={v.unit} onChange={(unit) => setV({ ...v, unit: unit.replace(/\s/g, '') })} inputMode="numeric" /></Field>
        <Field label="Tarifbindung"><Select value={v.agreement} onChange={(agreement) => setV({ ...v, agreement: agreement || null })} options={agreements} /></Field>
      </Form>
    </Dialog>
  )
}

function MonthForm({ s, onClose }: { s: SurveyMonth; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(s.flags)
  const save = api.payroll.saveSurveyMonth.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} size="sm" title={`Betrieb im ${formatMonth(s.month)}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="survey-month" busy={save.isPending}>Speichern</Button></>}>
      <Form id="survey-month" onSubmit={() => save.mutate({ clientId: client.id, month: s.month, ...v })} className="flex flex-col gap-4">
        <p className="text-muted">Was hat Verdienste oder Stunden in diesem Monat beeinflusst?</p>
        <Fields>{flags.map(([k, label]) => <Checkbox key={k} checked={v[k]} onChange={(on) => setV({ ...v, [k]: on })} label={label} />)}</Fields>
        <Field label="Bemerkung"><TextArea rows={2} maxLength={250} value={v.note} onChange={(t) => setV({ ...v, note: t || null })} /></Field>
      </Form>
    </Dialog>
  )
}
