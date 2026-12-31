import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Dialog, Facts, Field, Form, Select, toast } from '../../kit/index.ts'
import { inCurrency, type Payment, runName, sumsText } from './parts.tsx'
import { RunActions } from './RunsTab.tsx'

/** One payment, or wages of which only the sum is known here. */
export type PayPart = Pick<Payment, 'kind' | 'amount' | 'date' | 'currency' | 'abroad'> & { ids: number[] }
const total = (list: PayPart[]) => ({ count: sum(list.map((p) => p.ids.length)), amount: sum(list.map((p) => p.amount)) })

/** Approved payments become files for the bank: transfers, and one each for wages and for the two kinds of direct debit. */
export function ExportDialog({ parts, onClose, onDone }: { parts: PayPart[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const { data: accounts } = api.bank.accounts.use({ clientId: client.id })
  const { data: settings } = api.bank.settings.use({ clientId: client.id })
  // Fixed when the dialog opens: the list outside empties as soon as the file is there.
  const [list] = useState(parts)
  const abroad = list.filter((p) => p.abroad)
  const usable = (accounts ?? []).filter((a) => a.active && a.iban && a.kind === 'giro' && (a.currency === 'EUR' || abroad.length === list.length) && !a.trust)
  const [chosen, setChosen] = useState<number | null>(null)
  const accountId = chosen ?? (usable.find((a) => abroad.length > 0 && a.currency !== 'EUR' && abroad.every((p) => p.currency === a.currency)) ?? usable.find((a) => a.iban === client.iban && a.currency === 'EUR') ?? usable[0])?.id ?? null
  const account = usable.find((a) => a.id === accountId)
  const make = api.bank.exportPayments.useMutation({ onSuccess: (r) => toast(r.runs.length === 1 ? 'Die Datei ist erstellt.' : `${r.runs.length} Dateien sind erstellt.`) })
  const transfers = total(list.filter((p) => p.kind === 'transfer' && !p.abroad))
  const debits = total(list.filter((p) => p.kind === 'debit'))
  const early = settings ? list.filter((p) => p.date < settings.earliest[p.kind]) : []
  const runs = make.data?.runs
  if (runs)
    return (
      <Dialog open onClose={onDone} title={runs.length === 1 ? 'Datei für die Bank' : 'Dateien für die Bank'} footer={<Button look="primary" onClick={onDone}>Fertig</Button>}>
        <div className="grid gap-5">
          {runs.map((run) => (
            <div key={run.id} className="grid gap-3">
              <Facts items={[['Datei', `${run.messageId}.xml`], ['Art', `${runName(run)} (${run.kind === 'transfer' ? 'pain.001' : 'pain.008'})`], ['Zahlungen', `${run.count} über ${inCurrency(run.amount, run.currency)}`], ['Erster Termin', formatDate(run.date)]]} />
              <div className="flex flex-wrap gap-2"><RunActions run={run} primary /></div>
            </div>
          ))}
          <p className="text-muted">Laden Sie die Datei im Onlinebanking oder im Bankprogramm hoch und geben Sie sie dort frei. {settings?.booking === 'transit' && !runs.some((r) => r.scheme === 'AXZ') ? 'Die Zahlungen sind schon gegen Geldtransit gebucht.' : 'Gebucht wird, wenn der Umsatz auf dem Kontoauszug steht.'}</p>
        </div>
      </Dialog>
    )
  return (
    <Dialog open onClose={onClose} title="Datei für die Bank" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="export" disabled={!accountId} busy={make.isPending}>Datei erstellen</Button></>}>
      <Form id="export" className="grid gap-4" onSubmit={() => accountId && make.mutate({ clientId: client.id, ids: list.flatMap((p) => p.ids), bankAccountId: accountId })}>
        {accounts && usable.length === 0 && <Callout tone="warn" title="Kein Girokonto mit IBAN" actions={<Button href="/bankkonten">Konto anlegen</Button>}>Die Datei braucht das Konto, von dem gezahlt wird.</Callout>}
        {usable.length > 0 && <Field label="Bankkonto"><Select value={accountId} onChange={setChosen} options={usable.map((a) => ({ value: a.id, label: `${a.name}, ${a.iban!.slice(-4)}${a.currency === 'EUR' ? '' : `, ${a.currency}`}` }))} /></Field>}
        <Facts items={[
          ['Überweisungen', transfers.count ? `${transfers.count} über ${formatEuro(transfers.amount)}` : null], ['Auslandszahlungen', abroad.length ? `${abroad.length} über ${sumsText(abroad)}` : null], ['Lastschriften', debits.count ? `${debits.count} über ${formatEuro(debits.amount)}` : null],
          ['Kontostand', account?.balance !== null && account?.last ? `${inCurrency(account!.balance!, account!.currency)} am ${formatDate(account!.last)}` : null],
        ]} />
        {account?.balance !== null && account && transfers.amount > account.balance! && <Callout tone="warn">Die Überweisungen sind höher als der letzte Kontostand.</Callout>}
        {early.length > 0 && <p className="text-muted">{early.length === 1 ? 'Ein Termin liegt' : `${early.length} Termine liegen`} zu früh für die Bank und {early.length === 1 ? 'wird' : 'werden'} auf den {formatDate(settings!.earliest[early[0]!.kind])} gelegt.</p>}
      </Form>
    </Dialog>
  )
}
