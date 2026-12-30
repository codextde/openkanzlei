import { AlertTriangle, CircleX, Download, FileText, Table2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Empty, Menu, Page, Spacer, Spinner, Stat, Stats, Tabs, Toolbar } from '../../kit/index.ts'
import { EurAnnex, type EurData, PartnerAnnexes } from './EurAnnex.tsx'
import { AskDialog, FiledDialog, HeadDialog } from './EurDialogs.tsx'
import { EurInterest } from './EurInterest.tsx'
import { useYear } from './parts.tsx'

/** Annex EÜR with its annexes, laid out like the official form. Sole traders and partnerships with a balance sheet need only the interest calculation. */
export default function EurFiling() {
  const { key, year, books } = useYear()
  const { data, error } = api.closing.eurReturn.use(books ? false : key)
  if (books) return <InterestOnly name={year.name} />
  if (error) return <Page title="Anlage EÜR"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  return <Return data={data} />
}

function InterestOnly({ name }: { name: string }) {
  const { key } = useYear()
  const { data, error } = api.closing.overdrawnInterest.use(key)
  if (error) return <Page title="Schuldzinsen"><Empty title={error.message} /></Page>
  if (data === undefined) return <Spinner />
  if (data === null) return <Page title="Anlage EÜR"><Empty title="Nur bei Einnahmenüberschussrechnung" action={<Button href="/e-bilanz">E-Bilanz</Button>}>Dieser Mandant bilanziert und gibt statt der Anlage EÜR eine E-Bilanz ab.</Empty></Page>
  return (
    <Page title={`Schuldzinsen ${name}`} hint="Überentnahmen nach § 4 Abs. 4a EStG. Die Anlage EÜR entfällt, weil der Mandant bilanziert.">
      <Stats><Stat label="Übrige Schuldzinsen" value={formatEuro(data.open)} /><Stat label="Nicht abziehbar" value={formatEuro(data.added)} tone={data.added ? 'warn' : 'plain'} delta={data.added ? 'wird dem Gewinn hinzugerechnet' : 'alles abziehbar'} /></Stats>
      <EurInterest />
    </Page>
  )
}

