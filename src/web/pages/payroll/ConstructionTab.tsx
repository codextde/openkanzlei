import { useState } from 'react'
import { Download, FileText, HardHat } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { bavaria, canSendToFund, holidayFunds, parts, sendsToFund } from '~/core/payroll/constructionRates.ts'
import { refundDue, trainingScheme } from '~/core/payroll/constructionTraining.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Output, Segmented, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { ConstructionTraining } from './ConstructionTraining.tsx'
import { file, movedFrom, plural, SubmittedDialog } from './parts.tsx'

type Report = NonNullable<Out<'payroll', 'fundReport'>['report']>
type FundRow = Report['rows'][number]
type HolidayRow = Out<'payroll', 'holidayAccounts'>[number]
const hours = (n: number) => (n ? n.toLocaleString('de-DE') : '')

/** What the building fund wants to know every month, and the holiday accounts it keeps. */
export function ConstructionTab({ month }: { month: string }) {
  const client = useClient()
  const [view, setView] = useState<'month' | 'holiday' | 'training'>('month')
  const { data } = api.payroll.fundReport.use({ clientId: client.id, month })
  if (!data) return <Spinner />
  if (!data.report) return <Card><Empty icon={HardHat} title="Keine Sozialkasse" action={<Button href="/lohn-einstellungen">Einstellungen</Button>}>Für Betriebe des Baugewerbes wählen Sie die Kasse in den Lohn-Einstellungen. Danach stehen hier die Monatsmeldung und die Urlaubskonten.</Empty></Card>
  const { fund, region } = data.settings
  const bau = fund === 'bau'
  const views = [{ value: 'month' as const, label: 'Monatsmeldung' }, ...(holidayFunds.includes(fund) ? [{ value: 'holiday' as const, label: 'Urlaubskonten' }] : []), ...(trainingScheme(fund, region) ? [{ value: 'training' as const, label: 'Ausbildung' }] : [])]
  return (
    <>
      {views.length > 1 && <div><Segmented label="Ansicht" value={view} onChange={setView} items={views} /></div>}
      {data.report.open.length > 0 && <Callout tone="warn" actions={<Button size="sm" href="/mitarbeiter">Mitarbeiter</Button>}>Gewerblich oder angestellt fehlt bei {data.report.open.join(', ')}. Beiträge sind dafür nicht gerechnet.</Callout>}
      {view === 'training' ? <ConstructionTraining year={Number(month.slice(0, 4))} /> : view === 'holiday' ? <Holidays year={Number(month.slice(0, 4))} state={bau ? data.state : ''} fund={fund} /> : <Month report={data.report} levy={data.settings.levy} files={sendsToFund(data.settings, data.report.month)} bau={canSendToFund(data.settings)} training={views.some((v) => v.value === 'training')} />}
    </>
  )
}

