import { useEffect, useState } from 'react'
import { Play, ScanSearch, Trash2, Undo2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import type { Problem } from '~/server/modules/exchange/importCheck.ts'
import type { AccountRule, ImportOptions } from '~/server/modules/exchange/importFile.ts'
import { api, type Out, queryClient } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Checkbox, cx, Facts, Field, Progress, Segmented, Sheet, Spinner, Stat, Stats, Switch, Table, TaxKeyInput, TextInput, toast } from '../../kit/index.ts'
import { finishImport } from './ImportTab.tsx'
import { MappingFields } from './MappingFields.tsx'
import { count, dayOf } from './shared.tsx'

type Checked = Out<'exchange', 'importCheck'>
type File = Checked['file']

export function ImportSheet({ id, onClose }: { id: number | null; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [running, setRunning] = useState(false)
  const query = api.exchange.importCheck.use(id !== null && { clientId: client.id, id }, { refetchInterval: running ? 700 : undefined, keepPrevious: false })
  const undo = api.exchange.undoImport.useMutation({ success: 'Zurückgenommen' })
  const remove = api.exchange.removeImport.useMutation({ success: 'Datei entfernt', onSuccess: onClose })
  const [, navigate] = useLocation()
  const analyse = api.exchange.analyseImport.useMutation({ onSuccess: (source) => navigate(`/m/${client.id}/analyse?daten=${source}`) })
  const mayAnalyse = useCan('beratung:write')
  const data = query.data
  const file = data?.file
  const check = data?.bookings ?? data?.master
  const blocked = Boolean(check?.problems.length) || file?.kind === 'unknown' || (data?.bookings ? data.bookings.ready === 0 : false)
  const start = async () => {
    setRunning(true)
    try {
      await finishImport(client.id, id!)
      toast('Eingelesen')
    } catch (error) {
      toast((error as Error).message, 'bad')
    }
    setRunning(false)
    void queryClient.invalidateQueries()
  }
  const open = file && file.status !== 'done' && file.status !== 'running'
  return (
    <Sheet open={id !== null} onClose={onClose} size="xl" title={file?.kindName ?? 'Datei'} hint={file?.name} footer={file && mayWrite && (
      <>
        {open && <Button look="danger" icon={Trash2} onClick={() => remove.mutate({ clientId: client.id, id: file.id })}>Entfernen</Button>}
        {mayAnalyse && (file.kind === 'bookings' || file.kind === 'csvBookings') && <Button icon={ScanSearch} busy={analyse.isPending} disabled={running} onClick={() => analyse.mutate({ clientId: client.id, id: file.id })}>Nur auswerten</Button>}
        {file.status === 'done' && <Button icon={Undo2} busy={undo.isPending} onClick={() => undo.mutate({ clientId: client.id, id: file.id })}>Zurücknehmen</Button>}
        {open && <Button look="primary" icon={Play} disabled={blocked} busy={running} onClick={() => void start()}>{data?.bookings?.ready ? `${count(data.bookings.ready, 'Buchung', 'Buchungen')} einlesen` : 'Einlesen'}</Button>}
      </>
    )}>
      {query.error ? <Callout tone="bad">{query.error.message}</Callout> : !data || !file ? <Spinner label="Wird geprüft" /> : (
        <div className="grid gap-5">
          {file.status === 'running' && <div className="grid gap-1.5"><div>{file.done.toLocaleString('de-DE')} von {file.total.toLocaleString('de-DE')} gebucht</div><Progress value={file.done / Math.max(1, file.total)} /></div>}
          {file.status === 'failed' && <Callout tone="bad">{file.error}</Callout>}
          {file.status === 'done' && <Result file={file} />}
          {file.kind === 'unknown' && file.info.why && (file.info.columns ? <p className="text-muted">{file.info.why}</p> : <Callout tone="warn">{file.info.why}</Callout>)}
          {file.kind === 'documents' && open && <p className="text-muted">{count(file.total, 'Datei', 'Dateien')} im Archiv{file.info.list ? `, beschrieben in ${file.info.list.name}` : ''}. Jeder Beleg kommt in die Ablage und hängt sich an die Buchung mit derselben Kennung oder Belegnummer. Deshalb bitte zuerst die Buchungen einlesen.</p>}
          {open && file.info.columns && file.kind !== 'texts' && <MappingFields key={`${file.id} ${file.kind}`} file={file} layout={data.bookings?.layout ?? null} />}
          {data.bookings && data.bookings.sample.length > 0 && <BookingFigures check={data.bookings} />}
          {check && check.problems.length > 0 && <Problems file={file} problems={check.problems} />}
          {check && check.notes.length > 0 && <ul className="grid gap-1 text-sm text-muted">{check.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          {open && (data.bookings || data.master) && <Options file={file} master={!data.bookings} />}
          {data.bookings && data.bookings.sample.length > 0 && <Sample check={data.bookings} />}
          {data.master && data.master.sample.length > 0 && <MasterSample check={data.master} />}
        </div>
      )}
    </Sheet>
  )
}

const names: Record<string, string> = { booked: 'Buchungen', total: 'Summe', duplicates: 'Schon gebucht, ausgelassen', years: 'Neue Wirtschaftsjahre', partners: 'Neue Personenkonten', accounts: 'Neue Sachkonten', committed: 'Davon festgeschrieben', new: 'Neu', changed: 'Geändert', same: 'Unverändert', skipped: 'Ausgelassen', files: 'Dateien', saved: 'Abgelegt', linked: 'An Buchungen gehängt', refused: 'Dateityp nicht angenommen', locked: 'Buchung schon festgeschrieben', waiting: 'Buchungen, denen ein Beleg fehlt' }
function Result({ file }: { file: File }) {
  const items = Object.entries(file.result ?? {}).filter(([k, v]) => names[k] && v !== 0).map(([k, v]): [string, string] => [names[k]!, k === 'total' ? formatCents(v as number) : Number(v).toLocaleString('de-DE')])
  return <div className="max-w-md"><Facts items={[['Eingelesen am', file.finishedAt && dayOf(file.finishedAt)], ...items]} /></div>
}

const useSave = (file: File) => {
  const client = useClient()
  const save = api.exchange.saveImport.useMutation()
  return { busy: save.isPending, save: (options: Partial<ImportOptions>) => save.mutate({ clientId: client.id, id: file.id, options }) }
}

function Options({ file, master }: { file: File; master: boolean }) {
  const { save } = useSave(file)
  const mayCommit = useCan('rewe:commit')
  const { options } = file
  if (master) {
    if (!['partners', 'csvPartners', 'accounts', 'csvAccounts'].includes(file.kind)) return null
    return <Switch label="Vorhandenes überschreiben" hint={/partners/i.test(file.kind) ? 'Sonst bleiben Anschrift und Bankverbindung, wie sie hier stehen' : 'Sonst behalten Standardkonten ihren Namen'} checked={options.overwrite} onChange={(overwrite) => save({ overwrite })} />
  }
  return (
    <div>
      <Switch label="Auslassen, was schon gebucht ist" hint="Gleicher Tag, Betrag, Konten und Belegnummer" checked={options.skipDuplicates} onChange={(skipDuplicates) => save({ skipDuplicates })} />
      {mayCommit && <Switch label="Gleich festschreiben" hint="Danach lässt sich der Import nicht mehr zurücknehmen" checked={options.commit} onChange={(commit) => save({ commit })} />}
    </div>
  )
}

function BookingFigures({ check }: { check: NonNullable<Checked['bookings']> }) {
  return (
    <Stats>
      <Stat label="Zeilen" value={check.rows.toLocaleString('de-DE')} delta={check.from && check.to ? `${formatDate(check.from)} bis ${formatDate(check.to)}` : undefined} />
      <Stat label="Werden gebucht" value={check.ready.toLocaleString('de-DE')} delta={`${formatCents(check.total)} €`} />
      <Stat label="Schon gebucht" value={check.duplicates.length.toLocaleString('de-DE')} />
      <Stat label="Wird angelegt" value={check.newPartners.toLocaleString('de-DE')} delta={`Personenkonten${check.newYears.length ? `, ${count(check.newYears.length, 'Wirtschaftsjahr', 'Wirtschaftsjahre')}` : ''}`} />
    </Stats>
  )
}

function Problems({ file, problems }: { file: File; problems: Problem[] }) {
  const { save } = useSave(file)
  const lines = (p: Problem) => (p.kind === 'file' ? null : <span className="text-sm text-muted">{p.count === 1 ? `Zeile ${p.lines[0]}` : `${p.count.toLocaleString('de-DE')} Zeilen, zuerst ${p.lines.slice(0, 5).join(', ')}`}{p.amount ? `, ${formatCents(p.amount)} €` : ''}</span>)
  return (
    <section>
      <h3 className="font-semibold mb-2">Noch zu klären</h3>
      <div className="border border-line rounded-lg divide-y divide-line">
        {problems.map((p) => (
          <div key={p.kind + p.value + p.message} className="px-4 py-3 grid gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4"><span className={cx('font-medium', p.kind === 'file' && 'text-bad')}>{p.message}</span>{lines(p)}</div>
            {p.kind === 'account' && <AccountFix file={file} problem={p} />}
            {p.kind === 'key' && <div className="flex items-center gap-3"><span className="text-muted">Dafür gilt</span><div className="w-72"><TaxKeyInput value="" onChange={(key) => key && save({ keys: { ...file.options.keys, [p.value]: key } })} placeholder="Steuerschlüssel wählen" /></div></div>}
            {p.kind === 'row' && p.lines.length === p.count && file.info.header !== undefined && <div><Button size="sm" onClick={() => save({ leaveOut: [...file.options.leaveOut, ...p.lines] })}>{p.count === 1 ? 'Zeile weglassen' : 'Zeilen weglassen'}</Button></div>}
          </div>
        ))}
      </div>
      {file.options.leaveOut.length > 0 && <Button size="sm" look="quiet" className="mt-2" onClick={() => save({ leaveOut: [] })}>{count(file.options.leaveOut.length, 'weggelassene Zeile', 'weggelassene Zeilen')} wieder aufnehmen</Button>}
    </section>
  )
}

function AccountFix({ file, problem }: { file: File; problem: Problem }) {
  const client = useClient()
  const { save, busy } = useSave(file)
  const [mode, setMode] = useState<'like' | 'map'>(problem.like && problem.value.length === client.accountLength ? 'like' : 'map')
  const [account, setAccount] = useState(problem.like ?? '')
  const [name, setName] = useState('')
  useEffect(() => setAccount(mode === 'like' ? (problem.like ?? '') : ''), [mode, problem.like])
  const rule: AccountRule = mode === 'map' ? { map: account } : { like: account, name: name || undefined }
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Segmented label={`Konto ${problem.value}`} value={mode} onChange={setMode} items={[{ value: 'like', label: 'Neu anlegen' }, { value: 'map', label: 'Anderes Konto nehmen' }]} />
      {mode === 'like' && <Field label="Bezeichnung" className="w-56"><TextInput value={name} onChange={setName} placeholder={`Konto ${problem.value}`} /></Field>}
      <Field label={mode === 'like' ? 'Eigenschaften wie' : 'Konto'} className="w-64"><AccountInput value={account} onChange={setAccount} only={mode === 'like' ? 'ledger' : undefined} /></Field>
      <Button disabled={!account} busy={busy} onClick={() => save({ accounts: { ...file.options.accounts, [problem.value]: rule } })}>Übernehmen</Button>
    </div>
  )
}

function Sample({ check }: { check: NonNullable<Checked['bookings']> }) {
  const [only, setOnly] = useState(false)
  const odd = check.sample.filter((r) => r.error || r.duplicate)
  const rows = only ? odd : check.sample
  return (
    <section>
      <div className="flex items-center justify-between gap-3 mb-2"><h3 className="font-semibold">Vorschau{check.rows > check.sample.length ? `, erste ${check.sample.length} Zeilen` : ''}</h3>{odd.length > 0 && <Checkbox label="Nur Auffälliges" checked={only} onChange={setOnly} />}</div>
      <div className="border border-line rounded-lg">
        <Table rows={rows} rowKey={(r) => r.line} height={420} rowClass={(r) => (r.error || r.duplicate ? 'text-muted' : undefined)} columns={[
          { key: 'line', label: 'Zeile', type: 'number', width: 60, wide: true }, { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'amount', label: 'Betrag', type: 'money', width: 120 },
          { key: 'side', label: 'S/H', width: 50, wide: true }, { key: 'account', label: 'Konto', width: 70 }, { key: 'contra', label: 'Gegenkonto', width: 90 }, { key: 'taxKey', label: 'BU', width: 50, wide: true }, { key: 'doc1', label: 'Beleg', width: 140, wide: true, className: 'whitespace-nowrap' },
          { key: 'text', label: 'Text', render: (r) => <span className="flex flex-wrap items-center gap-2">{r.text}{r.duplicate && <Badge>Schon gebucht</Badge>}{r.error && <Badge tone="bad">{r.error}</Badge>}</span> },
        ]} />
      </div>
    </section>
  )
}

const states = { new: ['accent', 'Neu'], changed: ['warn', 'Geändert'], same: ['plain', 'Unverändert'], skipped: ['plain', 'Ausgelassen'] } as const
function MasterSample({ check }: { check: NonNullable<Checked['master']> }) {
  return (
    <section>
      <h3 className="font-semibold mb-2">{(Object.keys(states) as (keyof typeof states)[]).filter((k) => check.counts[k]).map((k) => `${check.counts[k].toLocaleString('de-DE')} ${states[k][1].toLowerCase()}`).join(', ')}</h3>
      <div className="border border-line rounded-lg">
        <Table rows={check.sample} rowKey={(r) => r.line} height={420} columns={[
          { key: 'key', label: 'Nummer', width: 110 }, { key: 'name', label: 'Name' }, { key: 'detail', label: 'Einzelheiten', wide: true, className: 'text-muted' }, { key: 'state', label: '', width: 120, render: (r) => <Badge tone={states[r.state][0]}>{states[r.state][1]}</Badge> },
        ]} />
      </div>
    </section>
  )
}
