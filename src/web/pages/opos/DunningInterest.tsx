import { FileText, Percent, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Empty, Facts, Money, Sheet, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { query } from './parts.tsx'

type Claim = Out<'opos', 'interestClaims'>[number]
type Statement = Out<'opos', 'interestStatements'>[number]

/** Interest on late payments as a statement of its own, booked to the customer. */
export function DunningInterest() {
  const client = useClient()
  const mayBook = useCan('rewe:write')
  const [date, setDate] = useState<string | null>(today())
  const [payUntil, setPayUntil] = useState<string | null>(null)
  const [flatFee, setFlatFee] = useState(false)
  const [picked, setPicked] = useState<Set<string | number> | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const { data } = api.opos.interestClaims.use(date ? { clientId: client.id, until: date, flatFee } : false)
  const statements = api.opos.interestStatements.use({ clientId: client.id }).data
  const info = api.opos.settings.use({ clientId: client.id }).data
  const create = api.opos.createInterest.useMutation({ success: (r) => (r.ids.length === 1 ? 'Eine Zinsabrechnung ist erstellt und gebucht.' : `${r.ids.length} Zinsabrechnungen sind erstellt und gebucht.`), onSuccess: () => setPicked(null) })
  const chosen = useMemo(() => data?.filter((c) => (picked ? picked.has(c.account) : !c.small && !c.blocked)) ?? [], [data, picked])
  if (!data) return <Spinner />
  const pay = payUntil ?? addDays(date ?? today(), 14)
  const claim = data.find((c) => c.account === current)
  const run = async () => {
    const ok = await confirm({ title: chosen.length === 1 ? 'Eine Zinsabrechnung erstellen?' : `${chosen.length} Zinsabrechnungen erstellen?`, text: `Die Briefe werden abgelegt und mit Datum ${formatDate(date)} als offene Posten gebucht, ohne Umsatzsteuer. Verschickt wird noch nichts.`, action: 'Erstellen und buchen' })
    if (ok) create.mutate({ clientId: client.id, date: date!, until: date!, payUntil: pay, flatFee, accounts: chosen.map((c) => c.account) })
  }
  return (
    <>
      <Toolbar>
        <label className="flex items-center gap-2 text-muted">Zinsen bis <DateInput value={date} onChange={setDate} className="w-32!" /></label>
        <label className="flex items-center gap-2 text-muted">Zahlbar bis <DateInput value={pay} onChange={setPayUntil} className="w-32!" /></label>
        <Checkbox checked={flatFee} onChange={setFlatFee} label="40 € Pauschale je Rechnung" />
        <Spacer />
        {mayBook && data.length > 0 && <Button look="primary" icon={Percent} disabled={chosen.length === 0} busy={create.isPending} onClick={() => void run()}>{chosen.length === 1 ? 'Eine Abrechnung erstellen' : `${chosen.length} Abrechnungen erstellen`}</Button>}
      </Toolbar>
      {info && date && date > info.baseRateUntil && <Callout tone="warn">Der Basiszinssatz ist nur bis {formatDate(info.baseRateUntil)} bekannt. Bitte höchstens bis zu diesem Tag abrechnen.</Callout>}
      <Card flush className="overflow-hidden">
        <Table rows={data} rowKey={(c) => c.account} onRow={(c) => setCurrent(c.account)} current={current} selection={mayBook ? { selected: new Set(chosen.map((c) => c.account)), onChange: setPicked } : undefined}
          empty={<Empty icon={Percent} title="Keine Zinsen offen">Hier stehen Kunden, die zu spät gezahlt haben oder im Verzug sind, soweit die Zinsen noch nicht abgerechnet sind. Verbraucher kommen erst mit der ersten Mahnung in Verzug.</Empty>}
          columns={[
            { key: 'account', label: 'Konto', width: 84, wide: true },
            { key: 'name', label: 'Kunde', render: (c) => <span className="flex flex-wrap items-center gap-x-2 max-md:py-1.5">{c.name}{c.blocked && <Badge>Mahnsperre</Badge>}{c.small && <Badge>unter dem Mindestbetrag</Badge>}</span> },
            { key: 'lines', label: 'Rechnungen', type: 'number', width: 110, wide: true, value: (c) => c.lines.length },
            { key: 'since', label: 'Verzug seit', type: 'date', width: 110, wide: true, value: (c) => c.lines.map((l) => l.from).sort()[0] },
            { key: 'interest', label: 'Zinsen', type: 'money', width: 110, wide: true, total: true },
            { key: 'flatFee', label: 'Pauschale', type: 'money', width: 110, wide: true, render: (c) => <Money cents={c.flatFee} blankZero />, total: true },
            { key: 'total', label: 'Zu zahlen', type: 'money', width: 120, render: (c) => <Money cents={c.total} className="font-medium" />, total: true },
          ]} />
      </Card>
      {statements && statements.length > 0 && <Statements rows={statements} mayBook={mayBook} />}
      {claim && date && <ClaimSheet claim={claim} onClose={() => setCurrent(null)} preview={fileUrl(`opos/${client.id}/interest.pdf?${query({ account: claim.account, date, until: date, payUntil: pay, flatFee: flatFee ? 1 : 0 })}`)} />}
    </>
  )
}

function ClaimSheet({ claim, preview, onClose }: { claim: Claim; preview: string; onClose: () => void }) {
  return (
    <Sheet open size="lg" onClose={onClose} title={claim.name} hint={`${claim.points} Prozentpunkte über dem Basiszinssatz, weil der Kunde ${claim.consumer ? 'Verbraucher' : 'ein Unternehmen'} ist (§ 288 BGB)`} footer={<Button icon={FileText} href={preview}>Brief ansehen</Button>}>
      <div className="grid gap-5">
        <Table rows={claim.lines.flatMap((l) => l.steps.map((s) => ({ ...s, doc1: l.doc1, dueDate: l.dueDate, id: `${l.itemId} ${s.from}` })))} rowKey={(s) => s.id} columns={[
          { key: 'doc1', label: 'Rechnung', sortable: false }, { key: 'dueDate', label: 'Fällig', type: 'date', width: 100, wide: true, sortable: false }, { key: 'from', label: 'Zinsen von', type: 'date', width: 104, sortable: false }, { key: 'to', label: 'bis', type: 'date', width: 100, sortable: false },
          { key: 'days', label: 'Tage', type: 'number', width: 60, wide: true, sortable: false }, { key: 'amount', label: 'Offen', type: 'money', width: 104, wide: true, sortable: false }, { key: 'rate', label: 'Zinssatz', type: 'number', width: 84, wide: true, sortable: false, render: (s) => `${s.rate.toLocaleString('de-DE', { minimumFractionDigits: 2 })} %` }, { key: 'interest', label: 'Zinsen', type: 'money', width: 90, sortable: false },
        ]} />
        <Facts items={[['Verzugszinsen', formatEuro(claim.interest)], ['Pauschale § 288 Abs. 5 BGB', claim.flatFee ? formatEuro(claim.flatFee) : null], ['Zu zahlen', <strong key="t">{formatEuro(claim.total)}</strong>]]} />
        <p className="text-muted">Schon abgerechnete Zeiträume fehlen hier. Auf Zinsen selbst fallen keine Zinsen an (§ 289 BGB), und Umsatzsteuer auch nicht.</p>
      </div>
    </Sheet>
  )
}

function Statements({ rows, mayBook }: { rows: Statement[]; mayBook: boolean }) {
  const client = useClient()
  const cancel = api.opos.cancelInterest.useMutation({ success: 'Die Zinsabrechnung ist storniert.' })
  const takeBack = async (s: Statement) => {
    if (await confirm({ title: `Abrechnung ${s.number} stornieren?`, text: 'Die Buchung wird gelöscht oder, wenn sie festgeschrieben ist, storniert. Die Zinsen lassen sich danach neu abrechnen.', action: 'Stornieren', danger: true })) cancel.mutate({ clientId: client.id, id: s.id })
  }
  return (
    <Card title="Bisherige Zinsabrechnungen" flush className="overflow-hidden">
      <Table rows={rows} rowKey={(s) => s.id} rowClass={(s) => (s.state === 'cancelled' ? 'text-faint' : undefined)} columns={[
        { key: 'number', label: 'Nummer', width: 100 }, { key: 'date', label: 'Datum', type: 'date', width: 104, wide: true }, { key: 'name', label: 'Kunde', render: (s) => <span className="max-md:block max-md:py-1.5">{s.name}</span> }, { key: 'until', label: 'Zinsen bis', type: 'date', width: 104, wide: true },
        { key: 'amount', label: 'Betrag', type: 'money', width: 110, value: (s) => s.interest + s.flatFee },
        { key: 'state', label: 'Stand', width: 110, wide: true, render: (s) => (s.state === 'paid' ? <Badge tone="good">bezahlt</Badge> : s.state === 'cancelled' ? <Badge>storniert</Badge> : <Badge>offen</Badge>) },
        { key: 'do', label: '', width: 130, wide: true, sortable: false, render: (s) => (
          <span className="flex justify-end">
            {s.documentId && <Button size="sm" look="quiet" icon={FileText} href={documentUrl(client.id, s.documentId)}>Brief</Button>}
            {mayBook && s.state === 'open' && <Button size="sm" look="quiet" icon={Undo2} aria-label={`Abrechnung ${s.number} stornieren`} onClick={() => void takeBack(s)} />}
          </span>
        ) },
      ]} />
    </Card>
  )
}
