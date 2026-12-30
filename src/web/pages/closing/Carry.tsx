import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, Empty, Page, Spinner, Switch, Table } from '../../kit/index.ts'
import { Hint, useYear } from './parts.tsx'

type Row = Out<'closing', 'carry'>['own']['differences'][number]

/** Closing balances of one year are the opening balances of the next (§ 252 Abs. 1 Nr. 1 HGB). */
export default function Carry() {
  const { key, client, year, mayWork } = useYear()
  const { data, error } = api.closing.carry.use(key)
  const save = api.closing.saveCarry.useMutation({ success: 'Gespeichert' })
  const carry = api.closing.carryForward.useMutation({ success: (r) => (r.changes ? `${r.changes} Vorträge gebucht oder angepasst` : 'Es war schon alles vorgetragen') })
  if (error) return <Page title="Saldenvortrag"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const set = (change: Partial<typeof data.settings>) => save.mutate({ clientId: client.id, ...data.settings, ...change })
  const run = (fiscalYearId: number) => carry.mutate({ clientId: client.id, fiscalYearId })
  return (
    <Page title="Saldenvortrag" narrow>
      {data.before && <Differences title={`${data.before.name} nach ${data.own.name}`} rows={data.before.differences} busy={carry.isPending} onRun={mayWork && year.status === 'open' ? () => run(data.before!.id) : undefined} />}
      <Differences title={`${data.own.name} ins Folgejahr`} rows={data.own.differences} busy={carry.isPending} onRun={mayWork ? () => run(data.own.id) : undefined} />
      <Card title="Einstellungen">
        <div className="grid gap-4">
          <Switch disabled={!mayWork} checked={data.settings.autoCarry} onChange={(autoCarry) => set({ autoCarry })} label="Vortrag aktuell halten" hint="Ändert sich im alten Jahr etwas, zieht das Programm die Eröffnung des neuen innerhalb einer Minute nach. Festgeschriebenes bleibt stehen, dazu kommt eine Korrektur." />
          <Switch disabled={!mayWork} checked={data.settings.keepVatAccounts} onChange={(keepVatAccounts) => set({ keepVatAccounts })} label="Umsatzsteuerkonten einzeln vortragen" hint="Sonst gehen alle Steuerkonten zusammen auf „Umsatzsteuer Vorjahr“." />
        </div>
      </Card>
      <Hint>Vorgetragen werden Sach- und Personenkonten gegen 9000, 9008 und 9009. Das Ergebnis geht bei Kapitalgesellschaften in den Gewinn- oder Verlustvortrag, bei Personengesellschaften nach dem Schlüssel auf die Kapitalkonten, bei Einzelunternehmen auf das Kapital. Privatkonten werden dabei geschlossen.</Hint>
    </Page>
  )
}

const books = { all: '', hgb: 'Handelsbilanz', tax: 'Steuerbilanz' }
const Differences = ({ title, rows, busy, onRun }: { title: string; rows: Row[]; busy: boolean; onRun?: () => void }) => (
  <Card title={<>{title} {rows.length === 0 && <Badge tone="good">stimmt überein</Badge>}</>} flush={rows.length > 0} actions={rows.length > 0 && onRun && <Button look="primary" size="sm" busy={busy} onClick={onRun}>Vortragen</Button>}>
    {rows.length === 0 ? <p className="text-muted">Jeder Anfangsbestand entspricht dem Endbestand des Vorjahres.</p> : (
      <Table rows={rows} rowKey={(r) => r.book + r.account} height={420} columns={[
        { key: 'account', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung', render: (r) => <>{r.name} {books[r.book] && <Badge>{books[r.book]}</Badge>}</> }, { key: 'target', label: 'Endbestand', type: 'money', width: 124 }, { key: 'opening', label: 'Vorgetragen', type: 'money', width: 124 }, { key: 'difference', label: 'Differenz', type: 'money', width: 124, wide: true, value: (r) => r.target - r.opening },
      ]} />
    )}
  </Card>
)
