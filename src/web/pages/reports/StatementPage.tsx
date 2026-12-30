import { Fragment, useState } from 'react'
import { ChevronRight, SlidersHorizontal } from 'lucide-react'
import { Link } from 'wouter'
import { endOfMonth, formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import type { AccountLine, StatementNode } from '~/core/reports/statements.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, cx, DateInput, Empty, Page, Segmented, Select, Spacer, Spinner, Toolbar } from '../../kit/index.ts'
import { FunctionRulesDialog } from './FunctionRules.tsx'
import { Exports } from './parts.tsx'

type Statement = Out<'reports', 'statement'>
type Size = Statement['size']
const sizes: Record<Size, string> = { gross: 'Große Gesellschaft', mittel: 'Mittelgroß', klein: 'Klein', kleinst: 'Kleinst' }

/** Balance sheet and P&L on any day of the year, with the accounts behind every row. */
export default function StatementPage() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [day, setDay] = useState<string | null>(null)
  const [view, setView] = useState<'balance' | 'result'>('balance')
  const [method, setMethod] = useState<'gkv' | 'ukv'>('gkv')
  const [size, setSize] = useState<Size>('gross')
  const [book, setBook] = useState<'hgb' | 'tax'>('hgb')
  const [proof, setProof] = useState(false)
  const [rules, setRules] = useState(false)
  // The bar on top decides the day until somebody types another one; the running year ends today.
  const standard = period.month ? endOfMonth(`${period.month}-01`) : period.year.end
  const to = day && day >= period.year.start && day <= period.year.end ? day : standard > period.year.end ? period.year.end : standard
  const { data, error } = api.reports.statement.use({ clientId: client.id, fiscalYearId: period.year.id, to, method, size, book })
  const params = { to, method, size, book, proof }
  return (
    <Page title="Bilanz und GuV" hint={`zum ${formatDate(to)}${to < period.year.end ? ', Zwischenabschluss' : to > today() ? ', vorläufig' : ''}`} actions={<Exports kind="statement" params={params} />}>
      <Toolbar>
        <Segmented label="Teil" value={view} onChange={setView} items={[{ value: 'balance', label: 'Bilanz' }, { value: 'result', label: 'GuV' }]} />
        <div className="w-32"><DateInput aria-label="Stichtag" value={to} onChange={setDay} reference={period.year.start} /></div>
        <div className="w-44"><Select aria-label="Gliederung" value={size} onChange={setSize} options={sizes} /></div>
        <div className="w-40"><Select aria-label="Buchwerk" value={book} onChange={setBook} options={{ hgb: 'Handelsbilanz', tax: 'Steuerbilanz' }} /></div>
        {view === 'result' && <Segmented label="Verfahren" value={method} onChange={setMethod} items={[{ value: 'gkv', label: 'Gesamtkosten' }, { value: 'ukv', label: 'Umsatzkosten' }]} />}
        {view === 'result' && method === 'ukv' && mayWrite && <Button icon={SlidersHorizontal} onClick={() => setRules(true)}>Zuordnung</Button>}
        <Spacer />
        <Checkbox label="Konten zeigen" checked={proof} onChange={setProof} />
      </Toolbar>
      {error ? <Empty title={error.message} /> : !data ? <Spinner /> : <Body data={data} view={view} proof={proof} euer={client.profitMethod === 'euer'} />}
      {rules && <FunctionRulesDialog onClose={() => setRules(false)} />}
    </Page>
  )
}

function Body({ data, view, proof, euer }: { data: Statement; view: 'balance' | 'result'; proof: boolean; euer: boolean }) {
  if (data.aktiva.length + data.passiva.length + data.guv.filter((n) => !n.sum).length === 0) return <Card><Empty title="Bis zu diesem Tag ist nichts gebucht">Bilanz und GuV entstehen aus den Buchungen. Eine Eröffnungsbilanz und die ersten Buchungen reichen.</Empty></Card>
  const now = formatDate(data.to)
  return (
    <>
      {euer && <Callout title="Dieser Mandant ermittelt den Gewinn mit einer Einnahmenüberschussrechnung" actions={<Button size="sm" href="/euer">Zum Einnahmenüberschuss</Button>}>Die Bilanz hier zeigt nur, was auf den Bestandskonten steht.</Callout>}
      {data.opening === 'carried' && <Callout title="Die Eröffnungsbilanz ist noch nicht gebucht">Gerechnet ist mit den Endbeständen des Vorjahres. Das Vorjahresergebnis steht im Vortrag.</Callout>}
      {data.difference !== 0 && (
        <Callout tone="bad" title={`Aktiva und Passiva unterscheiden sich um ${formatEuro(Math.abs(data.difference))}`}>
          {data.unassigned.map((a) => <div key={a.nr} className="flex gap-3"><Link href={`/konten/${a.nr}`} className="underline">{a.nr} {a.name}</Link><span>{formatCents(a.amount)}</span></div>)}
          Diese Konten gehören zu keiner Bilanzposition. Bitte umbuchen oder dem Konto eine Position geben.
        </Callout>
      )}
      {data.notes.filter((n) => data.difference === 0 || !n.startsWith('Ohne Position')).map((n) => <Callout key={n} tone="warn">{n}</Callout>)}
      {view === 'balance' ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2 items-start">
            <Part title="Aktiva" nodes={data.aktiva} now={now} before={data.previousTo && formatDate(data.previousTo)} total={[data.total.aktiva, data.total.previousAktiva]} proof={proof} badge={data.difference === 0 && <Badge tone="good">Aktiva = Passiva</Badge>} />
            <Part title="Passiva" nodes={data.passiva} now={now} before={data.previousTo && formatDate(data.previousTo)} total={[data.total.passiva, data.total.previousPassiva]} proof={proof} />
          </div>
          {data.terms.length > 0 && <Terms rows={data.terms} />}
        </>
      ) : (
        <Part title={data.method === 'gkv' ? 'Gesamtkostenverfahren, § 275 Abs. 2 HGB' : 'Umsatzkostenverfahren, § 275 Abs. 3 HGB'} nodes={data.guv} now={`bis ${now}`} before={data.previousProfitTo && `bis ${formatDate(data.previousProfitTo)}`} proof={proof} />
      )}
    </>
  )
}

