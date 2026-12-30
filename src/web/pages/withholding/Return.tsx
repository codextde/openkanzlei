import { useState } from 'react'
import { ChevronLeft, FileDown, FileSpreadsheet, MoreHorizontal } from 'lucide-react'
import { useParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Form, Menu, Page, Spinner, Split, Stat, Stats, TextInput } from '../../kit/index.ts'
import { StateBadge } from './List.tsx'

type Data = Out<'withholding', 'period'>

/** One return in the order of the official form, to be typed over or uploaded there. */
export default function Return() {
  const client = useClient()
  const key = useParams<{ id: string }>().id
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('steuern:commit') && staff
  const mayWrite = useCan('steuern:write') && staff
  const { data, error } = api.withholding.period.use({ clientId: client.id, key })
  const [dialog, setDialog] = useState<'file' | 'pay' | null>(null)
  const reopen = api.withholding.reopenReturn.useMutation({ success: 'Zur Berichtigung geöffnet' })
  const heading = { foreign: 'Steuerabzug § 50a', order: 'Angeordneter Steuerabzug', builder: 'Bauabzugsteuer' }
  const back = `/weitere-steuern?ansicht=steuerabzug${key.startsWith('bau') ? '&bereich=builder' : ''}`
  if (error) return <Page title="Anmeldung"><Card><Empty title={error.message} action={<Button href={back}>Zum Steuerabzug</Button>} /></Card></Page>
  if (!data) return <Spinner />
  const foreign = data.kind === 'foreign'
  const url = (file: string) => fileUrl(`withholding/${client.id}/returns/${data.key}/${file}`)
  const correct = async () => (await confirm({ title: 'Zur Berichtigung öffnen?', text: 'Danach lassen sich Zahlungen und Bescheinigungen dieses Zeitraums ändern. Die berichtigte Anmeldung geben Sie noch einmal ab.', action: 'Öffnen' })) && reopen.mutate({ clientId: client.id, key: data.key })
  return (
    <Page title={<span className="flex items-center gap-1"><Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zum Steuerabzug" href={back} />{heading[data.kind]}, {data.title}</span>} hint={<StateBadge row={data} />}
      actions={
        <>
          <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
            { label: 'Eingabehilfe als Tabelle (CSV)', icon: FileSpreadsheet, href: url('entry-aid.csv') },
            data.state === 'filed' && mayWrite && { label: data.filed?.paidOn ? 'Zahlung ändern' : 'Zahlung eintragen', onSelect: () => setDialog('pay') },
            data.state === 'filed' && mayFile && { label: 'Berichtigen', onSelect: () => void correct() },
          ]} />
          <Button icon={FileDown} href={url('entry-aid.pdf')}>Eingabehilfe</Button>
          {mayFile && data.state !== 'filed' && <Button look="primary" onClick={() => setDialog('file')}>Als angemeldet eintragen</Button>}
        </>
      }>
      <Stats>
        <Stat label="Zu zahlen" value={formatEuro(data.tax + data.soli)} delta={data.soli > 0 ? `davon ${formatEuro(data.soli)} SolZ` : undefined} />
        <Stat label="Fällig" value={formatDate(data.due)} delta="Anmeldung und Zahlung" />
        <Stat label={data.kind === 'builder' ? 'Gegenleistung' : 'Vergütungen'} value={formatEuro(data.base)} delta={data.count === 1 ? 'eine Zahlung' : `${data.count} Zahlungen`} />
      </Stats>
      {data.gaps.length > 0 && data.state !== 'filed' && <Callout tone="warn" title="Das fehlt für das Formular"><ul className="list-disc pl-4">{data.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout>}
      <Split side={<Side data={data} importUrl={foreign ? url('bzst.csv') : null} />}>
        {data.sections.map((s) => <Card key={s.title} title={s.title}><Facts items={s.rows} /></Card>)}
        {data.sections.length === 0 && <Card><Empty title="Keine Zahlungen mehr in diesem Zeitraum">Die eingetragene Anmeldung berichtigen Sie im Portal auf null Euro.</Empty></Card>}
      </Split>
      {dialog && <FileDialog data={data} pay={dialog === 'pay'} onClose={() => setDialog(null)} />}
    </Page>
  )
}

