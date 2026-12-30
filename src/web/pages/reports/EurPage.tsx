import { Fragment, useState } from 'react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, cx, Empty, Page, Segmented, Spacer, Spinner, Stat, Stats, Toolbar } from '../../kit/index.ts'
import { deviation, Exports, percentText } from './parts.tsx'

type Report = Out<'reports', 'eur'>
type Line = Report['lines'][number]

/** Einnahmenüberschussrechnung on the lines of the official form. */
export default function EurPage() {
  const client = useClient()
  const period = usePeriod()
  const [proof, setProof] = useState(false)
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('abschluss:read') && staff && client.profitMethod === 'euer'
  const { data, error } = api.reports.eur.use({ clientId: client.id, fiscalYearId: period.year.id })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const change = (now: number, before: number | undefined) => {
    const d = before ? deviation(now, before) : null
    return d === null ? undefined : `${d > 0 ? '+' : ''}${percentText(d)} % zum Vorjahr`
  }
  return (
    <Page title="Einnahmenüberschuss" hint={`${period.year.name}, Zeilen der Anlage EÜR ${data.formYear}`} actions={<>{mayFile && <Button href="/anlage-euer">Zur Abgabe</Button>}<Exports kind="eur" params={{ proof }} /></>}>
      {client.profitMethod === 'bilanz' && <Callout title="Dieser Mandant bilanziert" actions={<Button size="sm" href="/bilanz">Zur Bilanz</Button>}>Für ihn zählt die Bilanz mit GuV. Die Einnahmenüberschussrechnung dient hier nur zum Vergleich.</Callout>}
      {data.lines.length === 0 ? <Card><Empty title="Noch keine Einnahmen oder Ausgaben">Gezählt wird, was im Jahr bezahlt wurde. Offene Rechnungen bleiben außen vor.</Empty></Card> : (
        <>
          <Stats>
            <Stat label="Betriebseinnahmen" value={formatEuro(data.income)} delta={change(data.income, data.previous?.income)} />
            <Stat label="Betriebsausgaben" value={formatEuro(data.expenses)} delta={change(data.expenses, data.previous?.expenses)} />
            <Stat label={data.profit < 0 ? 'Verlust' : 'Gewinn'} value={formatEuro(data.profit)} delta={change(data.profit, data.previous?.profit)} />
            <Stat label="Nicht abziehbar" value={formatEuro(data.notDeductible)} delta="nicht in den Ausgaben" />
          </Stats>
          {(data.unpaid.count > 0 || data.paidFromBefore.count > 0 || data.notes.length > 0) && (
            <Callout title="Was mitzählt und was nicht">
              {data.unpaid.count > 0 && <div>{data.unpaid.count === 1 ? 'Eine Rechnung' : `${data.unpaid.count} Rechnungen`} über {formatEuro(data.unpaid.amount)} waren am Jahresende nicht bezahlt und fehlen deshalb hier.</div>}
              {data.paidFromBefore.count > 0 && <div>{data.paidFromBefore.count === 1 ? 'Eine Rechnung' : `${data.paidFromBefore.count} Rechnungen`} aus früheren Jahren über {formatEuro(data.paidFromBefore.amount)} wurden in diesem Jahr bezahlt und zählen mit.</div>}
              {data.notes.map((n) => <div key={n}>{n}</div>)}
            </Callout>
          )}
          <Toolbar><Spacer /><Checkbox label="Konten zeigen" checked={proof} onChange={setProof} /></Toolbar>
          <Card flush className="overflow-hidden"><Form data={data} proof={proof} name={period.year.name} /></Card>
        </>
      )}
      {data.tenDays.length > 0 && <TenDays rows={data.tenDays} />}
    </Page>
  )
}

