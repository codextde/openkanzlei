import { useState } from 'react'
import { FlaskConical, MoreHorizontal, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Menu, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'
import { Application } from './Application.tsx'
import { CertificatePage } from './Certificate.tsx'
import { AssetDialog, ContractDialog, FundingDialog } from './CostDialogs.tsx'
import { PersonDialog, WagesDialog } from './PersonDialog.tsx'
import { ProjectDialog } from './ProjectDialog.tsx'
import { Calculation } from './Calculation.tsx'
import { TimeSheet } from './TimeSheet.tsx'
import { YearDialog } from './YearDialog.tsx'
import { type Data, hoursText, type Person, type Project, TwoLine } from './shared.tsx'

type Other = { kind: 'contract'; row: Data['contracts'][number] | null } | { kind: 'asset'; row: Data['assets'][number] | null } | { kind: 'funding'; row: Data['fundings'][number] | null }
type Open = { project: Project | null } | { person: Person | null } | { sheet: Person } | { other: Other } | 'wages' | 'year' | 'application'

const roles = { wages: 'Lohn', own: 'Eigenleistung', partner: 'Tätigkeitsvergütung' } as const

export default function Research() {
  const client = useClient()
  const [end, setEnd] = useParam<string>('jahr', '')
  const { data } = api.reliefs.research.use({ clientId: client.id, fiscalEnd: /^\d{4}-\d\d-\d\d$/.test(end) ? end : null })
  const [certificate, setCertificate] = useParam<string>('bescheinigung', '')
  const mayWrite = useCan('steuern:write')
  const seesWages = useCan('lohn:read')
  const [open, setOpen] = useState<Open | null>(null)
  const removeCost = api.reliefs.removeCost.useMutation()
  const removeProject = api.reliefs.removeProject.useMutation()
  if (/^\d+$/.test(certificate)) return <CertificatePage id={Number(certificate)} onBack={() => setCertificate('')} />
  if (!data) return <Spinner />
  const close = () => setOpen(null)
  const { result, period } = data
  const locked = data.filedOn !== null
  const edit = mayWrite && !locked
  const drop = async (id: number, name: string) => (await confirm({ title: `${name} löschen?`, text: 'Auch die Stunden auf dem Stundenzettel gehen verloren.', action: 'Löschen', danger: true })) && removeCost.mutate({ clientId: client.id, id })
  const dropProject = async (p: Project) => (await confirm({ title: `„${p.title}“ löschen?`, text: 'Alle Stunden, Aufträge und Wirtschaftsgüter dazu gehen aus allen Jahren verloren.', action: 'Löschen', danger: true })) && removeProject.mutate({ clientId: client.id, id: p.id })
  const titleOf = (id: number | null) => data.projects.find((p) => p.id === id)?.title ?? ''
  const others = [
    ...data.contracts.map((row, i) => ({ id: row.id, open: { kind: 'contract', row } as Other, name: row.name, kind: `Auftragsforschung, ${result.contracts[i]!.percent} % von ${formatEuro(row.fee)}`, project: titleOf(row.projectId), amount: result.contracts[i]!.amount })),
    ...data.assets.map((row, i) => ({ id: row.id, open: { kind: 'asset', row } as Other, name: row.name, kind: result.assets[i]!.reason ?? 'Wertminderung', project: titleOf(row.projectId), amount: result.assets[i]!.amount })),
    ...data.fundings.map((row) => ({ id: row.id, open: { kind: 'funding', row } as Other, name: row.name, kind: `Andere Förderung, ${data.costKinds[row.covers]}`, project: titleOf(row.projectId), amount: -row.costs })),
  ]
  const dialogs = (
    <>
      {open === 'wages' && <WagesDialog data={data} onClose={close} />}
      {open === 'year' && <YearDialog data={data} onClose={close} />}
      {open === 'application' && <Application data={data} onClose={close} />}
      {open !== null && typeof open === 'object' && 'project' in open && <ProjectDialog row={open.project} onClose={close} />}
      {open !== null && typeof open === 'object' && 'person' in open && <PersonDialog data={data} row={open.person} onClose={close} />}
      {open !== null && typeof open === 'object' && 'sheet' in open && <TimeSheet data={data} person={open.sheet} onClose={close} />}
      {open !== null && typeof open === 'object' && 'other' in open && open.other.kind === 'contract' && <ContractDialog data={data} row={open.other.row} onClose={close} />}
      {open !== null && typeof open === 'object' && 'other' in open && open.other.kind === 'asset' && <AssetDialog data={data} row={open.other.row} onClose={close} />}
      {open !== null && typeof open === 'object' && 'other' in open && open.other.kind === 'funding' && <FundingDialog data={data} row={open.other.row} onClose={close} />}
    </>
  )
  if (!data.projects.length)
    return (
      <>
        <Card><Empty icon={FlaskConical} title="Noch kein Forschungsvorhaben" action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setOpen({ project: null })}>Vorhaben anlegen</Button>}>Der Staat erstattet 25 % der Forschungskosten, kleinen und mittleren Unternehmen 35 %. Auch rückwirkend für vier Jahre.</Empty></Card>
        {dialogs}
      </>
    )
  return (
    <>
      <Toolbar>
        <Select aria-label="Wirtschaftsjahr" className="w-auto!" value={period.end} onChange={(v) => setEnd(v)} options={data.periods.map((p) => ({ value: p.end, label: `Wirtschaftsjahr ${p.name}` }))} />
        <Spacer />
        <Button onClick={() => setOpen('year')}>Unternehmen und Steuer</Button>
        <Button look="primary" onClick={() => setOpen('application')}>Antrag</Button>
      </Toolbar>
      <Stats>
        <Stat label="Forschungszulage" value={formatEuro(result.allowance)} delta={result.segments.length ? `${result.segments.at(-1)!.percent} % der Bemessungsgrundlage` : undefined} />
        <Stat label="Bemessungsgrundlage" value={formatEuro(result.base)} delta={result.costs > result.base ? `${formatEuro(result.costs - result.base)} über dem Höchstbetrag` : undefined} tone="warn" />
        {locked ? <Stat label="Beantragt" value={formatDate(data.filedOn)} delta={data.filedAmount !== null && data.filedAmount !== result.allowance ? `mit ${formatEuro(data.filedAmount)}` : (data.ticket ?? undefined)} /> : <Stat label="Antrag möglich bis" value={formatDate(data.deadline.due)} delta={data.deadline.open ? 'Läuft weiter, bis die BSFZ entschieden hat' : undefined} />}
      </Stats>
      {!locked && data.obstacles.length > 0 && result.costs > 0 && <Callout tone="warn" title="Vor dem Antrag klären">{data.obstacles.map((o) => <p key={o}>{o}</p>)}</Callout>}
      <Card flush title="Vorhaben" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setOpen({ project: null })}>Vorhaben</Button>}>
        <Table rows={data.projects} rowKey={(p) => p.id} onRow={mayWrite ? (project) => setOpen({ project }) : undefined} columns={[
          { key: 'title', label: 'Vorhaben', render: (p) => <TwoLine title={p.title} note={[p.number, `seit ${formatDate(p.start)}`].filter(Boolean).join(', ')} /> },
          { key: 'decidedOn', label: 'Bescheinigung', wide: true, sortable: false, render: (p) => (p.decidedOn ? <Badge tone="good">Vom {formatDate(p.decidedOn)}</Badge> : p.appliedOn ? <Badge tone="warn">Beantragt am {formatDate(p.appliedOn)}</Badge> : <Badge>Nicht beantragt</Badge>) },
          { key: 'costs', label: 'Aufwendungen', type: 'money', total: true, wide: true, value: (p) => result.projects.find((r) => r.id === p.id)!.total },
          { key: 'allowance', label: 'Zulage', type: 'money', total: true, value: (p) => result.projects.find((r) => r.id === p.id)!.allowance },
          { key: 'menu', label: '', width: 48, sortable: false, render: (p) => <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Antrag auf Bescheinigung', onSelect: () => setCertificate(String(p.id)) }, ...(mayWrite ? [{ label: 'Ändern', onSelect: () => setOpen({ project: p }) }, { label: 'Löschen', danger: true, onSelect: () => void dropProject(p) }] : [])]} /> },
        ]} />
      </Card>
      <Card flush title="Forschende" actions={edit && <>{seesWages && <Button size="sm" onClick={() => setOpen('wages')}>Aus dem Lohn</Button>}<Button size="sm" icon={Plus} onClick={() => setOpen({ person: null })}>Person</Button></>}>
        <Table rows={data.people.map((p, i) => ({ ...p, result: result.persons[i]! }))} rowKey={(p) => p.id} onRow={edit ? (p) => setOpen({ person: p }) : undefined}
          empty={<p className="px-4 pb-4 text-muted">Tragen Sie ein, wer in {period.name} an einem Vorhaben gearbeitet hat.</p>}
          columns={[
            { key: 'name', label: 'Name', render: (p) => <TwoLine title={p.name} note={[p.activity, p.role !== 'wages' && roles[p.role]].filter(Boolean).join(', ')} /> },
            { key: 'pay', label: 'Lohn mit Arbeitgeberanteil', type: 'money', wide: true, value: (p) => p.pay + p.social },
            { key: 'hours', label: 'Stunden', type: 'number', value: (p) => p.result.parts.reduce((n, x) => n + x.hours, 0), render: (p) => <TwoLine title={hoursText(p.result.parts.reduce((n, x) => n + x.hours, 0))} note={`von ${hoursText(p.result.limit)}${p.result.capped ? ', gekappt' : ''}`} /> },
            { key: 'amount', label: 'Förderfähig', type: 'money', total: true, value: (p) => p.result.amount },
            { key: 'sheet', label: '', width: 170, sortable: false, render: (p) => <span className="flex justify-end gap-1"><Button size="sm" onClick={() => setOpen({ sheet: p })}>Stundenzettel</Button>{edit && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Ändern', onSelect: () => setOpen({ person: p }) }, { label: 'Löschen', danger: true, onSelect: () => void drop(p.id, p.name) }]} />}</span> },
          ]} />
      </Card>
      <Card flush title="Aufträge, Geräte und andere Förderung" actions={edit && <Menu trigger={(t) => <Button size="sm" icon={Plus} {...t}>Eintrag</Button>} items={[
        { label: 'Auftrag an Dritte', onSelect: () => setOpen({ other: { kind: 'contract', row: null } }) }, { label: 'Gerät oder Maschine', onSelect: () => setOpen({ other: { kind: 'asset', row: null } }) }, { label: 'Andere Förderung', onSelect: () => setOpen({ other: { kind: 'funding', row: null } }) },
      ]} />}>
        <Table rows={others} rowKey={(o) => o.id} onRow={edit ? (o) => setOpen({ other: o.open }) : undefined} empty={<p className="px-4 pb-4 text-muted">Keine Einträge für {period.name}.</p>} columns={[
          { key: 'name', label: 'Bezeichnung', render: (o) => <TwoLine title={o.name} note={o.kind} /> },
          { key: 'project', label: 'Vorhaben', wide: true },
          { key: 'amount', label: 'Förderfähig', type: 'money' },
          { key: 'menu', label: '', width: 48, sortable: false, render: (o) => edit && <Button size="sm" look="quiet" onClick={() => void drop(o.id, o.name)}>Löschen</Button> },
        ]} />
      </Card>
      <Calculation data={data} />
      {dialogs}
    </>
  )
}
