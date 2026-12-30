import { FileText } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Money, Spinner, Table } from '../../kit/index.ts'
import { AccidentYear } from './AccidentYear.tsx'
import { DisabilityNotice } from './DisabilityNotice.tsx'
import { file, movedFrom, percent, plural } from './parts.tsx'

const lastDay = ({ due, moved }: { due: string; moved: string | null }) => `${formatDate(due)}${moved ? ` (${movedFrom(moved)})` : ''}`
const modes = { auto: 'ab zehn Beschäftigten, wie es das Gesetz verlangt', always: 'immer', never: 'nie' } as const

export function YearEnd({ year }: { year: number }) {
  const client = useClient()
  const mayFile = useCan('lohn:commit')
  const { data } = api.payroll.year.use({ clientId: client.id, year })
  const fileIt = api.payroll.fileCertificates.useMutation({ success: 'Liegt bei den Übermittlungen bereit' })
  if (!data) return <Spinner />
  const ready = data.certificates.length > 0 && data.certificates.every((c) => c.complete)
  const s = data.settlement
  const settles = s.mode === 'always' || (s.mode === 'auto' && s.people >= 10)
  const buttons = (
    <>
      {data.certificates.length > 0 && <Button size="sm" icon={FileText} href={file(client.id, `certificates?year=${year}`)}>Alle als PDF</Button>}
      {data.filing ? <Badge tone={data.filing.status === 'manual' || data.filing.status === 'accepted' ? 'good' : 'warn'}>{data.filing.status === 'manual' || data.filing.status === 'accepted' ? 'übermittelt' : 'bei den Übermittlungen'}</Badge> : mayFile && <Button size="sm" look="primary" disabled={!ready} busy={fileIt.isPending} onClick={() => fileIt.mutate({ clientId: client.id, year })}>Übermittlung vorbereiten</Button>}
    </>
  )
  return (
    <>
      {data.points.length > 0 && <Callout tone="warn" title="Noch nicht endgültig"><ul className="flex flex-col gap-1">{data.points.map((p) => <li key={p.title}><span className="font-medium">{p.title}.</span> {p.text}</li>)}</ul></Callout>}
      <Card title={`Lohnsteuerbescheinigungen ${year}`} flush actions={<div className="hidden sm:flex gap-2">{buttons}</div>}>
        <div className="sm:hidden flex flex-wrap gap-2 px-4 pb-3">{buttons}</div>
        <p className="px-4 pb-3 text-muted">{ready ? `Zu übermitteln bis ${lastDay(data.dates.certificates)}. Dieses Programm sendet sie nicht selbst: Die Werte geben Sie in Mein ELSTER ein, danach bekommt jeder Mitarbeiter den Ausdruck.` : `Vollständig nach der Abrechnung für Dezember${data.last ? `, festgeschrieben ist ${formatMonth(data.last)}` : ''}. Bis dahin sind die Werte vorläufig.`}</p>
        <Table rows={data.certificates} rowKey={(c) => c.employeeId} empty={<Empty title="Noch nichts zu bescheinigen" />} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (c) => <><div>{c.name}</div><div className="text-sm text-muted">{formatDate(c.from)} bis {formatDate(c.to)}</div></> }, { key: '3', label: '3 Bruttolohn', type: 'money', value: (c) => c.lines['3'] ?? 0, total: true }, { key: '4', label: '4 Lohnsteuer', type: 'money', value: (c) => c.lines['4'] ?? 0, total: true },
          ...(data.certificates.some((c) => c.pensions.length) ? [{ key: '8', label: '8 Versorgungsbezüge', type: 'money' as const, value: (c: Out<'payroll', 'year'>['certificates'][number]) => c.lines['8'] ?? 0, total: true, wide: true }] : []),
          { key: '6', label: '6 Kirchensteuer', type: 'money', value: (c) => c.lines['6'] ?? 0, total: true, wide: true }, { key: '23', label: '23a Rente', type: 'money', value: (c) => c.lines['23a'] ?? 0, total: true, wide: true }, { key: 'x', label: '', width: 56, render: (c) => <Button size="sm" look="quiet" icon={FileText} href={file(client.id, `certificates?year=${year}&employee=${c.employeeId}`)} aria-label="PDF"><span className="hidden sm:inline">PDF</span></Button> },
        ]} />
      </Card>
      <Card title="Lohnsteuer-Jahresausgleich">
        <p>{settles ? `Mit der Abrechnung für Dezember wird zu viel einbehaltene Lohnsteuer erstattet. Ausgenommen sind Mitarbeiter, deren Steuermerkmale sich geändert haben, die nicht das ganze Jahr da waren oder Ersatzleistungen bekamen (§ 42b EStG).` : 'Dieser Betrieb gleicht die Lohnsteuer des Jahres nicht aus. Mitarbeiter bekommen zu viel gezahlte Steuer mit ihrer Einkommensteuererklärung zurück.'}</p>
        <p className="text-muted mt-2">{`Eingestellt: ${modes[s.mode]}. Beschäftigt am Jahresende: ${s.people}.`}{s.done > 0 && ` Erstattet bei ${s.done}.`}</p>
      </Card>
      <DisabilityNotice year={year} />
      <AccidentYear year={year} data={data} />
      {data.newYear.length > 0 && (
        <Card title={`Neue Werte ${year + 1}`} flush>
          <Table rows={data.newYear} rowKey={(r) => r.label} columns={[
            { key: 'label', label: 'Wert', sortable: false }, { key: 'now', label: String(year), type: 'number', sortable: false, width: 140, render: (r) => (r.unit === 'money' ? <Money cents={r.now} euro /> : percent(r.now)) },
            { key: 'next', label: String(year + 1), type: 'number', sortable: false, width: 140, render: (r) => <span className={r.now === r.next ? 'text-muted' : 'font-medium'}>{r.unit === 'money' ? <Money cents={r.next} euro /> : percent(r.next)}</span> },
          ]} />
          <p className="px-4 py-3 text-muted">{`Die Abrechnung nimmt ab Januar von selbst die neuen Werte. ${plural(data.certificates.length, 'Lohnkonto wird', 'Lohnkonten werden')} neu begonnen.`}</p>
        </Card>
      )}
    </>
  )
}