function Month({ report: r, levy, files, bau, training }: { report: Report; levy: boolean; files: boolean; bau: boolean; training: boolean }) {
  const client = useClient()
  const maySubmit = useCan('lohn:commit')
  const [ticking, setTicking] = useState(false)
  const submit = api.payroll.submitFundReport.useMutation({ success: 'Als gemeldet vermerkt', onSuccess: () => setTicking(false) })
  if (!r.final) return <Card><Empty icon={HardHat} title={`${formatMonth(r.month)} ist noch offen`} action={<Button href="/lohn">Zur Lohnabrechnung</Button>}>Die Monatsmeldung steht hier, sobald der Monat festgeschrieben ist.</Empty></Card>
  const all = [...r.rows, ...r.corrections]
  const of = (staff: FundRow['data']['staff']) => all.filter((x) => x.data.staff === staff).map((x) => ({ ...x, key: `${x.employeeId}:${x.month}` }))
  const name = { key: 'name', label: 'Mitarbeiter', render: (x: FundRow) => <><div>{x.name}</div><div className="text-sm text-muted">{[x.month !== r.month && `Korrektur ${formatMonth(x.month)}`, x.data.number && `Nr. ${x.data.number}`, x.data.wageGroup && `Lohngruppe ${x.data.wageGroup}`, x.person.end?.startsWith(x.month) && `Austritt ${formatDate(x.person.end)}`, x.person.start.startsWith(x.month) && `Eintritt ${formatDate(x.person.start)}`].filter(Boolean).join(', ')}</div></> }
  const [workers, clerks, trainees] = [of('worker'), of('clerk'), of('trainee')]
  return (
    <>
      <Stats>
        <Stat label="Melden bis" value={formatDate(r.due.due)} delta={r.submittedAt ? `gemeldet am ${formatDate(r.submittedAt)}` : (movedFrom(r.due.moved) ?? 'noch nicht gemeldet')} />
        <Stat label="Bruttolohnsumme gewerblich" value={<Money cents={r.totals.gross} euro />} />
        <Stat label={`${r.fund}, zahlen bis ${formatDate(r.payable.due)}`} value={<Money cents={r.totals.contribution - r.totals.refund} euro />} delta={r.totals.refund ? <>Beitrag <Money cents={r.totals.contribution} euro />, Erstattung <Money cents={r.totals.refund} euro /></> : undefined} />
        {levy && r.totals.levy !== 0 && <Stat label="Winterumlage" value={<Money cents={r.totals.levy} euro />} delta="eigene Überweisung" />}
      </Stats>
      {files ? <Callout tone="plain" title="Der Monat geht als Datei" actions={<Button size="sm" href="/lohn-meldungen?ansicht=dateien">Dateien</Button>}>Monatsmeldungen, Ein- und Austritte und Korrekturen liegen unter „Dateien“. Mit der ersten Datei gilt der Monat als gemeldet.</Callout> : (
        <Callout tone="plain" title="Melden von Hand">
          {bau ? 'Das Programm stellt die Angaben zusammen. Ab Januar 2027 nimmt SOKA-BAU Meldungen nur noch als Datei aus geprüften Lohnprogrammen an (§ 110 SGB IV). Ab welchem Monat sie von hier gehen, steht in den Lohn-Einstellungen. Der Onlineservice geht vorübergehend mit Zustimmung der Kasse (§ 4 VTV).' : 'Das Programm stellt die Angaben zusammen und übermittelt nichts. Sie geben sie im Portal der Kasse ein.'}
        </Callout>
      )}
      <div className="flex flex-wrap items-center gap-2 no-print">
        <Button icon={FileText} href={file(client.id, `building-fund?month=${r.month}`)}>Blatt zum Eingeben</Button><Button icon={Download} href={file(client.id, `building-fund?month=${r.month}&format=xlsx`)}>Excel</Button>
        {maySubmit && <Button onClick={() => setTicking(true)}>{r.submittedAt ? 'Erneut gemeldet' : 'Gemeldet'}</Button>}
        {r.submittedAt && <Badge tone="good">{`gemeldet ${formatDate(r.submittedAt)}`}</Badge>}
        <span className="text-muted">Die Zahlung finden Sie bei der Lohnabrechnung.</span>
      </div>
      {workers.length > 0 && (
        <Card flush title="Gewerbliche Arbeitnehmer">
          <Table rows={workers} rowKey={(x) => x.key} columns={[
            name, { key: 'rate', label: 'Stundenlohn', type: 'money', width: 105, wide: true, value: (x) => x.data.rate }, { key: 'gross', label: 'Bruttolohn', type: 'money', width: 115, value: (x) => x.data.gross, total: true },
            { key: 'hours', label: 'Lohnstunden', type: 'number', width: 110, wide: true, value: (x) => x.data.hours, render: (x) => hours(x.data.hours) }, { key: 'days', label: 'Beschäftigungstage', type: 'number', width: 100, wide: true, value: (x) => x.data.days },
            { key: 'leave', label: 'Urlaub', type: 'number', width: 125, value: (x) => x.data.vacation.days, render: (x) => <>{x.data.vacation.days > 0 && <><div>{plural(x.data.vacation.days, 'Tag', 'Tage')}</div><Money cents={x.data.vacation.pay} className="text-sm text-muted" /></>}{x.data.settled && <div className="text-sm text-muted">{plural(x.data.settled.days, 'Tag', 'Tage')} abgegolten: <Money cents={x.data.settled.paid} /></div>}</> },
            { key: 'lost', label: 'Ausfallstunden', width: 150, wide: true, sortable: false, render: (x) => <span className="text-sm">{[x.data.lost.sick && `krank ohne Lohn ${hours(x.data.lost.sick)}`, x.data.lost.short && `Kug ${hours(x.data.lost.short)}`, x.data.lost.season && `S-Kug ${hours(x.data.lost.season)}`].filter(Boolean).join(', ')}</span> },
            { key: 'contribution', label: 'Beitrag', type: 'money', width: 110, total: true },
          ]} />
        </Card>
      )}
      {clerks.length > 0 && <Card flush title="Angestellte"><Table rows={clerks} rowKey={(x) => x.key} columns={[name, { key: 'contribution', label: `${parts[5201]} und Rente`, type: 'money', width: 220, total: true }]} /></Card>}
      {trainees.length > 0 && <Card flush title="Auszubildende"><Table rows={trainees} rowKey={(x) => x.key} columns={[name, { key: 'gross', label: 'Ausbildungsvergütung', type: 'money', width: 190, value: (x) => x.data.gross, total: true }, { key: 'leave', label: 'Urlaubstage', type: 'number', width: 120, value: (x) => x.data.vacation.days || null }]} />
        {training && <p className="px-4 py-2 text-sm text-muted">Was die Kasse davon erstattet, steht unter „Ausbildung“. Gebucht wird es mit dem Eingang auf der Bank.</p>}</Card>}
      {all.length === 0 && <Card><Empty icon={HardHat} title="Niemand zu melden">Auch ein Monat ohne Lohn wird mit null gemeldet.</Empty></Card>}
      {ticking && <SubmittedDialog title={`Monatsmeldung ${r.fund}`} text={`${formatMonth(r.month)}, eingegeben im Portal der Kasse.`} busy={submit.isPending} onClose={() => setTicking(false)} onSave={(v) => submit.mutate({ clientId: client.id, month: r.month, ...v })} />}
    </>
  )
}

