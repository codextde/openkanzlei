import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { ShoppingBag } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { platforms } from '~/core/industry/retail/types.ts'
import { formatEuro } from '~/core/money.ts'
import type { Imported } from '~/server/modules/industry/retail/import.ts'
import { api, upload } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Card, DropZone, Empty, Money, Table, toast, Toolbar } from '../../../kit/index.ts'
import { type Head, SettingsButton } from './shared.tsx'
import { SettlementSheet } from './SettlementSheet.tsx'

const reasons = { open: 'noch nicht ausgezahlt oder nicht abgeschlossen', memo: 'ohne Wirkung auf das Guthaben', unreadable: 'nicht lesbar' }

export default function Settlements() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.retailSettlements.use({ clientId: client.id, fiscalYearId: year.id })
  const [busy, setBusy] = useState(false)
  const [params, setParams] = useSearchParams()
  const open = Number(params.get('abrechnung')) || null
  const show = (id: number | null) => setParams((p) => {
    const next = new URLSearchParams(p)
    if (id) next.set('abrechnung', String(id))
    else next.delete('abrechnung')
    return next
  }, { replace: true })
  const send = async (files: File[]) => {
    setBusy(true)
    let first: number | null = null
    for (const file of files) {
      try {
        const r = await upload<Imported>(`industry/retail/${client.id}/import`, [file])
        first ??= r.ids[0] ?? null
        const left = r.skipped.map((s) => `${s.count} ${s.count === 1 ? 'Zeile' : 'Zeilen'} ${reasons[s.reason]}`)
        toast([r.added ? `${platforms[r.platform]}: ${r.added} ${r.added === 1 ? 'Abrechnung' : 'Abrechnungen'} eingelesen` : `${platforms[r.platform]}: alles schon da`, ...left].join(', '))
      } catch (error) {
        toast(`${file.name}: ${error instanceof Error ? error.message : 'nicht lesbar'}`, 'bad')
      }
    }
    setBusy(false)
    if (files.length === 1 && first) show(first)
  }
  return (
    <>
      <Toolbar><p className="text-muted flex-1 min-w-60">Auszahlungen von Amazon, eBay, PayPal und Shopify werden in Verkäufe, Erstattungen und Gebühren zerlegt. Sie prüfen den Vorschlag und buchen ihn einmal.</p><SettingsButton part="accounts" /></Toolbar>
      {mayWrite && <DropZone compact busy={busy} accept=".csv,.txt,.tsv" onFiles={(files) => void send(files)}>Abrechnung hierher ziehen oder auswählen</DropZone>}
      <Card flush>
        <Table<Head>
          rows={data} rowKey={(s) => s.id} onRow={(s) => show(s.id)}
          empty={<Empty icon={ShoppingBag} title={`Keine Abrechnungen in ${year.name}`}>Amazon: Zahlungen, Abrechnungsbericht V2. eBay: Zahlungen, Transaktionsbericht. PayPal: Berichte, Kontoaktivitäten. Shopify: Finanzen, Auszahlungen, Transaktionen exportieren.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 110 },
            { key: 'platform', label: 'Plattform', render: (s) => platforms[s.platform] },
            { key: 'payoutId', label: 'Nummer', wide: true },
            { key: 'start', label: 'Zeitraum', wide: true, render: (s) => `${formatDate(s.start)} bis ${formatDate(s.end)}` },
            { key: 'amount', label: 'Betrag', type: 'money', render: (s) => (s.currency === 'EUR' ? <Money cents={s.amount} /> : <span className="whitespace-nowrap">{formatEuro(s.amount).replace('€', s.currency)}</span>) },
            { key: 'status', label: '', className: 'text-right', sortable: false, render: (s) => (s.status === 'booked' ? <Badge tone="good">Gebucht</Badge> : s.difference ? <Badge tone="bad">Differenz</Badge> : <Badge tone="warn">Prüfen</Badge>) },
          ]}
        />
      </Card>
      {open && <SettlementSheet id={open} onClose={() => show(null)} />}
    </>
  )
}
