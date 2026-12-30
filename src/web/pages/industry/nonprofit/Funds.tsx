import { useState } from 'react'
import { PiggyBank, Plus } from 'lucide-react'
import { fundsRows, type FundsRow, reserveKinds, useKinds } from '~/core/industry/nonprofit/funds.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, cx, Empty, Facts, Money, Select, Sheet, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { sumRow, useRange } from '../../costing/shared.tsx'
import { ReserveDialog, ReserveSheet } from './Reserves.tsx'
import { Tools } from './shared.tsx'

type Data = Out<'industry', 'npFunds'>
type Reserve = Data['reserves'][number]

/** Mittelverwendungsrechnung, the reserves of § 62 AO and what may still be put aside. */
export default function Funds() {
  const { clientId, fiscalYearId } = useRange()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npFunds.use({ clientId, fiscalYearId })
  const book = api.industry.npBookReserves.useMutation({ success: 'Rücklagen gebucht' })
  const [shown, setShown] = useState<number | null>(null)
  const [dialog, setDialog] = useState<'new' | 'accounts' | null>(null)
  if (!data) return <Spinner />
  const { statement: s } = data
  const free = data.free.at(-1)!
  const reserve = data.reserves.find((r) => r.id === shown)
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setDialog('new')}>Rücklage anlegen</Button>
  return (
    <>
      <Toolbar><p className="text-muted">Stand {formatDate(year.end)}</p><Spacer /><Tools report="mittel" />{add}</Toolbar>
      {s.overdue > 0 && <Callout tone="bad" title={`${formatEuro(s.overdue)} nicht rechtzeitig verwendet`}>Das Geld stammt aus {data.year - 2} oder früher und hätte bis Ende {data.year} verwendet werden müssen (§ 55 Abs. 1 Nr. 5 AO). Bilden Sie eine Rücklage, wenn die Voraussetzungen vorliegen, oder stimmen Sie eine Frist mit dem Finanzamt ab (§ 63 Abs. 4 AO).{data.firstYear && ' Ein Vorjahr ist hier nicht gebucht, deshalb zählt alles aus der Zeit davor als überfällig.'}</Callout>}
      {data.bookable && data.unbooked > 0 && <Callout tone="warn" title={data.unbooked === 1 ? 'Eine Bewegung ist nicht gebucht' : `${data.unbooked} Bewegungen sind nicht gebucht`} actions={mayWrite && <Button size="sm" busy={book.isPending} onClick={() => book.mutate({ clientId, fiscalYearId })}>Rücklagen buchen</Button>}>Die Buchung stellt den Betrag im Eigenkapital um. Das Ergebnis ändert sich nicht.</Callout>}
      <Stats>
        <Stat label="Noch zu verwenden" value={<Money cents={s.rest} euro signed />} delta={s.duty ? 'mit Frist' : 'ohne Frist'} tone={s.overdue > 0 ? 'bad' : 'plain'} />
        <Stat label="In Rücklagen" value={<Money cents={s.reserves} euro />} delta={`${data.reserves.filter((r) => r.amount > 0).length} Rücklagen`} />
        <Stat label={`Freie Rücklage ${data.year} noch möglich`} value={<Money cents={Math.max(0, free.available - free.used)} euro />} delta={free.over > 0 ? `${formatEuro(free.over)} zu viel zugeführt` : `${formatEuro(free.used)} zugeführt`} tone={free.over > 0 ? 'bad' : 'plain'} />
        <Stat label={`Einnahmen ${data.year}`} value={<Money cents={data.income} euro />} delta={`Pflicht zur zeitnahen Verwendung über ${formatEuro(data.limit)}`} />
      </Stats>
      <Card flush title="Rücklagen">
        <Table<Reserve>
          rows={data.reserves} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)}
          empty={<Empty icon={PiggyBank} title="Noch keine Rücklagen" action={add}>Rücklagen halten Geld für ein Vorhaben oder für schlechte Zeiten zurück, ohne die Gemeinnützigkeit zu gefährden. Das Finanzamt verlangt ein Verzeichnis, und das führen Sie hier.</Empty>}
          columns={[
            { key: 'name', label: 'Rücklage', width: 240, render: (r) => <span className="block py-1.5">{r.name}<span className="block text-sm text-muted">{reserveKinds[r.kind].law}</span></span> },
            { key: 'reason', label: 'Zweck und Zeitplan', wide: true, sortable: false, render: (r) => <span className="text-muted">{r.reason}</span> },
            { key: 'until', label: 'Bis', type: 'date', wide: true, render: (r) => r.until && <span className="inline-flex items-center gap-2">{formatDate(r.until)}{r.late && <Badge tone="warn">Vorbei</Badge>}</span> },
            { key: 'goal', label: 'Ziel', type: 'money', wide: true },
            { key: 'amount', label: 'Stand', type: 'money', total: true },
          ]}
        />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card flush title="Mittelverwendungsrechnung" actions={<Button size="sm" onClick={() => setDialog('accounts')}>Konten einordnen</Button>}>
          <Table<FundsRow>
            rows={fundsRows(s, data.year)} rowKey={(r) => r.label} rowClass={(r) => (r.sum ? sumRow : undefined)}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false, render: (r) => <span className={cx('block py-1', r.part && 'pl-4 text-muted', r.late && 'text-bad!')}>{r.label}</span> },
              { key: 'amount', label: 'Betrag', type: 'money', sortable: false, render: (r) => <Money cents={r.amount} signed={r.sum} className={cx(r.late && 'text-bad')} /> },
            ]}
          />
          {!s.duty && <p className="px-4 pt-3 pb-4 text-sm text-muted">Bis {formatEuro(data.limit)} Einnahmen im Jahr gibt es keine Frist für die Verwendung (§ 55 Abs. 1 Nr. 5 Satz 4 AO).</p>}
        </Card>
        <Card title={`Höchstbetrag der freien Rücklage ${data.year}`}>
          <Facts items={[
            ['Ein Drittel des Überschusses der Vermögensverwaltung', formatEuro(data.maximum.third)],
            [`${data.percent} % der übrigen Mittel von ${formatEuro(data.maximum.base)}`, formatEuro(data.maximum.share)],
            ...(free.carried ? [['Aus den zwei Vorjahren nicht genutzt', formatEuro(free.carried)] as [string, string]] : []),
            ...(free.shares ? [['Für Gesellschaftsrechte verwendet', formatEuro(-free.shares)] as [string, string]] : []),
            ...(free.overhang ? [['Gesellschaftsrechte früherer Jahre', formatEuro(-free.overhang)] as [string, string]] : []),
            [<b key="a">Verfügbar</b>, <b key="v">{formatEuro(free.available)}</b>], ['Zugeführt', formatEuro(free.used)],
          ]} />
          <p className="mt-3 text-sm text-muted">§ 62 Abs. 1 Nr. 3 AO. Was in einem Jahr offen bleibt, lässt sich in den zwei Jahren danach nachholen. Zu den übrigen Mitteln zählen die Einnahmen des ideellen Bereichs und die Überschüsse der Zweck- und Geschäftsbetriebe.</p>
        </Card>
      </div>
      {!data.bookable && data.reserves.length > 0 && <p className="text-sm text-muted">Bei einer Einnahmenüberschussrechnung werden Rücklagen nicht gebucht. Das Verzeichnis ist der Nachweis, legen Sie es zu den Unterlagen des Jahres.</p>}
      {reserve && <ReserveSheet reserve={reserve} room={reserve.kind === 'frei' ? Math.max(0, free.available - free.used) : null} onClose={() => setShown(null)} />}
      {dialog === 'new' && <ReserveDialog onClose={() => setDialog(null)} onSaved={setShown} />}
      {dialog === 'accounts' && <Accounts rows={data.accounts} onClose={() => setDialog(null)} />}
    </>
  )
}