const holidayText: Record<string, string> = {
  bau: 'Für 12 Beschäftigungstage gibt es einen Urlaubstag, schwerbehindert für 10,3. Der Rest des Vorjahres wird zuerst genommen und verfällt am Jahresende, für Ausfallstunden aus Krankheit erst am 31. März danach. Nehmen Mitarbeiter ihn bis dahin, tragen Sie ihn im Vortrag beim Resturlaub ein. Die Erstattung verfällt, wenn sie nicht bis zum 30. September des Folgejahres beantragt ist.',
  geruest: 'Für 12 Beschäftigungstage gibt es einen Urlaubstag, schwerbehindert für 10. Die Urlaubsvergütung sind 14,82 % vom Bruttolohn, schwerbehindert 17,81 %. Der Rest des Vorjahres wird zuerst genommen und verfällt am Jahresende, für Ausfallstunden aus Krankheit erst am 31. März danach. Die Erstattung verfällt am Ende des Folgejahres, nach einem Austritt schon am 15. des zweiten Monats danach.',
  maler: 'Das Konto führt nur Geld: 9,5 %, 10,6 % oder 11,4 % vom Bruttolohn, je nach Urlaubstagen laut Malerkasse. Die Tage folgen daraus mit dem üblichen Lohn eines Tages. Für jede volle Woche Krankheit ohne Lohn und Mutterschutz kommen 38,35 € dazu. Ausgleich für Kurzarbeit, Schlechtwetter, Weiterbildung und Ehrenamt tragen Sie im Vortrag ein. Beim Urlaub kommen 15 % zusätzliches Urlaubsgeld dazu, die Kasse erstattet beides. Ein Rest gilt zwei Jahre.',
}