function Part({ title, nodes, now, before, total, proof, badge }: { title: string; nodes: StatementNode[]; now: string; before: string | null; total?: [number, number]; proof: boolean; badge?: React.ReactNode }) {
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const toggle = (key: string) => setOpened((all) => (all.has(key) ? new Set([...all].filter((k) => k !== key)) : new Set([...all, key])))
  const money = (amount: number, previous: number) => (
    <>
      <td className="text-right whitespace-nowrap">{formatCents(amount)}</td>
      <td className="text-right whitespace-nowrap text-muted font-normal max-sm:hidden">{previous ? formatCents(previous) : ''}</td>
    </>
  )
  const account = (a: AccountLine, depth: number, key: string): React.ReactNode => (
    <Fragment key={key}>
      <tr className="text-sm text-muted">
        <td style={{ paddingLeft: 12 + depth * 18 }}>
          {a.members ? <button type="button" className="inline-flex items-center gap-1 text-left hover:text-text" aria-expanded={opened.has(key)} onClick={() => toggle(key)}><ChevronRight size={13} className={cx('transition-transform', opened.has(key) && 'rotate-90')} />{a.nr} {a.name} ({a.members.length})</button> : <Link href={`/konten/${a.nr}`} className="hover:text-text hover:underline">{a.nr} {a.name}</Link>}
        </td>
        {money(a.amount, a.previous)}
      </tr>
      {a.members && opened.has(key) && a.members.map((m) => account(m, depth + 1, `${key}/${m.nr}`))}
    </Fragment>
  )
  const row = (node: StatementNode, depth: number): React.ReactNode => {
    const open = proof || opened.has(node.id)
    return (
      <Fragment key={node.id}>
        <tr className={cx((depth === 0 || node.sum) && 'font-semibold', node.davon && 'text-muted')}>
          <td style={{ paddingLeft: 12 + depth * 18 }}>
            {node.accounts.length > 0 && !proof ? (
              <button type="button" aria-expanded={open} title="Konten zeigen" onClick={() => toggle(node.id)} className="text-left hover:text-accent"><Name node={node} /></button>
            ) : <Name node={node} />}
          </td>
          {money(node.amount, node.previous)}
        </tr>
        {open && node.accounts.map((a) => account(a, depth + 1, `${node.id}/${a.nr}/${a.name}`))}
        {node.children.map((c) => row(c, depth + 1))}
      </Fragment>
    )
  }
  return (
    <Card title={title} flush className="overflow-hidden" actions={badge}>
      <div className="overflow-x-auto">
        <table className="grid-table [&_td]:h-auto! [&_td]:py-[7px]! [&_td]:align-top">
          <thead><tr><th>EUR</th><th className="text-right! w-32">{now}</th><th className="text-right! w-32 max-sm:hidden">{before ?? 'Vorjahr'}</th></tr></thead>
          <tbody>{nodes.map((n) => row(n, 0))}</tbody>
          {total && <tfoot><tr><td>Summe</td>{money(...total)}</tr></tfoot>}
        </table>
      </div>
    </Card>
  )
}
const Name = ({ node }: { node: StatementNode }) => <span className="flex gap-2">{node.no && <span className="shrink-0 min-w-5">{node.no}</span>}<span title={node.basis}>{node.label}</span></span>

const Terms = ({ rows }: { rows: Statement['terms'] }) => (
  <Card title="Restlaufzeiten der Verbindlichkeiten" flush className="overflow-hidden">
    <div className="overflow-x-auto">
      <table className="grid-table">
        <thead><tr><th>§ 268 Abs. 5 HGB</th>{['Gesamt', 'bis 1 Jahr', 'über 1 Jahr', 'davon über 5 Jahre'].map((l) => <th key={l} className="text-right!">{l}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.label}</td>{[r.total, r.short, r.long, r.over5].map((v, i) => <td key={i} className="text-right whitespace-nowrap">{formatCents(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="px-3 py-2.5 text-sm text-muted border-t border-line">Die Laufzeit kommt aus dem Konto. Konten ohne Angabe zählen als bis zu einem Jahr.</p>
  </Card>
)
