import { Ruler } from 'lucide-react'
import { useState } from 'react'
import { publicityCoverage } from '~/core/closing/publicity.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { Badge, Button, Callout, Card, Empty, Money, Page, Progress, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { Lead } from './Lead.tsx'
import { ClosedBadge, useYear } from './parts.tsx'
import { Points } from './Points.tsx'
import { PublicityDialog, publicityNews } from './PublicityDialog.tsx'
import { SizeDialog, sizes } from './SizeDialog.tsx'
import { Steps } from './Steps.tsx'

type Tab = 'steps' | 'lead' | 'points' | 'changes'

/** One screen per year: what is to do, what the figures say, what is still open. */
export default function Workbench() {
  const { client, key, year, books, open } = useYear()
  const [tab, setTab] = useState<Tab>('steps')
  const [size, setSize] = useState(false)
  const [publicity, setPublicity] = useState(false)
  const { data, error } = api.closing.overview.use(key)
  if (error) return <Page title="Jahresabschluss"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const { progress } = data
  const openPoints = data.points.filter((p) => p.status === 'open').length
  const items: { value: Tab; label: string; count?: number }[] = [
    { value: 'steps', label: 'Schritte', count: progress.total - progress.done }, ...(books ? [{ value: 'lead' as const, label: 'Bilanzposten' }] : []), { value: 'points', label: 'Offene Punkte', count: openPoints },
    ...(data.versions.length && books ? [{ value: 'changes' as const, label: 'Änderungen', count: data.changes }] : []),
  ]
  return (
    <Page title={<>{books ? 'Jahresabschluss' : 'Gewinnermittlung'} {year.name} {!open && <ClosedBadge />}</>} hint={!open ? undefined : data.due ? `Aufzustellen bis ${formatDate(data.due)}` : data.inTime ? 'Ohne festen Tag, im ordnungsmäßigen Geschäftsgang aufzustellen (§ 243 Abs. 3 HGB)' : undefined}
      actions={<>
        {data.size && <Button icon={Ruler} onClick={() => setSize(true)}>Größenklasse</Button>}
        {books && publicityCoverage(client.legalForm).kind !== 'never' && <Button icon={Ruler} onClick={() => setPublicity(true)}>Publizitätsgesetz</Button>}
        <Button href="/abschluss/buchungen">Abschlussbuchungen</Button>
        <Button look="primary" href="/abschluss/bericht">{books ? 'Bericht und Anhang' : 'Bericht'}</Button>
      </>}>
      {data.opening === 'none' && <Callout tone="warn" title="Eröffnungsbilanz fehlt" actions={<Button size="sm" href="/abschluss/salden">Salden vortragen</Button>}>Ohne die Salden des Vorjahres stimmt die Bilanz nicht.</Callout>}
      {data.publicity !== 'none' && <Callout tone={publicityNews[data.publicity].tone} title={publicityNews[data.publicity].title} actions={<Button size="sm" onClick={() => setPublicity(true)}>Ansehen</Button>}>{publicityNews[data.publicity].text}</Callout>}
      {data.unassigned.length > 0 && <Callout tone="warn" title="Konten ohne Bilanzposten">{data.unassigned.map((a) => `${a.nr} ${a.name}`).join(', ')}. Bitte im Kontenplan einen Posten zuordnen.</Callout>}
      <Stats>
        <Stat label="Arbeitsstand" value={`${progress.done} von ${progress.total}`} delta={<span className="grid gap-1 mt-1.5"><Progress value={progress.total ? progress.done / progress.total : 0} tone="good" /></span>} />
        {books && <Stat label="Bilanzsumme" value={<Money cents={data.total} euro />} delta={data.difference ? `Differenz ${formatEuro(data.difference)}` : 'geht auf'} tone={data.difference ? 'bad' : 'plain'} />}
        <Stat label={data.profit < 0 ? 'Fehlbetrag' : 'Ergebnis'} value={<Money cents={data.profit} euro />} delta={data.previousProfit ? `Vorjahr ${formatEuro(data.previousProfit)}` : undefined} />
        {data.size ? <Stat label="Größenklasse" value={<span className="text-base">{sizes[data.size.size]}</span>} delta={data.size.input.chosen ? 'freiwillig gewählt' : 'nach §§ 267, 267a HGB'} />
          : <Stat label="Freigabe" value={<span className="text-base">{data.approval?.status === 'approved' ? 'erteilt' : data.approval?.status === 'open' ? 'angefragt' : 'offen'}</span>} />}
      </Stats>
      <Tabs value={tab} onChange={setTab} items={items} />
      {tab === 'steps' && <Steps data={data} onLead={() => setTab('lead')} />}
      {tab === 'lead' && <Lead staff={data.staff} />}
      {tab === 'points' && <Points points={data.points} staff={data.staff} position={null} />}
      {tab === 'changes' && <Changes />}
      {publicity && <PublicityDialog onClose={() => setPublicity(false)} />}
      {size && data.size && <SizeDialog view={data.size} onClose={() => setSize(false)} />}
    </Page>
  )
}

/** What moved after the last version was printed. */
function Changes() {
  const { key } = useYear()
  const { data } = api.closing.changes.use(key)
  if (!data) return <Spinner />
  return (
    <Card flush title={data.since ? <>Konten seit der Fassung {data.since.version} <Badge>{formatDate(data.since.at.slice(0, 10))}</Badge></> : undefined}>
      <Table rows={data.rows} rowKey={(r) => r.nr + r.position} empty={<Empty title="Nichts hat sich geändert">Die letzte Fassung entspricht den Büchern.</Empty>} columns={[
        { key: 'nr', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung' }, { key: 'label', label: 'Posten', wide: true },
        { key: 'before', label: 'Fassung', type: 'money', width: 130 }, { key: 'now', label: 'Jetzt', type: 'money', width: 130 }, { key: 'difference', label: 'Änderung', type: 'money', width: 130, value: (r) => r.now - r.before },
      ]} />
    </Card>
  )
}