function Side({ data, importUrl }: { data: Data; importUrl: string | null }) {
  const client = useClient()
  const foreign = data.kind !== 'builder'
  const letters = data.lines.filter((l) => l.kept && l.tax > 0 && (!foreign || l.paidTax))
  return (
    <>
      <Card title="Abgabe">
        <div className="grid gap-3">
          <p className="text-muted">{data.noSending}</p>
          {importUrl && <div><Button icon={FileSpreadsheet} href={importUrl}>Importdatei für das BZSt-Portal</Button><p className="mt-2 text-sm text-muted">Aufgebaut nach der Vorlage des BZSt, Version 1.0 vom 06.11.2026. Im Portal selbst ist sie noch nicht erprobt. Das Portal prüft sie beim Hochladen und nennt Fehler.</p></div>}
        </div>
      </Card>
      <Card title="Zahlung">
        {data.pay ? <Facts items={[['Empfänger', data.pay.name], ['IBAN', data.pay.iban], ['BIC', data.pay.bic], ['Verwendungszweck', 'Kassenzeichen des BZSt'], ['Betrag', formatEuro(data.tax + data.soli)]]} /> : <p className="text-muted">{data.kind === 'order' ? `${formatEuro(data.tax + data.soli)} an das Finanzamt der Anordnung, mit der Steuernummer des Empfängers als Verwendungszweck.` : `${formatEuro(data.tax)} an das Finanzamt des Bauunternehmens, mit dessen Steuernummer und „Bauabzugsteuer“ als Verwendungszweck.`}</p>}
      </Card>
      {letters.length > 0 && (
        <Card title={foreign ? 'Steuerbescheinigungen' : 'Abrechnung an das Unternehmen'}>
          <ul className="grid gap-1.5">{letters.map((l) => <li key={l.id} className="flex justify-between gap-3"><a className="text-accent" href={fileUrl(`withholding/${client.id}/payments/${l.id}/certificate.pdf`)} target="_blank" rel="noreferrer">{foreign ? l.party : l.description}</a><span className="text-muted">{formatDate(l.paidOn)}</span></li>)}</ul>
          {foreign && <p className="mt-3 text-sm text-muted">Sie enthalten die Angaben nach § 50a Abs. 5 Satz 7 EStG. Verlangt der Empfänger das amtliche Muster, übertragen Sie die Werte in den Vordruck des BZSt.</p>}
        </Card>
      )}
      {data.filed && <Card title="Eingetragen"><Facts items={[['Angemeldet am', formatDate(data.filed.filedAt)], ['Transferticket', data.filed.ticket], ['Gezahlt am', formatDate(data.filed.paidOn)], ['Betrag', formatEuro(data.filed.tax + data.filed.soli)], ['Berichtigungen', data.filed.version > 1 ? String(data.filed.version - 1) : null]]} /></Card>}
    </>
  )
}

function FileDialog({ data, pay, onClose }: { data: Data; pay: boolean; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const [paidOn, setPaidOn] = useState<string | null>(data.filed?.paidOn ?? null)
  const file = api.withholding.fileReturn.useMutation({ success: 'Anmeldung eingetragen', onSuccess: onClose })
  const settle = api.withholding.payReturn.useMutation({ success: 'Zahlung eingetragen', onSuccess: onClose })
  const submit = () => (pay ? settle.mutate({ clientId: client.id, key: data.key, paidOn }) : date && file.mutate({ clientId: client.id, key: data.key, date, ticket: ticket || null, paidOn }))
  return (
    <Dialog open size="sm" onClose={onClose} title={pay ? 'Zahlung an das Amt' : 'Anmeldung eintragen'} hint={pay ? undefined : 'Damit ist die Frist erledigt und der Zeitraum gesperrt.'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="filing" busy={file.isPending || settle.isPending}>Eintragen</Button></>}>
      <Form id="filing" className="grid gap-4" onSubmit={submit}>
        {!pay && <Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field>}
        {!pay && <Field label="Transferticket"><TextInput value={ticket} onChange={setTicket} /></Field>}
        <Field label="Gezahlt am" hint={data.kind !== 'builder' ? 'Erst danach lässt sich die Steuer bescheinigen.' : undefined}><DateInput value={paidOn} onChange={setPaidOn} /></Field>
      </Form>
    </Dialog>
  )
}