function Holidays({ year, state, fund }: { year: number; state: string; fund: string }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const [editing, setEditing] = useState<HolidayRow | null>(null)
  const { data } = api.payroll.holidayAccounts.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  const days = (d: number, pay: number) => <><div>{plural(d, 'Tag', 'Tage')}</div><Money cents={pay} className="text-sm text-muted" /></>
  return (
    <>
      {state === 'BY' && <Callout tone="plain" title={bavaria.name}>Sie führt die Konten in Bayern und erstattet die Urlaubsvergütung, mit denselben Sätzen wie SOKA-BAU und nur für ganze Tage. Nach einem Austritt endet die Frist für die Erstattung schon am 15. des zweiten Monats danach.</Callout>}
      <Card flush title={`Urlaubskonten ${year}`} actions={data.length > 0 && <Output size="sm" files={[{ label: 'PDF', href: file(client.id, `building-holiday?year=${year}`) }, { label: 'Excel', href: file(client.id, `building-holiday?year=${year}&format=xlsx`) }]} />}>
        <Table rows={data} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined} empty={<Empty icon={HardHat} title="Keine Urlaubskonten">Sie entstehen für gewerbliche Arbeitnehmer.</Empty>} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div>{r.end && <div className="text-sm text-muted">Austritt {formatDate(r.end)}. Kann der Rest nicht mehr genommen werden, wird er auf Antrag abgegolten, rund <Money cents={r.account.settlement} euro />{state === 'BY' && `. Erstattung bis ${formatDate(refundDue(r.end.slice(0, 7), r.end))} melden`}</div>}{r.sick.map((s) => <div key={s.year} className="text-sm text-muted">Aus Krankheit {s.year}: <Money cents={s.pay} euro /> gültig bis {formatDate(s.until)}</div>)}</> },
          { key: 'last', label: 'Rest Vorjahr', type: 'number', width: 120, value: (r) => r.account.last.days, render: (r) => days(r.account.last.days, r.account.last.pay) },
          { key: 'earned', label: 'Erworben', type: 'number', width: 120, value: (r) => r.account.earned.days, render: (r) => days(r.account.earned.days, r.account.earned.pay) },
          { key: 'taken', label: 'Genommen', type: 'number', width: 120, value: (r) => r.account.taken.days + r.account.lastTaken.days, render: (r) => days(r.account.taken.days + r.account.lastTaken.days, r.account.taken.pay + r.account.lastTaken.pay) },
          { key: 'open', label: 'Offen', type: 'number', width: 120, value: (r) => r.account.open.days + r.account.lastOpen.days, render: (r) => days(r.account.open.days + r.account.lastOpen.days, r.account.open.pay + r.account.lastOpen.pay) },
          { key: 'employmentDays', label: 'Beschäftigungstage', type: 'number', width: 110, wide: true, value: (r) => r.account.employmentDays }, { key: 'minimum', label: 'Darin für Ausfallzeiten', type: 'money', width: 130, wide: true, value: (r) => r.account.minimum },
        ]} />
      </Card>
      <p className="text-sm text-muted">{holidayText[fund]}</p>
      {editing && <CarryForm painter={fund === 'maler'} row={editing} year={year} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Start values from the statement of the fund, when the year began in another program or firm. */
function CarryForm({ row, year, painter, onClose }: { row: HolidayRow; year: number; painter: boolean; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(row.carry ?? { lastDays: row.account.last.days, lastPay: row.account.last.pay, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 })
  const save = api.payroll.saveHolidayCarry.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const count = (key: 'lastDays' | 'days' | 'takenDays', label: string) => <Field label={label}><NumberInput digits={1} value={v[key]} onChange={(n) => setV({ ...v, [key]: n ?? 0 })} /></Field>
  const money = (key: 'lastPay' | 'gross' | 'minimum' | 'takenPay', label: string) => <Field label={label}><MoneyInput value={v[key]} onChange={(n) => setV({ ...v, [key]: n ?? 0 })} /></Field>
  return (
    <Dialog open onClose={onClose} title={`Vortrag ${year}, ${row.name}`} hint="Stand vor dem ersten Monat, der hier abgerechnet ist, laut Arbeitnehmerkontoauszug" footer={<>{row.carry && <Button onClick={() => save.mutate({ clientId: client.id, employeeId: row.id, year, data: null })}>Vortrag löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="holiday" busy={save.isPending}>Speichern</Button></>}>
      <Form id="holiday" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: row.id, year, data: v })}>
        <Fields>
          {!painter && count('lastDays', 'Resturlaub Vorjahr, Tage')}{money('lastPay', painter ? 'Resturlaubsentgelt Vorjahr' : 'Urlaubsvergütung dafür')}
          {count('days', `Beschäftigungstage ${year}`)}{money('gross', `Bruttolohn ${year}`)}
          {count('takenDays', `Genommene Tage aus ${year}`)}{money('takenPay', painter ? 'Gezahltes Urlaubsentgelt dafür' : 'Gezahlte Urlaubsvergütung dafür')}
          {money('minimum', painter ? 'Ausgleichsbeträge für Fehlzeiten' : 'Mindesturlaubsvergütung für Ausfallstunden')}
        </Fields>
      </Form>
    </Dialog>
  )
}