function Form({ data, proof, name }: { data: Report; proof: boolean; name: string }) {
  const [opened, setOpened] = useState<string | null>(null)
  const before = new Map(data.previous?.lines.map((l) => [l.id, l]))
  const all: Line[] = [...data.lines, ...(data.previous?.lines.filter((l) => !data.lines.some((x) => x.id === l.id)).map((l) => ({ ...l, amount: 0, accounts: [] })) ?? [])].sort((a, b) => (a.line ?? 999) - (b.line ?? 999))
  const cells = (now: number, old: number | undefined) => (
    <>
      <td className="text-right whitespace-nowrap">{formatCents(now)}</td>
      <td className="text-right whitespace-nowrap text-muted font-normal max-sm:hidden">{old ? formatCents(old) : ''}</td>
    </>
  )
  const group = (type: Line['type']) => all.filter((l) => l.type === type).map((l) => (
    <Fragment key={l.id}>
      <tr className={cx(!l.deductible && 'text-muted')}>
        <td className="text-faint max-sm:hidden">{l.line}</td>
        <td className="text-faint max-sm:hidden">{l.kz}</td>
        <td><button type="button" className="text-left hover:text-accent" aria-expanded={opened === l.id} onClick={() => setOpened(opened === l.id ? null : l.id)}>{l.label}{!l.deductible && <span className="text-faint"> · zählt nicht zur Summe</span>}</button></td>
        {cells(l.amount, before.get(l.id)?.amount)}
      </tr>
      {(proof || opened === l.id) && l.accounts.map((a) => (
        <tr key={a.nr} className="text-sm text-muted">
          <td className="max-sm:hidden" /><td className="max-sm:hidden" />
          <td className="pl-7!"><Link href={`/konten/${a.nr}`} className="hover:text-text hover:underline">{a.nr} {a.name}</Link></td>
          {cells(a.amount, before.get(l.id)?.accounts.find((x) => x.nr === a.nr)?.amount)}
        </tr>
      ))}
    </Fragment>
  ))
  const heading = (text: string) => <tr className="font-semibold"><td className="max-sm:hidden" /><td className="max-sm:hidden" /><td colSpan={3}>{text}</td></tr>
  const total = (text: string, now: number, old: number | undefined) => <tr className="font-semibold"><td className="max-sm:hidden" /><td className="max-sm:hidden" /><td>{text}</td>{cells(now, old)}</tr>
  return (
    <div className="overflow-x-auto">
      <table className="grid-table [&_td]:h-auto! [&_td]:py-2! [&_td]:align-top">
        <thead><tr><th className="w-14 max-sm:hidden">Zeile</th><th className="w-14 max-sm:hidden">Kz</th><th>Bezeichnung</th><th className="text-right! w-32">{name}</th><th className="text-right! w-32 max-sm:hidden">Vorjahr</th></tr></thead>
        <tbody>
          {heading('Betriebseinnahmen')}
          {group('income')}
          {total('Summe der Betriebseinnahmen', data.income, data.previous?.income)}
          {heading('Betriebsausgaben')}
          {group('expense')}
          {total('Summe der Betriebsausgaben', data.expenses, data.previous?.expenses)}
          {total(data.profit < 0 ? 'Verlust' : 'Gewinn', data.profit, data.previous?.profit)}
          {all.some((l) => l.type === 'info') && <>{heading('Entnahmen und Einlagen')}{group('info')}</>}
        </tbody>
      </table>
    </div>
  )
}

/** § 11 EStG: a person decides, because only the period the payment is for settles it. */
function TenDays({ rows }: { rows: Report['tenDays'] }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const count = api.reports.countEntry.useMutation({ success: 'Zuordnung gespeichert' })
  return (
    <Card title="Zahlungen rund um den Jahreswechsel" flush className="overflow-hidden">
      <p className="px-4 pb-3 text-muted max-w-[90ch]">Regelmäßige Zahlungen aus den letzten und ersten zehn Tagen des Jahres zählen für das Jahr, zu dem sie wirtschaftlich gehören (§ 11 EStG). Das betrifft vor allem die Umsatzsteuer-Vorauszahlung im Januar.</p>
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead><tr><th>Datum</th><th>Konto</th><th className="max-md:hidden">Text</th><th className="text-right!">Betrag</th><th>Zählt für</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.entryId}>
                <td className="whitespace-nowrap">{formatDate(r.date)}</td>
                <td><span className="block truncate max-w-[260px]">{r.account} <span className="text-muted">{r.accountName}</span></span></td>
                <td className="max-md:hidden">{r.text}</td>
                <td className="text-right whitespace-nowrap">{formatCents(r.amount)}</td>
                <td>{mayWrite ? <Segmented label="Zählt für" value={String(r.countsFor)} onChange={(id) => count.mutate({ clientId: client.id, entryId: r.entryId, fiscalYearId: Number(id) })} items={[r.paidIn, r.other].sort((a, b) => a.name.localeCompare(b.name)).map((y) => ({ value: String(y.id), label: y.name }))} /> : [r.paidIn, r.other].find((y) => y.id === r.countsFor)?.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
