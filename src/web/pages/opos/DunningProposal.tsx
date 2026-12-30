import { BellRing, FileText } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import type { Skip } from '~/core/opos/dunning.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Empty, Facts, Money, Sheet, Spacer, Spinner, Table, toast, Toolbar } from '../../kit/index.ts'
import { levelNames, query } from './parts.tsx'

type Letter = Out<'opos', 'dunningPreview'>['letters'][number]

const reasons: Record<Skip, string> = {
  partner: 'Mahnsperre beim Kunden', item: 'Posten gesperrt oder ausgenommen', collection: 'An Inkasso oder Anwalt übergeben', early: 'Noch nicht lange genug überfällig', waiting: 'Frist der letzten Mahnung läuft noch', done: 'Dritte Mahnung ist raus', small: 'Unter dem Mindestbetrag', credit: 'Guthaben deckt den Rückstand',
}

const overLimit = (l: Letter) => l.creditLimit !== null && l.balance > l.creditLimit

export function DunningProposal({ onCreated, onHistory }: { onCreated: (runId: number) => void; onHistory: () => void }) {
  const client = useClient()
  const mayDun = useCan('bank:write')
  const [date, setDate] = useState<string | null>(today())
  const [left, setLeft] = useState(new Set<string | number>())
  const [without, setWithout] = useState<number[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const { data } = api.opos.dunningPreview.use(date ? { clientId: client.id, date, without } : false)
  const info = api.opos.settings.use({ clientId: client.id }).data
  const create = api.opos.createRun.useMutation({ success: (r) => (r.letters === 1 ? 'Eine Mahnung ist erstellt.' : `${r.letters} Mahnungen sind erstellt.`), onSuccess: (r) => onCreated(r.id) })
  const block = api.opos.savePartner.useMutation({ success: (_, i) => (i.dunningBlocked ? 'Mahnsperre gesetzt.' : 'Mahnsperre aufgehoben.') })
  const chosen = useMemo(() => data?.letters.filter((l) => !left.has(l.account)) ?? [], [data, left])
  if (!data) return <Spinner />
  const levelBadge = (level: number) => <Badge tone={level >= 3 ? 'bad' : level === 2 ? 'warn' : 'plain'}>{info?.settings.levels[level - 1]?.title ?? level}</Badge>
  // An item left out by hand may take its whole letter off the list; the sheet then closes.
  const letter = data.letters.find((l) => l.account === current)
  const run = async () => {
    const ok = await confirm({ title: chosen.length === 1 ? 'Eine Mahnung erstellen?' : `${chosen.length} Mahnungen erstellen?`, text: `Die Briefe mit Datum ${formatDate(date)} werden abgelegt und die Mahnstufen erhöht. Verschickt wird noch nichts. Der Lauf lässt sich zurücknehmen.`, action: 'Erstellen' })
    if (ok) create.mutate({ clientId: client.id, date: date!, accounts: chosen.map((l) => l.account), without })
  }
  return (
    <>
      <Toolbar>
        <label className="flex items-center gap-2 text-muted">Briefdatum <DateInput value={date} onChange={setDate} className="w-32!" /></label>
        {without.length > 0 && <Button look="quiet" onClick={() => setWithout([])}>{without.length} ausgenommene Posten wieder aufnehmen</Button>}
        <Spacer />
        {mayDun && data.letters.length > 0 && <Button look="primary" icon={BellRing} disabled={chosen.length === 0} busy={create.isPending} onClick={() => void run()}>{chosen.length === 1 ? 'Eine Mahnung erstellen' : `${chosen.length} Mahnungen erstellen`}</Button>}
      </Toolbar>
      {info && date && date > info.baseRateUntil && <Callout tone="warn">Der Basiszinssatz ist nur bis {formatDate(info.baseRateUntil)} bekannt. Danach rechnet der Vorschlag mit {info.baseRate.toLocaleString('de-DE')} % weiter.</Callout>}
      <Card flush className="overflow-hidden">
        <Table rows={data.letters} rowKey={(l) => l.account} onRow={(l) => setCurrent(l.account)} current={current}
          selection={mayDun ? { selected: new Set(chosen.map((l) => l.account)), onChange: (s) => setLeft(new Set(data.letters.map((l) => l.account).filter((a) => !s.has(a)))) } : undefined}
          empty={<Empty icon={BellRing} title="Keine Mahnung fällig" action={<Button onClick={onHistory}>Bisherige Mahnungen</Button>}>Am {formatDate(date)} ist kein Kunde weit genug im Rückstand. Ab wann gemahnt wird, steht in den Einstellungen.</Empty>}
          columns={[
            { key: 'account', label: 'Konto', width: 84, wide: true },
            { key: 'name', label: 'Kunde', render: (l) => <span className="flex flex-wrap items-center gap-x-2 max-md:py-1.5">{l.name}{overLimit(l) && <Badge tone="bad">Limit überschritten</Badge>}<span className="md:hidden">{levelBadge(l.level)}</span></span> },
            { key: 'level', label: 'Stufe', width: 146, wide: true, render: (l) => levelBadge(l.level) },
            { key: 'days', label: 'Tage', type: 'number', width: 70, wide: true, value: (l) => Math.max(...l.lines.map((x) => x.days)) },
            { key: 'open', label: 'Offen', type: 'money', width: 116, wide: true, total: true },
            { key: 'interest', label: 'Zinsen', type: 'money', width: 96, wide: true, render: (l) => <Money cents={l.interest} blankZero />, total: true },
            { key: 'fee', label: 'Gebühren', type: 'money', width: 96, wide: true, value: (l) => l.fee + l.flatFee, render: (l) => <Money cents={l.fee + l.flatFee} blankZero />, total: true },
            { key: 'total', label: 'Zu zahlen', type: 'money', width: 120, render: (l) => <Money cents={l.total} className="font-medium" />, total: true },
            { key: 'send', label: 'Versand', width: 90, wide: true, value: (l) => (l.email && info?.mailReady ? 'E-Mail' : 'Brief') },
          ]} />
      </Card>
      {data.skipped.length > 0 && (
        <Card title="Überfällig, aber nicht dabei" flush className="overflow-hidden">
          <Table rows={data.skipped} rowKey={(s) => s.account} columns={[
            { key: 'account', label: 'Konto', width: 84, wide: true }, { key: 'name', label: 'Kunde', render: (s) => <span className="max-md:block max-md:py-1.5">{s.name}</span> }, { key: 'reason', label: 'Grund', value: (s) => reasons[s.reason] }, { key: 'days', label: 'Tage', type: 'number', width: 70, wide: true }, { key: 'open', label: 'Überfällig', type: 'money', width: 120 },
            { key: 'do', label: '', width: 140, wide: true, render: (s) => s.reason === 'partner' && mayDun && <Button size="sm" look="quiet" onClick={() => block.mutate({ clientId: client.id, account: s.account, dunningBlocked: false })}>Sperre aufheben</Button> },
          ]} />
        </Card>
      )}
      {letter && date && (
        <LetterSheet letter={letter} title={info?.settings.levels[letter.level - 1]?.title ?? 'Mahnung'} onClose={() => setCurrent(null)} mayDun={mayDun}
          preview={fileUrl(`opos/${client.id}/letter.pdf?${query({ account: letter.account, date, without: without.join(',') })}`)}
          onLeaveOut={(id) => (setWithout([...without, id]), toast('Der Posten bleibt in diesem Lauf außen vor.'))}
          onBlock={() => block.mutate({ clientId: client.id, account: letter.account, dunningBlocked: true })} />
      )}
    </>
  )
}

function LetterSheet({ letter, title, preview, mayDun, onClose, onLeaveOut, onBlock }: { letter: Letter; title: string; preview: string; mayDun: boolean; onClose: () => void; onLeaveOut: (id: number) => void; onBlock: () => void }) {
  return (
    <Sheet open onClose={onClose} size="lg" title={letter.name} hint={`${title}, zahlbar bis ${formatDate(letter.payUntil)}`}
      footer={<>{mayDun && <Button onClick={onBlock}>Mahnsperre setzen</Button>}<Button icon={FileText} href={preview}>Brief ansehen</Button></>}>
      <div className="grid gap-5">
        <Table rows={letter.lines} rowKey={(l) => l.itemId} columns={[
          ...(mayDun ? [{ key: 'in', label: '', width: 40, sortable: false, render: (l: Letter['lines'][number]) => l.open > 0 && <Checkbox checked label={<span className="sr-only">Mahnen</span>} onChange={() => onLeaveOut(l.itemId)} /> }] : []),
          { key: 'doc1', label: 'Rechnung', render: (l) => l.doc1 ?? (l.open < 0 ? 'Guthaben' : l.text) },
          { key: 'dueDate', label: 'Fällig', type: 'date', width: 100 },
          { key: 'level', label: 'Stufe', width: 170, wide: true, render: (l) => (l.open < 0 ? null : l.level > l.levelBefore ? `${levelNames[l.level]}` : <span className="text-muted">{levelNames[l.level]}, schon verschickt</span>) },
          { key: 'interest', label: 'Zinsen', type: 'money', width: 90, wide: true, render: (l) => <Money cents={l.interest} blankZero /> },
          { key: 'open', label: 'Offen', type: 'money', width: 110, render: (l) => <Money cents={l.open} signed /> },
        ]} />
        {overLimit(letter) && <Callout tone="warn" title="Kreditlimit überschritten">Auf dem Konto sind {formatEuro(letter.balance)} offen, das Limit liegt bei {formatEuro(letter.creditLimit!)}. Vielleicht vorerst nur noch gegen Vorkasse liefern.</Callout>}
        <Facts items={[
          ['Offene Rechnungen', formatEuro(letter.open)],
          ['Verzugszinsen', letter.interest > 0 ? formatEuro(letter.interest) : null],
          ['Mahngebühr', letter.fee > 0 ? formatEuro(letter.fee) : null],
          ['Pauschale § 288 Abs. 5 BGB', letter.flatFee > 0 ? formatEuro(letter.flatFee) : null],
          ['Zu zahlen', <strong key="t">{formatEuro(letter.total)}</strong>],
        ]} />
        {sum(letter.lines.map((l) => l.interest)) > 0 && <p className="text-muted">{letter.points} Prozentpunkte über dem Basiszinssatz, weil der Kunde {letter.consumer ? 'Verbraucher' : 'ein Unternehmen'} ist. Zinsen laufen ab {[...new Set(letter.lines.flatMap((l) => (l.interestFrom ? [formatDate(l.interestFrom)] : [])))].join(', ')}.</p>}
      </div>
    </Sheet>
  )
}
