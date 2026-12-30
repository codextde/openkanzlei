import { Download, FileCode2, FileText, Send } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, Dialog, DropZone, Empty, Field, Form, Menu, Page, Spinner, Stat, Stats, Tabs, TextArea, toast } from '../../kit/index.ts'
import { EbilanzForm } from './EbilanzForm.tsx'
import { Mapping, Tree } from './EbilanzTree.tsx'
import { PartnerRecords } from './EbilanzPartners.tsx'
import { Hint, useYear } from './parts.tsx'

export type EbilanzData = Out<'closing', 'ebilanz'>
type Tab = 'check' | 'mapping' | 'tree' | 'form' | 'partners'
export const states: Record<string, { label: string; tone: 'plain' | 'accent' | 'good' | 'bad' | 'warn' }> = {
  draft: { label: 'vorbereitet', tone: 'accent' }, checked: { label: 'geprüft', tone: 'accent' }, approved: { label: 'freigegeben', tone: 'good' }, sent: { label: 'gesendet', tone: 'good' }, accepted: { label: 'angenommen', tone: 'good' }, manual: { label: 'von Hand übermittelt', tone: 'good' }, failed: { label: 'zurückgewiesen', tone: 'bad' },
}

/** Annual accounts for the tax office (§ 5b EStG). */
export default function Ebilanz() {
  const { key, year, books, mayWork } = useYear()
  const [tab, setTab] = useState<Tab>('check')
  const [asking, setAsking] = useState(false)
  const { data, error } = api.closing.ebilanz.use(books ? key : false)
  const file = api.closing.fileEbilanz.useMutation({ success: 'Liegt jetzt bei den Übermittlungen' })
  if (!books) return <Page title="E-Bilanz"><Empty title="Nur bei Bilanzierung" action={<Button href="/euer">Einnahmenüberschuss</Button>}>Dieser Mandant gibt statt einer E-Bilanz die Anlage EÜR mit der Steuererklärung ab.</Empty></Page>
  if (error) return <Page title="E-Bilanz"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  if (!data.report) return <Page title={`E-Bilanz ${year.name}`}><LoadTaxonomy data={data} /></Page>
  const { report, filing, approval } = data
  const errors = report.findings.filter((f) => f.level === 'error')
  const state = filing && states[filing.status]
  const sent = filing && ['sent', 'accepted', 'manual'].includes(filing.status)
  const base = `closing/${key.clientId}/${key.fiscalYearId}`
  const hand = async () => {
    if (!data.choices.final && !(await confirm({ title: 'Als vorläufig übergeben?', text: 'Der Bericht ist als vorläufig gekennzeichnet. Nur ein endgültiger Bericht erfüllt die Abgabepflicht. Umstellen lässt sich das unter Angaben.', action: 'Trotzdem übergeben' }))) return
    file.mutate(key)
  }
  return (
    <Page title={<>E-Bilanz {year.name} {state && <Badge tone={state.tone}>{state.label}</Badge>}</>} hint={`Taxonomie ${data.version}, ${data.options.standards[report.standard]}`}
      actions={<>
        <Menu trigger={(p) => <Button icon={Download} {...p}>Herunterladen</Button>} items={[{ label: 'Lesefassung (PDF)', icon: FileText, href: fileUrl(`${base}/ebilanz.pdf`) }, { label: 'XBRL-Datei', icon: FileCode2, href: fileUrl(`${base}/ebilanz.xbrl`) }]} />
        {mayWork && !sent && <Button disabled={errors.length > 0} onClick={() => setAsking(true)}>Zur Freigabe</Button>}
        {sent || filing ? <Button look={sent ? 'plain' : 'primary'} href="/uebermittlungen">Zur Übermittlung</Button> : mayWork && <Button look="primary" icon={Send} disabled={errors.length > 0} busy={file.isPending} onClick={() => void hand()}>An ELSTER übergeben</Button>}
      </>}>
      <Stats>
        <Stat label="Bilanzsumme" value={formatEuro(report.total)} /><Stat label="Jahresergebnis" value={formatEuro(report.profit)} />
        <Stat label="Positionen" value={report.count} delta={report.nil ? `${report.nil} Pflichtfelder ohne Wert` : undefined} />
        <Stat label="Prüfung" value={errors.length ? `${errors.length} Fehler` : 'ohne Fehler'} tone={errors.length ? 'bad' : 'good'} delta={approval ? { open: 'liegt beim Mandanten', approved: `freigegeben von ${approval.answeredBy}`, rejected: 'nicht freigegeben', withdrawn: undefined }[approval.status] : undefined} />
      </Stats>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'check', label: 'Prüfung', count: report.findings.length }, { value: 'mapping', label: 'Zuordnung' }, { value: 'tree', label: 'Vorschau' }, { value: 'form', label: 'Angaben' }, ...(report.partnerBalances ? [{ value: 'partners' as const, label: 'Sonderbilanzen', count: report.partnerBalances }] : [])]} />
      {tab === 'check' && <Findings data={data} onTab={setTab} />}
      {tab === 'mapping' && <Mapping data={data} />}
      {tab === 'tree' && <Tree />}
      {tab === 'form' && <EbilanzForm data={data} />}
      {tab === 'partners' && <PartnerRecords final={data.choices.final} />}
      {asking && <Ask onClose={() => setAsking(false)} />}
    </Page>
  )
}

