import { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, formatMonth } from '~/core/dates.ts'
import type { WarningLimits } from '~/core/reports/warnings.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, type Column, Dialog, Empty, Segmented, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Limits } from './Limits.tsx'
import { Kinds } from './Warnings.tsx'

type Row = Out<'reports', 'firmWarnings'>['clients'][number]
const isOpen = (r: Row) => Boolean(r.check?.findings.length && !r.check.doneAt)

/** The last check of every client, the ones with something to do first. */
export function FirmWarnings() {
  const [, navigate] = useLocation()
  const mayChange = useCan('kanzlei:write')
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [setting, setSetting] = useState(false)
  const { data, error } = api.reports.firmWarnings.use()
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const rows = data.clients.filter((r) => filter === 'all' || isOpen(r))
  const columns: Column<Row>[] = [
    { key: 'number', label: 'Nummer', width: 90, className: 'text-muted', wide: true },
    { key: 'name', label: 'Mandant', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'month', label: 'Geprüft', wide: true, value: (r) => r.check?.month ?? '', render: (r) => (r.check ? <span className="whitespace-nowrap">{formatMonth(r.check.month)}</span> : <span className="text-faint">{r.active ? 'noch nicht' : 'ausgeschaltet'}</span>) },
    { key: 'findings', label: 'Auffällig', value: (r) => r.check?.findings.length ?? 0, render: (r) => r.check && <Kinds findings={r.check.findings} /> },
    { key: 'client', label: 'Mandant informiert', wide: true, value: (r) => r.check?.clientAt ?? '', render: (r) => r.check?.clientAt && formatDate(r.check.clientAt.slice(0, 10)) },
    { key: 'state', label: 'Stand', wide: true, value: (r) => (isOpen(r) ? 0 : 1), render: (r) => (isOpen(r) ? <Badge tone="warn">offen</Badge> : r.check?.doneAt && r.check.findings.length ? <Badge tone="good">erledigt</Badge> : null) },
  ]
  return (
    <>
      <Toolbar>
        <Segmented label="Filter" value={filter} onChange={setFilter} items={[{ value: 'open', label: `Offen ${data.clients.filter(isOpen).length}` }, { value: 'all', label: `Alle ${data.clients.length}` }]} />
        <Spacer />
        {mayChange && <Button icon={Settings2} onClick={() => setSetting(true)}>Grenzen der Kanzlei</Button>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} columns={columns} rowKey={(r) => r.id} onRow={(r) => navigate(`/m/${r.id}/kennzahlen?ansicht=fruehwarnung`)} height="max(360px, calc(100dvh - 240px))" empty={<Empty title="Nichts offen">Jeder Monat wird geprüft, sobald er festgeschrieben ist, spätestens am 15. des Folgemonats. Fällt etwas auf, steht der Mandant hier und Sie bekommen eine Mitteilung.</Empty>} />
      </Card>
      {setting && <FirmLimits limits={data.limits} onClose={() => setSetting(false)} />}
    </>
  )
}

function FirmLimits({ limits, onClose }: { limits: WarningLimits; onClose: () => void }) {
  const [draft, setDraft] = useState(limits)
  const save = api.reports.saveFirmLimits.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Grenzen der Kanzlei" hint="Gelten für alle Mandanten ohne eigene Grenzen, ab der nächsten Prüfung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ limits: draft })}>Speichern</Button></>}>
      <Limits value={draft} onChange={setDraft} />
    </Dialog>
  )
}