function Return({ data }: { data: EurData }) {
  const { key, may, mayWork } = useYear()
  const mayFile = useCan('abschluss:commit')
  const [tab, setTab] = useState('euer')
  const [everything, setEverything] = useState(false)
  const [dialog, setDialog] = useState<'filed' | 'ask' | 'head' | null>(null)
  const { filing, findings, approval } = data
  const errors = findings.filter((f) => f.level === 'error').length
  const filed = filing !== null && ['accepted', 'manual'].includes(filing.status)
  const annex = (id: string) => data.annexes.find((a) => a.id === id)
  const official = (id: string) => { const a = annex(id); return a && <EurAnnex annex={a} everything={everything} /> }
  const partners = new Map(data.annexes.flatMap((a) => (a.person ? [[a.person.id, a.person.name] as const] : [])))
  // An annex more is an entry more here.
  const tabs: { value: string; label: string; show: boolean; body: () => ReactNode }[] = [
    { value: 'euer', label: 'Anlage EÜR', show: true, body: () => official('euer') },
    { value: 'aveuer', label: 'AVEÜR', show: true, body: () => official('aveuer') },
    ...[...partners].map(([id, name]) => ({ value: `partner:${id}`, label: name, show: true, body: () => <PartnerAnnexes key={id} annexes={data.annexes.filter((a) => a.person?.id === id)} everything={everything} /> })),
    { value: 'sz', label: annex('sz') ? 'Schuldzinsen (SZ)' : 'Schuldzinsen', show: data.interest, body: () => <><EurInterest form={Boolean(annex('sz'))} />{official('sz')}</> },
  ]
  const shown = tabs.filter((t) => t.show)
  const file = (name: string) => fileUrl(`closing/${key.clientId}/${key.fiscalYearId}/${name}`)
  return (
    <Page title={<>Anlage EÜR {data.year} {filed && <Badge tone={filing.changed ? 'warn' : 'good'}>{filing.changed ? 'seit der Abgabe geändert' : 'abgegeben'}</Badge>}</>} hint={`Zeilen des amtlichen Vordrucks ${data.formYear}`}
      actions={<>
        <Button href="/euer">Einnahmenüberschuss</Button>
        <Menu trigger={(p) => <Button icon={Download} {...p}>Herunterladen</Button>} items={[{ label: 'Ganze Erklärung (PDF)', icon: FileText, href: file('euer.pdf') }, { label: 'Eingabehilfe (CSV)', icon: Table2, href: file('euer.csv') }]} />
        {mayWork && !filed && <Button disabled={errors > 0} onClick={() => setDialog('ask')}>Zur Freigabe</Button>}
        {filed && !filing.changed ? <Button href="/uebermittlungen">Zur Übermittlung</Button> : mayFile && <Button look="primary" disabled={errors > 0} onClick={() => setDialog('filed')}>{filed ? 'Berichtigung eintragen' : 'Als abgegeben eintragen'}</Button>}
      </>}>
      <Stats>
        <Stat label="Betriebseinnahmen" value={formatEuro(data.income)} /><Stat label="Betriebsausgaben" value={formatEuro(data.expenses)} />
        <Stat label={data.taxable < 0 ? 'Steuerlicher Verlust' : 'Steuerpflichtiger Gewinn'} value={formatEuro(data.taxable)} delta={data.taxable === data.profit ? undefined : `${formatEuro(data.taxable - data.profit)} Korrekturen`} />
        <Stat label="Prüfung" value={errors ? `${errors} Fehler` : findings.length ? `${findings.length} ${findings.length === 1 ? 'Hinweis' : 'Hinweise'}` : 'ohne Befund'} tone={errors ? 'bad' : 'plain'} delta={approval ? { open: 'liegt beim Mandanten', approved: `freigegeben von ${approval.answeredBy}`, rejected: `nicht freigegeben${approval.comment ? `: ${approval.comment}` : ''}`, withdrawn: undefined }[approval.status] : filed && !filing.changed && findings.length ? 'bei der Abgabe bestätigt' : undefined} />
      </Stats>
      {filed ? (
        <Callout tone={filing.changed ? 'warn' : 'good'} title={`Von Hand abgegeben am ${formatDate(filing.sentAt?.slice(0, 10))}`}>
          {filing.ticket && <>Transferticket {filing.ticket}. </>}{filing.changed ? 'Danach haben sich Zahlen geändert. Bitte prüfen Sie, ob eine Berichtigung nötig ist (§ 153 AO).' : 'Die Zahlen sind noch so, wie sie abgegeben wurden.'}
        </Callout>
      ) : (
        <Callout title="Wird von Hand in Mein ELSTER eingetragen">Die Feldnummern für die direkte Übermittlung gibt die Finanzverwaltung nur an registrierte Hersteller. Übertragen Sie die Werte Zeile für Zeile. Der Knopf am Ende der Zeile kopiert den Eintrag.</Callout>
      )}
      {findings.length > 0 && !(filed && !filing.changed) && <Findings findings={findings} />}
      <Tabs value={tab} onChange={setTab} items={shown.map(({ value, label }) => ({ value, label }))} />
      <Toolbar>{tab === 'euer' && may && <Button size="sm" onClick={() => setDialog('head')}>Angaben zum Betrieb</Button>}<Spacer /><Checkbox label="Alle Zeilen zeigen" checked={everything} onChange={setEverything} /></Toolbar>
      {shown.find((t) => t.value === tab)?.body()}
      {dialog === 'filed' && <FiledDialog data={data} onClose={() => setDialog(null)} />}
      {dialog === 'ask' && <AskDialog data={data} onClose={() => setDialog(null)} />}
      {dialog === 'head' && <HeadDialog data={data} onClose={() => setDialog(null)} />}
    </Page>
  )
}

const Findings = ({ findings }: { findings: EurData['findings'] }) => (
  <Card title="Prüfung">
    <ul className="grid gap-2">
      {findings.map((f) => (
        <li key={f.text} className="flex items-start gap-2.5">
          {f.level === 'error' ? <CircleX size={17} className="text-bad shrink-0 mt-0.5" /> : <AlertTriangle size={17} className="text-warn shrink-0 mt-0.5" />}
          <span className="min-w-0 flex-1">{f.text}</span>
          {f.href && <Button size="sm" look="quiet" className="-my-1" href={f.href}>Öffnen</Button>}
        </li>
      ))}
    </ul>
  </Card>
)
