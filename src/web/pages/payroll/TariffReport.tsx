import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Output, Select, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { FundNotice } from './FundNotice.tsx'
import { file } from './parts.tsx'
import { fundLabel } from './PensionFunds.tsx'

/** Yearly work for employers of the public service: Leistungsentgelt and the figures for the pension fund. */
export function TariffReport({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.payroll.publicPay.use({ clientId: client.id })
  const pool = api.payroll.bonusPool.use(data?.bonus ? { clientId: client.id, year } : false).data
  if (!data) return <Spinner />
  return (
    <>
      {data.bonus && (pool ? <Bonus key={`${year}:${pool.pool.month}`} year={year} data={pool} /> : <Spinner />)}
      {data.funds.length > 0 && <Funds key={client.id} year={year} funds={data.funds} />}
    </>
  )
}

function Bonus({ year, data }: { year: number; data: Out<'payroll', 'bonusPool'> }) {
  const client = useClient()
  const off = !useCan('lohn:write')
  const { pool } = data
  const [ratings, setRatings] = useState<Record<string, number>>({})
  const [month, setMonth] = useState(pool.month ?? `${year}-12`)
  const save = api.payroll.saveBonusPool.useMutation({ onSuccess: () => setRatings({}) })
  const pay = api.payroll.payBonus.useMutation({ success: (r) => `Für ${r.people} Mitarbeiter in die Bewegungsdaten gestellt` })
  const drop = api.payroll.dropBonus.useMutation({ success: 'Zurückgenommen' })
  const change = (patch: Partial<typeof pool>) => {
    const { month: _, ...rest } = { ...pool, ...patch }
    save.mutate({ clientId: client.id, year, ...rest })
  }
  const paid = pool.month !== null
  const locked = off || paid
  return (
    <Card title={`Leistungsentgelt ${year}`} actions={!off && (paid
      ? !data.settled && <Button size="sm" busy={drop.isPending} onClick={() => drop.mutate({ clientId: client.id, year })}>Auszahlung zurücknehmen</Button>
      : <Form className="flex items-center gap-2" onSubmit={() => pay.mutate({ clientId: client.id, year, month })}><Select aria-label="Auszahlen mit" value={month} onChange={setMonth} options={Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map((m) => ({ value: m, label: `Mit ${formatMonth(m)}` }))} /><Button look="primary" type="submit" busy={pay.isPending} disabled={!data.planned}>Auszahlen</Button></Form>)}>
      <div className="flex flex-col gap-4">
        <Stats>
          <Stat label="Budget" value={<Money cents={data.total} euro />} />
          <Stat label="Verteilt" value={<Money cents={paid ? data.paidTotal : data.planned} euro />} />
          <Stat label="Rest für das nächste Jahr" value={<Money cents={data.total - (paid ? data.paidTotal : data.planned)} euro />} tone={data.rest < 0 ? 'bad' : 'plain'} />
        </Stats>
        <Fields columns={4}>
          <Field label="Anteil in Prozent" hint="§ 18 TVöD: Kommunen 2 %, Bund bis 1 %"><NumberInput value={pool.percent} disabled={locked} onChange={(n) => n !== null && change({ percent: n })} /></Field>
          <Field label={`Monatsentgelte ${year - 1}`} hint={data.months ? `Hier abgerechnet: ${formatEuro(data.earned)}` : pool.base !== null ? undefined : `${year - 1} ist hier nicht abgerechnet. Bitte eintragen.`}><MoneyInput value={pool.base} placeholder={data.earned ? formatEuro(data.earned) : 'fehlt'} disabled={locked} onChange={(base) => change({ base })} /></Field>
          <Field label="Rest aus dem Vorjahr"><MoneyInput value={pool.carry} placeholder={formatEuro(data.before)} disabled={locked} onChange={(carry) => change({ carry })} /></Field>
          <Field label="Verteilung" hint={pool.mode === 'flat' ? 'Wenn es keine Dienst- oder Betriebsvereinbarung gibt' : undefined}><Select value={pool.mode} disabled={locked} onChange={(mode) => change({ mode })} options={{ share: 'Nach Entgelt und Bewertung', flat: '6 % vom Septemberentgelt' }} /></Field>
        </Fields>
        <Table rows={data.rows} rowKey={(r) => r.id} empty={<Empty title="Niemand in einer TVöD-Tabelle">{`Am 30. September ${year} ist niemand nach dem TVöD eingestuft.`}</Empty>} columns={[
          { key: 'name', label: 'Mitarbeiter' }, { key: 'group', label: 'Gruppe', width: 110, wide: true, render: (r) => `${r.group}, Stufe ${r.step}` },
          { key: 'pay', label: 'Entgelt September', type: 'money', width: 150, wide: true, total: true },
          { key: 'rating', label: 'Bewertung in %', width: 130, sortable: false, render: (r) => (pool.mode === 'flat' ? null : <NumberInput aria-label={`Bewertung ${r.name}`} className="h-8!" value={ratings[r.id] ?? r.rating} disabled={locked} onChange={(n) => setRatings({ ...ratings, [r.id]: n ?? 0 })} onBlur={() => r.id in ratings && change({ ratings: { ...pool.ratings, ...ratings } })} />) },
          { key: 'amount', label: paid ? 'Ausgezahlt' : 'Leistungsentgelt', type: 'money', width: 140, total: true, value: (r) => (paid ? r.paid : r.amount) },
        ]} />
        {paid && <p className="text-sm text-muted">{data.settled ? `Mit ${formatMonth(pool.month!)} abgerechnet, Lohnart 1440. Änderungen tragen Sie unter „Bewegungsdaten“ ein.` : `Steht mit Lohnart 1440 in den Bewegungsdaten für ${formatMonth(pool.month!)}.`}</p>}
      </div>
    </Card>
  )
}

type FundItem = Out<'payroll', 'publicPay'>['funds'][number]
/** With several funds one at a time: each has its own lists and its own notice. */
function Funds({ year, funds }: { year: number; funds: FundItem[] }) {
  const [id, setId] = useState(funds[0]!.id)
  const fund = funds.find((f) => f.id === id) ?? funds[0]!
  return (
    <>
      {funds.length > 1 && <Toolbar><Field label="Zusatzversorgungskasse" className="w-full sm:w-[420px]"><Select value={fund.id} onChange={setId} options={funds.map((f) => ({ value: f.id, label: fundLabel(f) }))} /></Field></Toolbar>}
      <Fund year={year} fund={fund} />
      <FundNotice year={year} fund={fund.id} />
    </>
  )
}

function Fund({ year, fund }: { year: number; fund: FundItem }) {
  const client = useClient()
  const { data } = api.payroll.fundYear.use({ clientId: client.id, year, fund: fund.id })
  const money = (key: 'pensionable' | 'levy' | 'levyOwn' | 'capital' | 'capitalOwn' | 'restructuring', label: string, wide = true) => (data?.some((r) => r[key]) ? [{ key, label, type: 'money' as const, width: 130, total: true, wide }] : [])
  return (
    <Card title={`Zusatzversorgung ${year}`} flush actions={data && data.length > 0 && <Output size="sm" files={[{ label: 'CSV', href: file(client.id, `fund?year=${year}&fund=${fund.id}`) }]} />}>
      <Table rows={data} rowKey={(r) => r.id} empty={<Empty title="Noch nichts abgerechnet">Hier stehen die Jahreswerte für die Meldung an die Kasse, sobald ein Monat festgeschrieben ist.</Empty>} columns={[
        { key: 'name', label: 'Mitarbeiter' }, { key: 'months', label: 'Monate', type: 'number', width: 80, wide: true },
        ...money('pensionable', 'ZV-Entgelt', false), ...money('levy', 'Umlage AG'), ...money('levyOwn', 'Umlage AN'), ...money('capital', 'Beitrag AG'), ...money('capitalOwn', 'Beitrag AN'), ...money('restructuring', 'Sanierungsgeld'),
      ]} />
    </Card>
  )
}