/** Which assets and debts serve the purposes, and which are money still to spend. */
function Accounts({ rows, onClose }: { rows: Data['accounts']; onClose: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const save = api.industry.npSetUse.useMutation({ success: 'Zugeordnet' })
  return (
    <Sheet open size="lg" title="Konten einordnen" hint="Anlagen und ihre Darlehen dienen dem Zweck, Geld sind Mittel. Ändern Sie, was hier anders ist." onClose={onClose}>
      <Table
        rows={rows} rowKey={(a) => a.account}
        empty={<Empty title="Keine Bestände">Am Ende des Jahres steht auf keinem Bestandskonto ein Betrag.</Empty>}
        columns={[
          { key: 'account', label: 'Konto', width: 74 }, { key: 'name', label: 'Bezeichnung' },
          { key: 'use', label: 'Einordnung', sortable: false, width: 200, render: (a) => (mayWrite ? <span className="block py-1"><Select aria-label={`Einordnung von ${a.name}`} value={a.use} onChange={(use) => save.mutate({ clientId, account: a.account, use })} options={useKinds} /></span> : useKinds[a.use]) },
          { key: 'amount', label: 'Betrag', type: 'money', total: true, render: (a) => <Money cents={a.amount} signed /> },
        ]}
      />
    </Sheet>
  )
}