function Findings({ data, onTab }: { data: EbilanzData; onTab: (tab: Tab) => void }) {
  const { findings } = data.report!
  return (
    <>
      {findings.length === 0 && <Callout tone="good" title="Alles in Ordnung">Summen, Pflichtfelder und Kontennachweis passen zusammen.</Callout>}
      {findings.map((f) => (
        <Callout key={f.text} tone={f.level === 'error' ? 'bad' : 'accent'}
          actions={f.field === 'partners' ? <Button size="sm" href="/gesellschafter">Gesellschafter</Button> : f.field && ['name', 'taxNumber', 'taxOffice', 'street', 'zip', 'city'].includes(f.field) ? <Button size="sm" href="/stammdaten">Stammdaten</Button> : f.field ? <Button size="sm" onClick={() => onTab('form')}>Angaben</Button> : f.accounts?.length ? <Button size="sm" onClick={() => onTab('mapping')}>Zuordnung</Button> : undefined}>
          {f.text}{f.accounts?.length ? <span className="text-muted"> Konten {f.accounts.slice(0, 8).join(', ')}{f.accounts.length > 8 ? ' …' : ''}</span> : null}
        </Callout>
      ))}
      <Hint>Geprüft werden Summen, Pflichtfelder, zulässige Positionen, Kontennachweis und Stammdaten. Die amtliche Prüfung mit ERiC folgt bei der Übermittlung. Die Gewinn- und Verlustrechnung geht immer nach dem Gesamtkostenverfahren an das Finanzamt. Der Anlagenspiegel ist als Teil der E-Bilanz erst für Wirtschaftsjahre nach dem 31.12.2027 Pflicht und ist noch nicht enthalten.</Hint>
    </>
  )
}

/** The positions belong to XBRL Deutschland and are not part of the program, so everybody loads them once from the tax administration. */
function LoadTaxonomy({ data }: { data: EbilanzData }) {
  const { client, mayWork } = useYear()
  const load = api.closing.loadTaxonomy.useMutation({ success: 'Taxonomie geladen' })
  const [busy, setBusy] = useState(false)
  const release = data.taxonomies.find((t) => t.version === data.version)!
  const take = async (files: File[]) => {
    setBusy(true)
    await upload(`closing/${client.id}/taxonomy/${data.version}`, files.slice(0, 1)).then(() => toast('Taxonomie geladen'), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Card title={`Taxonomie ${data.version} laden`} className="max-w-[720px]">
      <div className="grid gap-4">
        <p>Die E-Bilanz folgt einem amtlichen Verzeichnis der Bilanzposten, der Taxonomie. Es gehört dem Verein XBRL Deutschland e.V. und darf nicht mit OpenKanzlei verteilt werden. Sie laden es einmal für die ganze Kanzlei direkt von esteuer.de. Vor der Übernahme wird geprüft, ob es das unveränderte amtliche Paket vom {formatDate(release.date)} ist.</p>
        {mayWork ? <>
          <div><Button look="primary" icon={Download} busy={load.isPending} onClick={() => load.mutate({ clientId: client.id, version: data.version })}>Taxonomie laden</Button></div>
          <div className="grid gap-2"><p className="text-sm text-muted">Ohne Zugang zum Internet: das <a className="text-accent" href={release.url} target="_blank" rel="noreferrer">ZIP von esteuer.de</a> an einem anderen Rechner laden und hier ablegen.</p><DropZone compact multiple={false} accept=".zip" busy={busy} onFiles={(files) => void take(files)}>ZIP ablegen</DropZone></div>
        </> : <p className="text-muted">Zum Laden braucht man Schreibrechte für den Jahresabschluss.</p>}
      </div>
    </Card>
  )
}

function Ask({ onClose }: { onClose: () => void }) {
  const { key } = useYear()
  const [message, setMessage] = useState('')
  const ask = api.closing.askEbilanz.useMutation({ success: 'Liegt jetzt im Portal des Mandanten', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="E-Bilanz zur Freigabe vorlegen" hint="Der Mandant bekommt die Lesefassung als PDF (§ 87d Abs. 3 AO)." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="askEbilanz" busy={ask.isPending}>Vorlegen</Button></>}>
      <Form id="askEbilanz" onSubmit={() => ask.mutate({ ...key, message: message || null })}><Field label="Nachricht" hint="Leer: die wichtigsten Zahlen."><TextArea rows={4} value={message} onChange={setMessage} /></Field></Form>
    </Dialog>
  )
}
