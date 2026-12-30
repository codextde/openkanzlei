import { useState } from 'react'
import { Archive, ArchiveRestore, Pencil } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatIban } from '~/core/checks.ts'
import { api } from '../../api.ts'
import { type ClientInfo, useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, Facts, Page, Tabs } from '../../kit/index.ts'
import { ClientAccess } from './ClientAccess.tsx'
import { ClientHistory } from './ClientHistory.tsx'
import { ExportButtons } from './ExportButtons.tsx'
import { FiscalYears } from './FiscalYears.tsx'
import { charts, inRegister, legalForms, paysTradeTax, profitMethods, vatMethods, vatPeriods } from './legal.ts'
import { MasterForm, type Section } from './MasterForm.tsx'

type Tab = 'data' | 'years' | 'access' | 'history' | 'export'

export default function MasterData() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('stammdaten:write') && staff
  const [tab, setTab] = useState<Tab>('data')
  const [edit, setEdit] = useState<Section | null>(null)
  const items = [{ value: 'data', label: 'Angaben' }, { value: 'years', label: 'Wirtschaftsjahre' }, ...(staff ? [{ value: 'access', label: 'Zugriff' }, { value: 'history', label: 'Verlauf' }] : []), { value: 'export', label: staff ? 'Datenauszug und Archiv' : 'Datenauszug' }] as { value: Tab; label: string }[]
  const button = (section: Section) => mayWrite && <Button size="sm" look="quiet" icon={Pencil} onClick={() => setEdit(section)}>Bearbeiten</Button>
  return (
    <Page title="Stammdaten" hint={client.archived ? 'Dieser Mandant ist archiviert.' : undefined}>
      <Tabs value={tab} onChange={setTab} items={items} />
      {tab === 'data' && <Overview client={client} button={button} staff={staff} />}
      {tab === 'years' && <FiscalYears />}
      {tab === 'access' && <ClientAccess />}
      {tab === 'history' && <ClientHistory />}
      {tab === 'export' && <ExportTab mayWrite={mayWrite} staff={staff} />}
      {edit && <MasterForm section={edit} onClose={() => setEdit(null)} />}
    </Page>
  )
}

function Overview({ client: c, button, staff }: { client: ClientInfo; button: (section: Section) => React.ReactNode; staff: boolean }) {
  const offices = api.clients.taxOffices.use()
  const office = offices.data?.offices.find((o) => o.nr === c.taxOffice)
  const missing = [!c.street && 'Anschrift', c.legalForm !== 'privat' && !c.taxNumber && 'Steuernummer', !c.taxOffice && 'Finanzamt', !c.email && 'E-Mail', paysTradeTax(c.legalForm) && !c.tradeTaxRate && 'Hebesatz'].filter(Boolean)
  return (
    <>
      {staff && missing.length > 0 && <Callout tone="warn">Für Erklärungen und Briefe fehlt noch: {missing.join(', ')}.</Callout>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Unternehmen" actions={button('company')}>
          <Facts items={[['Nummer', c.number], ['Name', c.name], ['Rechtsform', legalForms[c.legalForm]], ['Branche', c.industry], ['Ansprechperson', c.contact], ['Anschrift', [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['E-Mail', c.email], ['Telefon', c.phone]]} />
        </Card>
        <Card title="Steuern" actions={button('tax')}>
          <Facts items={[
            ['Steuernummer', c.taxNumber], ['Finanzamt', office ? `${office.name} (${office.nr})` : c.taxOffice], ['Identifikationsnummer', c.taxId], ['USt-IdNr.', c.vatId], ['Umsatzsteuer', vatMethods[c.vatMethod]],
            ['Voranmeldung', c.vatMethod !== 'none' && `${vatPeriods[c.vatPeriod]}${c.vatExtension ? ', mit Dauerfrist' : ''}`], ['Hebesatz', c.tradeTaxRate && `${c.tradeTaxRate} %`],
          ].map(([k, v]) => [k, v || null] as [string, React.ReactNode])} />
        </Card>
        <Card title="Buchführung" actions={button('books')}>
          <Facts items={[['Gewinnermittlung', profitMethods[c.profitMethod]], ['Kontenrahmen', charts[c.chart]], ['Stellen der Sachkonten', c.accountLength], ['Erstes Jahr hier', formatDate(c.fiscalYearStart)]]} />
        </Card>
        <Card title="Bank und Register" actions={button('bank')}>
          <Facts items={[['Bank', c.bankName], ['IBAN', c.iban && formatIban(c.iban)], ['BIC', c.bic], ['Gläubiger-ID', c.creditorId], ...(inRegister(c.legalForm) ? [['Registergericht', c.registerCourt], ['Registernummer', c.registerNumber]] as [string, string | null][] : [])]} />
          {!c.iban && <p className="text-muted">Noch keine Bankverbindung.</p>}
        </Card>
        {staff && (
          <Card title="Mandat" actions={button('mandate')} className="lg:col-span-2">
            <Facts items={[['Mandant seit', formatDate(c.since)], ['Mandat bis', formatDate(c.until)]]} />
            {c.notes ? <p className="mt-3 whitespace-pre-wrap">{c.notes}</p> : <p className="mt-2 text-muted">Keine Notizen. Notizen sieht nur die Kanzlei.</p>}
          </Card>
        )}
      </div>
    </>
  )
}

function ExportTab({ mayWrite, staff }: { mayWrite: boolean; staff: boolean }) {
  const client = useClient()
  const archive = api.clients.archive.useMutation({ success: client.archived ? 'Wieder aktiv' : 'Archiviert' })
  return (
    <div className="grid gap-4 max-w-[860px]">
      <Card title="Datenauszug">
        <p className="mb-3 max-w-[70ch]">{staff ? 'Alles, was zu diesem Mandanten gespeichert ist, in offenen Formaten: Tabellen als CSV, Belege im Original. Der Auszug enthält auch Internes der Kanzlei, etwa Notizen, Zeiten und Arbeitspapiere. Zur Weitergabe lädt der Mandant seinen eigenen Auszug im Portal herunter, darin fehlt das.' : 'Ihre Daten gehören Ihnen. Hier laden Sie jederzeit alles herunter, was Sie sehen dürfen: Buchungen, Belege und Auswertungen als Tabellen und Dateien, die jedes Programm lesen kann. Wechseln Sie die Kanzlei, liest eine Kanzlei mit OpenKanzlei den Auszug direkt ein.'}</p>
        <ExportButtons clientId={client.id} />
      </Card>
      {mayWrite && (
        <Card title={client.archived ? 'Zurückholen' : 'Archivieren'}>
          <p className="mb-3 max-w-[70ch]">{client.archived ? 'Der Mandant erscheint wieder in allen Listen.' : 'Nach dem Ende des Mandats. Der Mandant verschwindet aus den Listen, alle Daten bleiben bis zum Ende der Aufbewahrungsfristen erhalten.'}</p>
          <Button icon={client.archived ? ArchiveRestore : Archive} busy={archive.isPending} onClick={async () => (client.archived || (await confirm({ title: `${client.name} archivieren?`, text: client.until ? 'Sie können ihn jederzeit zurückholen.' : 'Tragen Sie vorher unter „Mandat“ das Ende ein, damit die Aufbewahrungsfrist stimmt.', action: 'Archivieren' }))) && archive.mutate({ clientId: client.id, archived: !client.archived })}>{client.archived ? 'Zurückholen' : 'Archivieren'}</Button>
        </Card>
      )}
    </div>
  )
}
