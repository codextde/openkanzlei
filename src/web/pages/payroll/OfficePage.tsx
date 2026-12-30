import { useState } from 'react'
import { useLocation, useSearch } from 'wouter'
import { ExternalLink } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Page, Tabs } from '../../kit/index.ts'
import { ConstructionTab } from './ConstructionTab.tsx'
import { ElstamTab } from './ElstamTab.tsx'
import { LevyTab } from './LevyTab.tsx'
import { NoticesTab } from './NoticesTab.tsx'
import { useMonth } from './parts.tsx'
import { PensionOffice } from './PensionOffice.tsx'
import { RequestsTab } from './RequestsTab.tsx'
import { ShortTimeTab } from './ShortTimeTab.tsx'
import { StatementsTab } from './StatementsTab.tsx'
import { SvFiles } from './SvFiles.tsx'
import { useTransport } from './Transport.tsx'
import { WageTaxTab } from './WageTaxTab.tsx'

const tabs = ['beitraege', 'lohnsteuer', 'meldungen', 'bescheinigungen', 'erstattung', 'kurzarbeit', 'sozialkasse', 'betriebsrenten', 'elstam', 'dateien'] as const
type Tab = (typeof tabs)[number]

export default function OfficePage() {
  const client = useClient()
  const month = useMonth()
  const asked = new URLSearchParams(useSearch()).get('ansicht') as Tab
  const [, navigate] = useLocation()
  const tab = tabs.includes(asked) ? asked : 'beitraege'
  const [explain, setExplain] = useState(false)
  const notices = api.payroll.notices.use({ clientId: client.id }).data
  const open = notices?.filter((n) => n.state === 'open').length
  const social = !['lohnsteuer', 'elstam', 'kurzarbeit', 'sozialkasse', 'dateien'].includes(tab)
  const transport = useTransport()
  const sends = transport?.missing.length === 0 && !transport.settings.test
  const fund = api.payroll.settings.use({ clientId: client.id }).data?.settings.construction.fund
  const pensions = api.payroll.pensions.use({ clientId: client.id, month }).data
  const openPensions = pensions?.notices.filter((n) => n.state === 'open').length
  return (
    <Page title="Meldungen" hint={tab === 'meldungen' || tab === 'bescheinigungen' || tab === 'elstam' ? 'Alle offenen Vorgänge' : tab === 'erstattung' || tab === 'kurzarbeit' ? `Jahr ${month.slice(0, 4)}` : formatMonth(month)}
      actions={social && <Button icon={ExternalLink} href="https://sv-meldeportal.de">SV-Meldeportal</Button>}>
      <Tabs value={tab} onChange={(t) => navigate(`/lohn-meldungen?ansicht=${t}`)} items={[{ value: 'beitraege', label: 'Beitragsnachweise' }, { value: 'lohnsteuer', label: 'Lohnsteuer-Anmeldung' }, { value: 'meldungen', label: 'An- und Abmeldungen', count: open || undefined }, { value: 'bescheinigungen', label: 'Bescheinigungen' }, { value: 'erstattung', label: 'Erstattung U1, U2' }, { value: 'kurzarbeit', label: 'Kurzarbeit' }, ...(tab === 'sozialkasse' || (fund && fund !== 'none') ? [{ value: 'sozialkasse' as const, label: 'Sozialkasse' }] : []), ...(tab === 'betriebsrenten' || pensions?.rows.length || pensions?.notices.length ? [{ value: 'betriebsrenten' as const, label: 'Betriebsrenten', count: openPensions || undefined }] : []), { value: 'elstam', label: 'ELStAM' }, { value: 'dateien', label: 'Dateien' }]} />
      {social && sends && <Callout tone="plain" title="Senden im Reiter „Dateien“">Dort geht hinaus, was offen ist. Was Sie stattdessen im SV-Meldeportal eingeben, vermerken Sie hier als abgegeben.</Callout>}
      {social && !sends && (
        <Callout tone="plain" title="Abgeben von Hand im SV-Meldeportal" actions={<Button size="sm" look="quiet" onClick={() => setExplain(!explain)}>{explain ? 'Weniger' : 'Warum'}</Button>}>
          Dieses Programm rechnet, prüft und stellt die Angaben zusammen. Noch übermittelt es nichts an die Sozialversicherung.
          {explain && <p className="mt-2">Dafür braucht ein Lohnprogramm die Systemprüfung der ITSG (§ 95b SGB IV), die es für dieses Programm noch nicht gibt. Bis dahin tippen Sie die Werte im SV-Meldeportal ein, das Hochladen einer Datei ist dort nicht vorgesehen. Auch Krankmeldungen (eAU), Entgeltbescheinigungen und A1 laufen über das Portal. Für die elektronische Betriebsprüfung (euBP) brauchen Betriebe eine Befreiung der Rentenversicherung.</p>}
        </Callout>
      )}
      {tab === 'beitraege' && <StatementsTab month={month} />}
      {tab === 'lohnsteuer' && <WageTaxTab month={month} />}
      {tab === 'meldungen' && <NoticesTab />}
      {tab === 'bescheinigungen' && <RequestsTab />}
      {tab === 'erstattung' && <LevyTab year={Number(month.slice(0, 4))} />}
      {tab === 'kurzarbeit' && <ShortTimeTab year={Number(month.slice(0, 4))} />}
      {tab === 'sozialkasse' && <ConstructionTab month={month} />}
      {tab === 'betriebsrenten' && <PensionOffice month={month} />}
      {tab === 'elstam' && <ElstamTab />}
      {tab === 'dateien' && <SvFiles month={month} />}
    </Page>
  )
}
