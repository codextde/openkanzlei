import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, Combobox, Field, Select, Sheet, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import type { Row, View } from './Activities.tsx'
import type { TownScope } from './shared.tsx'

type Books = Out<'public', 'businessBooks'>
/** The books of one business: its own client with a commercial chart, fed from the products of the municipality. */
export function BooksSheet({ scope: { clientId, year }, view, row, onClose }: { scope: TownScope; view: View; row: Row; onClose: () => void }) {
  const [booksId, setBooksId] = useState(row.booksId)
  const { data } = api.public.businessBooks.use({ clientId, id: row.id, year, booksId })
  const [change, setChange] = useState<{ settling?: string; mapping: Record<string, string> }>({ mapping: {} })
  const mayWrite = useCan('rewe:write')
  const link = api.public.linkBusiness.useMutation({ success: 'Zuordnung gespeichert' })
  const take = api.public.takeOverBusiness.useMutation({ success: (r) => (r.count ? `${r.count} ${r.count === 1 ? 'Buchung' : 'Buchungen'} übernommen` : 'Alles ist schon übernommen') })
  if (!data) return <Sheet open size="lg" title={row.name} onClose={onClose}><Spinner /></Sheet>
  const settling = change.settling ?? data.settling
  const target = (nr: string) => change.mapping[nr] ?? data.needed.find((n) => n.nr === nr)?.target ?? ''
  const complete = Boolean(booksId && settling && data.needed.every((n) => target(n.nr)))
  const changed = booksId !== row.booksId || change.settling !== undefined || Object.keys(change.mapping).length > 0
  const save = () => link.mutateAsync({ clientId, id: row.id, booksId, settling: settling || null, mapping: { ...row.mapping, ...change.mapping } })
  const { books } = row
  const options = data.accounts.map((a) => ({ value: a.nr, label: a.name }))
  return (
    <Sheet
      open size="lg" title={row.name} hint={`Eigene Bücher des Betriebs, ${year}`} onClose={onClose}
      footer={mayWrite && booksId !== null && <>
        <Button busy={link.isPending} disabled={!changed} onClick={save}>Zuordnung speichern</Button>
        <Button look="primary" busy={take.isPending} disabled={!complete} onClick={async () => { if (changed) await save(); take.mutate({ clientId, id: row.id, year }) }}>Buchungen übernehmen</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <Stats><Stat label="Ergebnis bei der Gemeinde" value={formatEuro(row.profit)} /><Stat label="Ergebnis in den eigenen Büchern" value={books ? formatEuro(books.profit) : '0,00 €'} tone={books && books.profit !== row.profit ? 'warn' : 'plain'} /></Stats>
        <Field label="Mandant, der die Bücher führt" hint={<>Rechtsform „Betrieb gewerblicher Art“, mit Bilanz oder Einnahmenüberschussrechnung. <a className="text-accent" href="/mandanten/neu">Mandant anlegen</a></>}>
          <Select value={booksId} empty="Noch keiner" disabled={!mayWrite} onChange={(id) => setBooksId(id || null)} options={view.businesses.map((b) => ({ value: b.id, label: `${b.number} ${b.name}` }))} />
        </Field>
        {books && <div className="flex flex-wrap gap-2"><Button size="sm" href={`/m/${books.id}/steuern`}>Steuererklärungen</Button><Button size="sm" href={`/m/${books.id}/e-bilanz`}>E-Bilanz</Button><Button size="sm" href={`/m/${books.id}/susa`}>Summen und Salden</Button></div>}
        {booksId !== null && <>
          <Field label="Verrechnung mit der Gemeinde" hint="Zahlungen laufen über die Kasse der Gemeinde. In den Büchern des Betriebs stehen sie auf diesem Konto."><Combobox value={settling} onChange={(v) => setChange({ ...change, settling: v })} options={options} placeholder="Konto" /></Field>
          <Card title="Konten zuordnen" flush>
            <Table<Books['needed'][number]>
              rows={data.needed} rowKey={(n) => n.nr}
              columns={[{ key: 'nr', label: 'Konto der Gemeinde', render: (n) => <span className="block py-1">{n.nr} {n.name}</span> }, { key: 'amount', label: 'Saldo', type: 'money', wide: true }, { key: 'target', label: 'Konto des Betriebs', sortable: false, render: (n) => <div className="py-1"><Combobox aria-label={`Gegenstück zu ${n.nr}`} value={target(n.nr)} onChange={(v) => setChange({ ...change, mapping: { ...change.mapping, [n.nr]: v } })} options={options} placeholder="Konto" /></div> }]}
            />
          </Card>
          <Callout title="Was Sie im Mandanten des Betriebs ergänzen">Eröffnungsbilanz, steuerliche Korrekturen und Rücklagen buchen Sie dort. Kapitalertragsteuer auf den Gewinn und Dauerverluste stehen in der Liste der Tätigkeiten unter „Steuern“.</Callout>
          {data.cash && <Callout>Der Betrieb ermittelt seinen Gewinn mit einer Einnahmenüberschussrechnung (§ 4 Abs. 3 EStG). Übernommen wird deshalb, was bezahlt ist, im Monat der Zahlung.</Callout>}
        </>}
      </div>
    </Sheet>
  )
}
