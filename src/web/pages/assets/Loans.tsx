import { useState } from 'react'
import { HandCoins, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Chart, confirm, Empty, Facts, Field, Fields, Form, Menu, Money, MoneyInput, Segmented, Sheet, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { LoanForm } from './LoanForm.tsx'

export type LoanDetail = Out<'assets', 'loan'>
const kindNames = { annuity: 'Annuität', linear: 'Gleiche Tilgung', bullet: 'Endfällig' } as const
const percent = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2 })} %`

export function Loans({ onAdd }: { onAdd: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [openId, setOpenId] = useState<number | null>(null)
  const { data } = api.assets.loans.use({ clientId: client.id, fiscalYearId: year.id })
  if (!data) return <Spinner />
  if (!data.length) return <Card><Empty icon={HandCoins} title="Noch kein Darlehen" action={mayWrite && <Button look="primary" onClick={onAdd}>Darlehen anlegen</Button>}>Mit dem Vertrag entstehen Tilgungsplan, Buchungen für Zinsen und Tilgung und die Restlaufzeiten für den Jahresabschluss.</Empty></Card>
  const total = (key: 'rest' | 'repayment' | 'interest') => sum(data.map((l) => l[key]))
  return (
    <>
      <Stats>
        <Stat label={`Restschuld Ende ${year.name}`} value={<Money cents={total('rest')} euro />} />
        <Stat label={`Tilgung ${year.name}`} value={<Money cents={total('repayment')} euro />} />
        <Stat label={`Zinsen ${year.name}`} value={<Money cents={total('interest')} euro />} />
      </Stats>
      <Card flush>
        <Table rows={data} rowKey={(l) => l.id} onRow={(l) => setOpenId(l.id)} current={openId} columns={[
          { key: 'name', label: 'Darlehen', render: (l) => <div className="py-1.5 min-w-36"><div className="font-medium">{l.name}</div><div className="text-sm text-muted">{l.lender} · {l.account}</div></div> },
          { key: 'kind', label: 'Art', wide: true, value: (l) => `${kindNames[l.terms.kind]}, ${percent(l.terms.rate)}`, className: 'text-muted' },
          { key: 'end', label: 'Ende', type: 'date', wide: true },
          { key: 'interest', label: 'Zinsen', type: 'money', wide: true, total: true },
          { key: 'repayment', label: 'Tilgung', type: 'money', wide: true, total: true },
          { key: 'rest', label: 'Restschuld', type: 'money', total: true, className: 'font-medium' },
          { key: 'upTo1', label: 'davon bis 1 Jahr', type: 'money', wide: true, value: (l) => l.remaining.upTo1, total: true },
          { key: 'from1To5', label: '1 bis 5 Jahre', type: 'money', wide: true, value: (l) => l.remaining.from1To5, total: true },
          { key: 'over5', label: 'über 5 Jahre', type: 'money', wide: true, value: (l) => l.remaining.over5, total: true },
        ]} />
      </Card>
      {openId && <LoanSheet key={openId} id={openId} onClose={() => setOpenId(null)} />}
    </>
  )
}

function LoanSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'plan' | 'jahr' | 'daten'>('plan')
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const { data } = api.assets.loan.use({ clientId: client.id, id, fiscalYearId: year.id }, { keepPrevious: false })
  const book = api.assets.bookLoan.useMutation({ success: (r) => `${r.entries} Buchungen`, onSuccess: () => setSelected(new Set()) })
  const remove = api.assets.removeLoan.useMutation({ success: 'Darlehen gelöscht', onSuccess: onClose })
  if (!data) return <Sheet open size="lg" title="Darlehen" onClose={onClose}><Spinner /></Sheet>
  const { loan, rows } = data
  const inYear = rows.filter((r) => r.date >= year.start && r.date <= year.end)
  const due = inYear.filter((r) => !r.booked && r.date <= today())
  const years = [...new Set(rows.map((r) => r.date.slice(0, 4)))]
  const pick = selected.size ? inYear.filter((r) => selected.has(r.date) && !r.booked) : due
  return (
    <Sheet open size="lg" onClose={onClose} title={loan.name} hint={`${loan.lender}${loan.contractNo ? ` · Vertrag ${loan.contractNo}` : ''}`}
      footer={mayWrite && (
        <>
          <Menu align="start" trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
            { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => { if (await confirm({ title: 'Darlehen löschen?', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id }) } },
          ]} />
          <span className="flex-1" />
          <Button icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>
          {pick.length > 0 && <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, id, dates: pick.map((r) => r.date) })}>{pick.length === 1 ? 'Eine Rate buchen' : `${pick.length} Raten buchen`}</Button>}
        </>
      )}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'plan', label: 'Tilgungsplan' }, { value: 'jahr', label: `Abgleich ${year.name}` }, { value: 'daten', label: 'Vertrag' }]} />
      <div className="pt-4">
        {tab === 'plan' && (
          <div className="grid grid-cols-1 gap-4">
            <Chart height={170} labels={years} series={[{ label: 'Restschuld am Jahresende', values: years.map((y) => rows.findLast((r) => r.date.startsWith(y))!.rest) }]} />
            <div><Segmented value={all ? 'all' : 'year'} onChange={(v) => setAll(v === 'all')} label="Zeitraum" items={[{ value: 'year', label: year.name }, { value: 'all', label: 'Ganze Laufzeit' }]} /></div>
            {due.length > 0 && <p className="text-sm text-muted">{due.length === 1 ? 'Eine fällige Rate steht' : `${due.length} fällige Raten stehen`} noch nicht in der Buchführung. Kommen die Raten über den Bankauszug, buchen Sie sie bitte dort.</p>}
            <div className="border border-line rounded-lg overflow-hidden">
              <Table height={all ? 440 : undefined} rows={all ? rows : inYear} empty={<p className="px-4 py-5 text-muted">In {year.name} ist keine Rate fällig.</p>} rowKey={(r) => `${r.date}${r.extra ? 'x' : ''}`} rowClass={(r) => (all && (r.date < year.start || r.date > year.end) ? 'text-muted' : undefined)}
                selection={mayWrite && due.length > 0 ? { selected: selected, onChange: setSelected, disabled: (r) => r.booked || r.date < year.start || r.date > year.end || r.extra } : undefined} columns={[
                  { key: 'date', label: 'Fällig', type: 'date', sortable: false },
                  { key: 'interest', label: 'Zinsen', type: 'money', sortable: false },
                  ...(rows.some((r) => r.fee) ? [{ key: 'fee', label: 'Gebühr', type: 'money' as const, sortable: false, wide: true }] : []),
                  { key: 'repayment', label: 'Tilgung', type: 'money', sortable: false },
                  { key: 'rate', label: 'Rate', type: 'money', sortable: false, wide: true, value: (r) => r.interest + r.repayment + r.fee },
                  { key: 'rest', label: 'Restschuld', type: 'money', sortable: false },
                  { key: 'booked', label: '', sortable: false, render: (r) => (r.extra ? <Badge>Sondertilgung</Badge> : r.booked ? <Badge tone="good">gebucht</Badge> : r.date <= today() && r.date >= year.start ? <Badge tone="warn">offen</Badge> : null) },
                ]} />
            </div>
          </div>
        )}
        {tab === 'jahr' && <YearCheck data={data} mayWrite={mayWrite} />}
        {tab === 'daten' && (
          <Facts items={[
            ['Betrag', <Money key="a" cents={loan.terms.amount} euro />], ['Ausgezahlt', formatDate(loan.terms.payout)], ['Disagio', loan.terms.disagio ? <Money key="d" cents={loan.terms.disagio} euro /> : null], ['Art', kindNames[loan.terms.kind]],
            ['Zinssatz', percent(loan.terms.rate)], ['Zinsänderungen', loan.terms.rates.length ? loan.terms.rates.map((r) => `${percent(r.rate)} ab ${formatDate(r.from)}`).join(', ') : null], ['Zinsbindung bis', formatDate(loan.terms.fixedUntil)], ['Zinstage', loan.terms.dayCount],
            ['Erste Rate', formatDate(loan.terms.first)], ['Ende', formatDate(loan.terms.end)], ['Übernommen zum', loan.terms.opening && `${formatDate(loan.terms.opening.date)} mit ${formatEuro(loan.terms.opening.rest)}`],
            ['Konten', [loan.account, loan.interestAccount, loan.feeAccount, loan.moneyAccount].filter(Boolean).join(', ')], ['Zweck', loan.purpose], ['Sicherheit', loan.collateral], ['Gesichert mit', loan.secured ? <Money key="s" cents={loan.secured} euro /> : null],
            ['Vertrag', loan.documentId && <a key="v" className="text-accent" href={documentUrl(client.id, loan.documentId)} target="_blank" rel="noreferrer">Öffnen</a>], ['Notiz', loan.notes],
          ]} />
        )}
      </div>
      {editing && <LoanForm loan={loan} onClose={() => setEditing(false)} />}
    </Sheet>
  )
}

/** Plan, books and the yearly statement of the bank side by side. */
function YearCheck({ data, mayWrite }: { data: LoanDetail; mayWrite: boolean }) {
  const client = useClient()
  const { year } = usePeriod()
  const { plan, ledger, planOnAccounts, statement, accrued } = data.comparison
  const [draft, setDraft] = useState<{ rest: number | null; interest: number | null; fees: number | null }>(statement ?? { rest: null, interest: null, fees: null })
  const save = api.assets.saveLoanStatement.useMutation({ success: 'Jahresauszug gespeichert' })
  const accrue = api.assets.accrueLoan.useMutation({ success: (r) => `${formatEuro(r.amount)} abgegrenzt${r.reversed ? ' und im neuen Jahr zurückgebucht' : ''}` })
  const rows = [
    { key: 'rest', label: 'Restschuld am Jahresende', plan: planOnAccounts.rest, ledger: ledger.rest, bank: statement && !planOnAccounts.others ? statement.rest : null },
    { key: 'interest', label: 'Zinsen des Jahres', plan: planOnAccounts.interest, ledger: ledger.interest, bank: statement && !planOnAccounts.others ? statement.interest + statement.fees : null },
  ]
  const bankDiff = statement ? statement.rest - plan.rest : 0
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="border border-line rounded-lg overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.key} columns={[
          { key: 'label', label: '', sortable: false },
          { key: 'plan', label: 'Plan', type: 'money', sortable: false },
          { key: 'ledger', label: 'Buchführung', type: 'money', sortable: false },
          { key: 'bank', label: 'Bank', type: 'money', sortable: false, wide: true },
          { key: 'diff', label: 'Unterschied', type: 'money', sortable: false, render: (r) => (r.ledger === r.plan ? <Badge tone="good">stimmt</Badge> : <Money cents={r.ledger - r.plan} signed className="text-warn" />) },
        ]} />
      </div>
      {planOnAccounts.others && <p className="text-sm text-muted">Auf den Konten stehen auch andere Darlehen. Plan und Buchführung zeigen deshalb alle zusammen. Für dieses Darlehen allein: Restschuld {formatEuro(plan.rest)}, Zinsen {formatEuro(plan.interest)}.</p>}
      {data.disagio > 0 && <p className="text-sm text-muted">Vom Disagio sind {formatEuro(data.disagio)} noch nicht verteilt. Der Abschreibungslauf bucht den Anteil jedes Jahres.</p>}
      <Form className="grid grid-cols-1 gap-3" onSubmit={() => draft.rest !== null && draft.interest !== null && save.mutate({ clientId: client.id, id: data.loan.id, fiscalYearId: year.id, rest: draft.rest, interest: draft.interest, fees: draft.fees ?? 0 })}>
        <h3 className="font-semibold">Jahresauszug der Bank</h3>
        <Fields columns={3}>
          <Field label="Restschuld"><MoneyInput disabled={!mayWrite} value={draft.rest} onChange={(rest) => setDraft({ ...draft, rest })} /></Field>
          <Field label="Zinsen"><MoneyInput disabled={!mayWrite} value={draft.interest} onChange={(interest) => setDraft({ ...draft, interest })} /></Field>
          <Field label="Gebühren"><MoneyInput disabled={!mayWrite} value={draft.fees} onChange={(fees) => setDraft({ ...draft, fees })} /></Field>
        </Fields>
        {mayWrite && <div><Button type="submit" busy={save.isPending} disabled={draft.rest === null || draft.interest === null}>Speichern</Button></div>}
        {statement && (bankDiff === 0 && statement.interest === plan.interest
          ? <Callout tone="good" title="Der Auszug der Bank stimmt mit dem Plan überein." />
          : <Callout tone="warn" title="Der Auszug weicht vom Plan ab">{[bankDiff !== 0 && `Restschuld ${formatEuro(bankDiff)}`, statement.interest !== plan.interest && `Zinsen ${formatEuro(statement.interest - plan.interest)}`].filter(Boolean).join(', ')}. Oft liegt es am Tag der Wertstellung, an einer Zinsänderung oder an einer Sondertilgung. Bitte den Vertrag oben anpassen.</Callout>)}
      </Form>
      {accrued > 0 && (
        <Callout tone="plain" title={`Aufgelaufene Zinsen am ${formatDate(year.end)}: ${formatEuro(accrued)}`} actions={mayWrite && <Button size="sm" busy={accrue.isPending} onClick={() => accrue.mutate({ clientId: client.id, id: data.loan.id, fiscalYearId: year.id })}>Abgrenzen</Button>}>
          Zinsen seit der letzten Rate gehören noch in dieses Jahr. Im neuen Jahr wird die Buchung wieder aufgehoben.
        </Callout>
      )}
    </div>
  )
}
