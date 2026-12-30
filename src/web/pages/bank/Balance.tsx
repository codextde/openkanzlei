import { CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, cx, Sheet, Table } from '../../kit/index.ts'
import { type Account, inCurrency, useUntil } from './parts.tsx'

/** Bank against ledger, always in view. */
export function Balance({ account }: { account: Account }) {
  const client = useClient()
  const until = useUntil()
  const [open, setOpen] = useState(false)
  const { data } = api.bank.reconcile.use({ clientId: client.id, accountId: account.id, until })
  if (!data) return <div className="h-[62px]" />
  const { currency } = account
  const box = 'bg-surface border border-line rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-x-8 gap-y-2'
  if (!data.date) return <div className={box}><span className="text-muted">Bis {formatDate(until)} ist kein Auszug eingelesen.</span><Figure label={`Buchhaltung, Konto ${account.account}`} cents={data.ledger} currency={currency} /></div>
  return (
    <div className={box}>
      <Figure label={`Bank am ${formatDate(data.date)}`} cents={data.bank} currency={currency} missing="Anfangsbestand fehlt" />
      <Figure label={`Buchhaltung, Konto ${account.account}`} cents={data.ledger} currency={currency} />
      {data.difference === 0 ? (
        <span className="flex items-center gap-2 text-good font-medium md:ml-auto"><CheckCircle2 size={17} />Stimmt überein</span>
      ) : (
        <div className="flex items-center gap-4 md:ml-auto">
          {data.difference === null ? null : <Figure label="Unterschied" cents={data.difference} currency={currency} />}
          <Button onClick={() => setOpen(true)}>Erklären</Button>
        </div>
      )}
      {open && <Explanation account={account} data={data} onClose={() => setOpen(false)} />}
    </div>
  )
}

const Figure = ({ label, cents, currency, missing }: { label: string; cents: number | null; currency: string; missing?: string }) => (
  <div>
    <div className="text-sm text-muted">{label}</div>
    <div className="font-semibold text-lg leading-tight">{cents === null ? <span className="text-base font-normal text-warn">{missing}</span> : <Sum cents={cents} currency={currency} signed />}</div>
  </div>
)

const Sum = ({ cents, currency, signed, className }: { cents: number; currency: string; signed?: boolean; className?: string }) => <span className={cx('whitespace-nowrap tabular-nums', signed && cents < 0 && 'text-bad', className)}>{inCurrency(cents, currency)}</span>

type Data = ReturnType<typeof api.bank.reconcile.use>['data'] & object

/** The parts add up to the difference; each with the lines behind it. */
function Explanation({ account, data, onClose }: { account: Account; data: Data; onClose: () => void }) {
  const parts: [label: string, cents: number, text: string][] = [
    ['Umsätze ohne Buchung', data.open.amount, `${data.open.count} ${data.open.count === 1 ? 'Umsatz steht' : 'Umsätze stehen'} auf dem Auszug, aber noch nicht in der Buchhaltung.`],
    ['Buchungen ohne Umsatz', -data.lone.amount, `${data.lone.count} ${data.lone.count === 1 ? 'Buchung' : 'Buchungen'} auf Konto ${account.account}, zu denen kein Umsatz gehört. Vielleicht doppelt gebucht, oder der Auszug fehlt.`],
    ['Umsätze im Archiv', data.archived.amount, `${data.archived.count} ${data.archived.count === 1 ? 'Umsatz liegt' : 'Umsätze liegen'} im Archiv und ${data.archived.count === 1 ? 'ist' : 'sind'} nicht gebucht. Unter Bankkonten, Kontoauszüge bieten Sie den Auszug zum Buchen an.`],
    ['Anderer Anfangsbestand', data.start, `Am ${formatDate(data.startDate)} standen Bank und Buchhaltung schon verschieden.`],
    ['Anderes Datum oder anderer Betrag', data.shifted, 'Buchungen, die am Stichtag auf der einen Seite schon zählen und auf der anderen noch nicht.'],
  ]
  return (
    <Sheet open size="lg" onClose={onClose} title="Warum Bank und Buchhaltung abweichen" hint={`${account.name}, Stand ${formatDate(data.date)}`}>
      <div className="grid gap-6">
        <div className="grid gap-2.5">
          {data.difference === null && <p>Der Anfangsbestand des Bankkontos fehlt. Tragen Sie ihn beim Bankkonto ein oder lesen Sie einen Auszug mit Salden ein (CAMT, MT940).</p>}
          {parts.filter(([, cents]) => cents !== 0).map(([label, cents, text]) => (
            <div key={label} className="flex justify-between gap-6"><div><div className="font-medium">{label}</div><div className="text-muted">{text}</div></div><Sum cents={cents} currency={account.currency} className="font-medium" /></div>
          ))}
          {data.difference !== null && <div className="flex justify-between gap-6 border-t border-line-strong pt-2 font-semibold"><span>Unterschied</span><Sum cents={data.difference} currency={account.currency} /></div>}
        </div>
        {data.openLines.length > 0 && (
          <section><h3 className="font-semibold mb-1">Umsätze ohne Buchung</h3>
            <Table rows={data.openLines} rowKey={(l) => l.id} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'name', label: 'Umsatz', render: (l) => <span className="line-clamp-1">{[l.name, l.text].filter(Boolean).join(', ')}</span> }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, total: data.openLines.length === data.open.count }]} />
          </section>
        )}
        {data.loneEntries.length > 0 && (
          <section><h3 className="font-semibold mb-1">Buchungen ohne Umsatz</h3>
            <Table rows={data.loneEntries} rowKey={(l) => l.id} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'text', label: 'Buchung', render: (l) => <span className="line-clamp-1">{[l.doc1, l.text].filter(Boolean).join(', ')}</span> }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, total: data.loneEntries.length === data.lone.count }]} />
          </section>
        )}
        {data.start !== 0 && <p className="text-muted">Der Anfangsbestand kommt aus dem ersten Auszug ({inCurrency(data.start, account.currency)} mehr als in der Buchhaltung). Prüfen Sie die Eröffnungsbuchung auf Konto {account.account}.</p>}
      </div>
    </Sheet>
  )
}
