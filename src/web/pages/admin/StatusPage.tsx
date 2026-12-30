import { CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Facts, Page, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { ProgramCard } from './ProgramCard.tsx'
import { fileSize, when } from '../portal/parts.tsx'

type Job = Out<'system', 'systemStatus'>['jobs'][number]
const jobNames: Record<string, string> = {
  'job.system.expireSessions': 'Alte Sitzungen entfernen', 'job.system.backup': 'Nächtliche Sicherung', 'job.system.webhooks': 'Webhooks zustellen', 'job.system.push': 'Mitteilungen auf Geräte schicken', 'job.system.forgetDeliveries': 'Alte Webhook-Aufrufe entfernen', 'job.portal.mailNotices': 'Mitteilungen per E-Mail', 'job.portal.reminders': 'Mandanten erinnern', 'job.portal.forgetNotices': 'Alte Mitteilungen entfernen',
  'job.clients.openYears': 'Neue Wirtschaftsjahre anlegen', 'job.documents.read': 'Belege lesen', 'job.documents.mail': 'Belege aus Postfächern holen', 'job.documents.remind': 'An Belegfreigaben erinnern', 'job.vat.deadlines': 'Umsatzsteuertermine anlegen', 'job.closing.carry': 'Salden vortragen', 'job.taxes.taxes.totals': 'Summen der Steuererklärungen', 'job.taxes.taxes.returns': 'Anmeldungen ins Steuerkonto übernehmen', 'job.practice.remindDocuments': 'An fehlende Unterlagen erinnern', 'job.practice.syncPayments': 'Honorare mit der Bank abgleichen',
  'job.practice.notifyDeadlines': 'Fristen melden', 'job.invoicing.subscriptions': 'Serienrechnungen schreiben', 'job.bank.ebics': 'Kontoauszüge über EBICS abrufen', 'job.exchange.imports': 'Unterbrochene Importe aufräumen', 'job.exchange.auditors': 'Abgelaufene Prüferzugänge schließen',
}
const every = (minutes: number) => (minutes < 60 ? (minutes <= 1 ? 'jede Minute' : `alle ${minutes} Minuten`) : minutes % 1440 === 0 ? (minutes === 1440 ? 'täglich' : `alle ${minutes / 1440} Tage`) : minutes === 60 ? 'stündlich' : `alle ${minutes / 60} Stunden`)

export default function StatusPage() {
  const status = api.system.systemStatus.use({}, { refetchInterval: 30_000 })
  const errors = api.system.jobErrors.use()
  const backups = api.system.backups.use()
  const check = api.system.checkSystem.useMutation()
  const run = api.system.runJob.useMutation({ success: (r) => r.error ?? 'Gelaufen' })
  if (!status.data) return <Spinner />
  const s = status.data
  const free = s.disk.free / s.disk.total
  const backup = backups.data?.list.find((b) => b.complete)
  const failing = s.jobs.filter((j) => j.error)
  return (
    <Page title="Systemstatus" hint={`OpenKanzlei ${s.version}, gestartet ${when(s.started, true)}`} actions={<Button icon={ShieldCheck} busy={check.isPending} onClick={() => check.mutate({})}>Alles prüfen</Button>}>
      {failing.length > 0 && <Callout tone="bad" title={failing.length === 1 ? 'Eine Aufgabe schlägt fehl' : `${failing.length} Aufgaben schlagen fehl`}>{failing.map((j) => `${nameOf(j)}: ${j.error}`).join(' ')}</Callout>}
      <Stats>
        <Stat label="Datenbank" value={fileSize(s.database)} delta={`${s.counts.entries.toLocaleString('de-DE')} Buchungen`} />
        <Stat label="Belege" value={s.documents.count.toLocaleString('de-DE')} delta={fileSize(s.documents.size)} />
        <Stat label="Freier Speicher" value={fileSize(s.disk.free)} delta={`${Math.round(free * 100)} % der Festplatte`} tone={free < 0.05 ? 'bad' : free < 0.15 ? 'warn' : 'plain'} />
        <Stat label="Letzte Sicherung" value={backup ? when(backup.at) : 'keine'} tone={backup ? 'plain' : 'bad'} delta={backup?.test?.ok ? 'Zurückspielen geprüft' : backup ? 'noch nicht geprüft' : 'bitte einrichten'} href="/verwaltung/sicherung" />
      </Stats>
      <div className="grid gap-4 xl:grid-cols-2 items-start">
        <Card title="Prüfung der Daten">
          {check.isPending ? <Spinner label="Liest die Datenbank und jeden Beleg" /> : !s.check ? <p className="text-muted">Noch nie gelaufen. „Alles prüfen“ liest die ganze Datenbank, jede festgeschriebene Buchung und jeden Beleg und vergleicht die Prüfsummen.</p> : (
            <div className="grid gap-3">
              <p className="text-muted">Zuletzt {when(s.check.at, true)}</p>
              <ul className="grid gap-2.5">{s.check.checks.map((c) => <li key={c.name} className="flex gap-2.5">{c.ok ? <CheckCircle2 size={18} className="text-good shrink-0 mt-0.5" /> : <XCircle size={18} className="text-bad shrink-0 mt-0.5" />}<span><span className="block font-medium">{c.name}</span><span className="block text-muted">{c.detail}</span></span></li>)}</ul>
            </div>
          )}
        </Card>
        <Card title="Rechner"><Facts items={[['Ordner', s.folder], ['Festplatte', `${fileSize(s.disk.free)} frei von ${fileSize(s.disk.total)}`], ['Bun', s.bun], ['Mandanten', String(s.counts.clients)], ['Zugänge', String(s.counts.users)], ['Liegengebliebene Zwischendateien', s.leftovers ? String(s.leftovers) : null]]} /></Card>
      </div>
      <ProgramCard version={s.version} />
      <Card title="Aufgaben im Hintergrund" flush>
        <Table rows={s.jobs} rowKey={(j) => j.key} columns={[
          { key: 'key', label: 'Aufgabe', value: nameOf },
          { key: 'every', label: 'Wie oft', width: 150, wide: true, render: (j) => every(j.every) },
          { key: 'at', label: 'Zuletzt', width: 200, render: (j) => when(j.at, true) || 'noch nicht' },
          { key: 'ms', label: 'Dauer', width: 90, type: 'number', wide: true, render: (j) => (j.ms === null ? '' : j.ms < 1000 ? `${j.ms} ms` : `${(j.ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s`) },
          { key: 'state', label: 'Stand', width: 160, render: (j) => (j.error ? <Badge tone="bad">fehlgeschlagen</Badge> : j.failed ? <Badge tone="warn">{j.failed} Fehler im Monat</Badge> : j.at ? <Badge tone="good">in Ordnung</Badge> : <Badge>wartet</Badge>) },
          { key: 'run', label: '', width: 48, render: (j) => <Button look="quiet" size="sm" icon={Play} aria-label="Jetzt starten" disabled={run.isPending} onClick={() => run.mutate({ key: j.key })} /> },
        ]} />
      </Card>
      {errors.data && errors.data.length > 0 && (
        <Card title="Letzte Fehler" flush>
          <Table rows={errors.data} rowKey={(e) => e.id} columns={[{ key: 'at', label: 'Zeit', width: 180, render: (e) => when(e.at, true) }, { key: 'key', label: 'Aufgabe', width: 240, value: (e) => jobNames[e.key] ?? e.key.slice(4) }, { key: 'error', label: 'Fehler', render: (e) => <span className="block py-1.5 break-words">{e.error}</span> }]} />
        </Card>
      )}
    </Page>
  )
}
const nameOf = (j: Pick<Job, 'key'>) => jobNames[j.key] ?? j.key.slice(4)
