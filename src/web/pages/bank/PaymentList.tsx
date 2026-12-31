import { AlertTriangle, ListChecks, MoreHorizontal, Trash2, UserCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, confirm, Empty, Menu, Money, Spacer, Table } from '../../kit/index.ts'
import { ExportDialog, type PayPart } from './ExportDialog.tsx'
import { inCurrency, type Payment, purposeNames, State, sumsText, type Wages } from './parts.tsx'
import { PaymentSheet } from './PaymentSheet.tsx'

export function PaymentList({ list, wages, onPropose, onNew, onExported }: { list: Payment[] | undefined; wages: Wages[]; onPropose: () => void; onNew: () => void; onExported: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const mayCommit = useCan('bank:commit')
  const { data: settings } = api.bank.settings.use({ clientId: client.id })
  const [selected, setSelected] = useState(new Set<string | number>())
  const [open, setOpen] = useState<number | null>(null)
  const [exporting, setExporting] = useState<PayPart[] | null>(null)
  useEffect(() => list && setSelected((old) => new Set([...old].filter((id) => list.some((p) => p.id === id)))), [list])
  // Without a choice the buttons mean the whole list.
  const chosen = (list ?? []).filter((p) => selected.size === 0 || selected.has(p.id))
  const waiting = chosen.filter((p) => p.status === 'open' && !p.checks.some((c) => c.level === 'block'))
  const ready = chosen.filter((p) => p.status === 'approved')
  const approve = api.bank.approve.useMutation({ success: (r) => (r.count === 1 ? 'Eine Zahlung freigegeben.' : `${r.count} Zahlungen freigegeben.`) })
  const unapprove = api.bank.unapprove.useMutation({ success: 'Die Freigabe ist zurückgenommen.' })
  const request = api.bank.requestRelease.useMutation({ success: 'Der Mandant bekommt die Liste zur Freigabe.' })
  const remove = api.bank.removePayments.useMutation({ success: (r) => (r.count === 1 ? 'Zahlung gelöscht.' : `${r.count} Zahlungen gelöscht.`), onSuccess: () => setSelected(new Set()) })
  const ids = (rows: Payment[]) => ({ clientId: client.id, ids: rows.map((p) => p.id) })
  const release = async () => {
    const warned = waiting.filter((p) => p.checks.length > 0)
    if (await confirm({ title: `${waiting.length === 1 ? 'Eine Zahlung' : `${waiting.length} Zahlungen`} über ${sumsText(waiting)} freigeben?`, text: warned.length ? <span className="text-warn">Bitte noch ansehen: {warned.slice(0, 3).map((p) => `${p.name}: ${p.checks[0]!.text}`).join(' ')}</span> : 'Danach lässt sich die Datei für die Bank erzeugen.', action: 'Freigeben' })) approve.mutate(ids(waiting))
  }
  const current = list?.find((p) => p.id === open)
  // The result stays in view although the list behind it is empty by then.
  const dialog = exporting && <ExportDialog key="export" parts={exporting} onClose={() => setExporting(null)} onDone={() => (setExporting(null), onExported())} />
  const sums = wages.length > 0 && <WageSums key="wages" list={wages} onExport={mayCommit ? (w) => setExporting([{ ...w, kind: 'transfer', currency: 'EUR', abroad: null }]) : undefined} />
  if (list?.length === 0)
    return sums ? <>{sums}{dialog}</> : <><Card><Empty icon={ListChecks} title="Die Zahlungsliste ist leer" action={mayWrite && <><Button look="primary" onClick={onPropose}>Fällige Rechnungen ansehen</Button><Button onClick={onNew}>Überweisung erfassen</Button></>}>Hier sammeln sich Zahlungen an Lieferanten, Löhne und Steuern. Nach der Freigabe entsteht daraus eine Datei für die Bank.</Empty></Card>{dialog}</>
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={list} rowKey={(p) => p.id} onRow={(p) => setOpen(p.id)} height="calc(100dvh - 270px)" selection={mayWrite ? { selected, onChange: setSelected } : undefined} columns={[
          { key: 'date', label: 'Termin', type: 'date', width: 96, wide: true },
          { key: 'name', label: 'Empfänger', render: (p) => <div className="py-1 min-w-0 max-w-[19ch] md:max-w-[26ch] 2xl:max-w-[38ch]"><div className="flex items-center gap-2"><span className="truncate">{p.name}</span>{p.kind === 'debit' && <Badge>Lastschrift</Badge>}{p.abroad && <Badge>Ausland</Badge>}</div><div className="truncate text-sm text-muted">{p.abroad ? [p.iban || 'Konto fehlt', p.bic ?? p.abroad.bank?.name].filter(Boolean).join(', ') : formatIban(p.iban)}{p.bankName && !p.abroad && `, ${p.bankName}`}</div><div className="md:hidden flex items-center gap-2 text-sm text-muted pt-0.5"><State payment={p} />{formatDate(p.date)}</div></div> },
          { key: 'text', label: 'Verwendungszweck', wide: true, render: (p) => <div className="min-w-0 max-w-[24ch] 2xl:max-w-[40ch]"><div className="truncate">{p.text}</div>{p.checks.length > 0 ? <div className={`truncate text-sm flex items-center gap-1 ${p.checks[0]!.level === 'block' ? 'text-bad' : 'text-warn'}`} title={p.checks.map((c) => c.text).join('\n')}><AlertTriangle size={13} className="shrink-0" /><span className="truncate">{p.checks[0]!.text}</span></div> : p.note && <div className="truncate text-sm text-muted">{p.note}</div>}</div> },
          { key: 'purpose', label: 'Art', width: 128, wide: true, value: (p) => purposeNames[p.purpose] },
          { key: 'status', label: 'Status', width: 116, wide: true, render: (p) => <State payment={p} /> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 124, total: !list?.some((p) => p.currency !== 'EUR'), render: (p) => (p.currency === 'EUR' ? <Money cents={p.amount} className="font-medium" /> : <span className="font-medium tabular-nums whitespace-nowrap">{inCurrency(p.amount, p.currency)}</span>) },
        ]} />
      </Card>
      {list && mayWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">{selected.size ? `${selected.size} gewählt, ${sumsText(chosen)}` : mayCommit ? 'Ohne Auswahl gelten die Schaltflächen für die ganze Liste.' : 'Freigeben kann, wer bei Bank und Zahlungen das volle Recht hat.'}</span>
          <Spacer />
          <Menu trigger={(m) => <Button {...m} icon={MoreHorizontal} aria-label="Mehr" />} items={[
            settings?.canRelease ? { label: 'Vom Mandanten freigeben lassen', icon: UserCheck, disabled: waiting.length === 0, onSelect: () => request.mutate(ids(waiting)) } : null,
            { label: 'Freigabe zurücknehmen', disabled: ready.length === 0, onSelect: () => unapprove.mutate(ids(ready)) },
            { label: `${chosen.length === 1 ? 'Eine Zahlung' : `${chosen.length} Zahlungen`} löschen`, icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${chosen.length === 1 ? 'Diese Zahlung' : `${chosen.length} Zahlungen`} löschen?`, text: 'Die Rechnungen bleiben offen und werden beim nächsten Mal wieder vorgeschlagen.', action: 'Löschen', danger: true })) && remove.mutate(ids(chosen)) },
          ]} />
          {mayCommit && <Button look={ready.length === 0 ? 'primary' : 'plain'} disabled={waiting.length === 0} busy={approve.isPending} onClick={() => void release()}>Freigeben{waiting.length > 0 && ` (${waiting.length})`}</Button>}
          {mayCommit && <Button look={ready.length ? 'primary' : 'plain'} disabled={ready.length === 0} onClick={() => setExporting(ready.map((p) => ({ ids: [p.id], kind: p.kind, amount: p.amount, date: p.date, currency: p.currency, abroad: p.abroad })))}>Datei für die Bank{ready.length > 0 && ` (${ready.length})`}</Button>}
        </div>
      )}
      {sums}
      {current && <PaymentSheet key={current.id} payment={current} onClose={() => setOpen(null)} />}
      {dialog}
    </>
  )
}

/** Wages for people without the right for payroll: number and sum, and the way to the bank once somebody else has approved them. */
const WageSums = ({ list, onExport }: { list: Wages[]; onExport?: (w: Wages) => void }) => (
  <Card title="Löhne und Abgaben">
    <p className="text-muted -mt-1 mb-1">Namen und einzelne Beträge sieht, wer das Recht für Lohn hat.</p>
    <div className="divide-y divide-line">
      {list.map((w) => (
        <div key={`${w.date}${w.status}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
          <span className="w-20 max-md:hidden">{formatDate(w.date)}</span>
          <span className="min-w-0 flex-1">{w.count === 1 ? 'Eine Zahlung' : `${w.count} Zahlungen`}<span className="md:hidden text-muted">, {formatDate(w.date)}</span></span>
          <State payment={{ status: w.status, releaseRef: null, returnedOn: null, recalled: null }} />
          <Money cents={w.amount} className="font-medium" />
          {onExport && w.status === 'approved' && <Button size="sm" onClick={() => onExport(w)}>Datei für die Bank</Button>}
        </div>
      ))}
    </div>
  </Card>
)
