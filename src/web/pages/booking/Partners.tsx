import { useMemo, useState } from 'react'
import { Plus, Users } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, type Column, downloadCsv, Empty, Output, Page, Saldo, SearchInput, Segmented, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { PartnerForm } from './PartnerForm.tsx'

export type PartnerRow = Out<'ledger', 'partners'>[number]
export type PartnerKind = PartnerRow['kind']

export const termText = (p: Pick<PartnerRow, 'termDays' | 'discountDays' | 'discountPercent'>): string =>
  [p.termDays !== null && (p.termDays === 0 ? 'sofort' : `${p.termDays} Tage`), p.discountDays && p.discountPercent ? `${p.discountPercent.toLocaleString('de-DE')} % in ${p.discountDays} Tagen` : null].filter(Boolean).join(', ')

export default function Partners() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const [kind, setKind] = useState<PartnerKind>(params.get('art') === 'kreditoren' ? 'supplier' : 'customer')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const { data } = api.ledger.partners.use({ clientId: client.id, kind })
  const openId = Number(params.get('adresse')) || null
  const show = (id: number | null) => setParams(id ? { adresse: String(id) } : {}, { replace: true })

  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((p) => words.every((w) => [p.account, p.name, p.city, p.customerNumber, p.email, p.contact].some((v) => v?.toLowerCase().includes(w))))
  }, [data, search])

  const columns = useMemo<Column<PartnerRow>[]>(
    () => [
      { key: 'account', label: 'Konto', width: 90, className: 'font-medium' },
      { key: 'name', label: 'Name', className: 'max-w-[320px]', render: (p) => <span className="flex items-center gap-2 min-w-0"><span className="truncate">{p.name}</span>{Boolean(p.dunningBlocked) && <Badge tone="warn">Mahnsperre</Badge>}{Boolean(p.paymentBlocked) && <Badge tone="warn">Zahlsperre</Badge>}</span> },
      { key: 'city', label: 'Ort', wide: true, value: (p) => [p.country !== 'DE' && p.country, p.zip, p.city].filter(Boolean).join(' ') },
      { key: 'term', label: 'Zahlungsziel', wide: true, value: termText },
      { key: 'email', label: 'E-Mail', wide: true, className: 'max-w-[240px] truncate' },
      { key: 'balance', label: 'Saldo', type: 'money', width: 150, render: (p) => <Saldo cents={p.balance} /> },
    ],
    [],
  )
  const word = kind === 'customer' ? 'Kunde' : 'Lieferant'
  const save = () =>
    downloadCsv(`${client.number}_${kind === 'customer' ? 'Debitoren' : 'Kreditoren'}.csv`, ['Konto', 'Name', 'Ansprechpartner', 'Straße', 'PLZ', 'Ort', 'Land', 'E-Mail', 'Telefon', 'USt-IdNr.', 'IBAN', 'BIC', 'Zahlungsziel', 'Saldo'],
      (rows ?? []).map((p) => [p.account, p.name, p.contact, p.street, p.zip, p.city, p.country, p.email, p.phone, p.vatId, p.iban, p.bic, p.termDays, p.balance / 100]))

  return (
    <Page title="Adressen" hint="Kunden (Debitoren) und Lieferanten (Kreditoren)" actions={
      <>
        <Output disabled={!rows?.length} files={[{ label: 'CSV', onSelect: save }]} />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>{kind === 'customer' ? 'Neuer Kunde' : 'Neuer Lieferant'}</Button>}
      </>
    }>
      <Toolbar>
        <Segmented label="Art" value={kind} onChange={(k) => (setKind(k), show(null))} items={[{ value: 'customer', label: 'Kunden' }, { value: 'supplier', label: 'Lieferanten' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Ort oder Nummer" />
        <Spacer />
        {rows && <span className="text-sm text-muted">{rows.length === 1 ? 'Eine Adresse' : `${rows.length} Adressen`}</span>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} columns={columns} rowKey={(p) => p.id} current={openId} onRow={(p) => show(p.id)} height="calc(100dvh - 210px)"
          empty={<Empty icon={Users} title={search ? 'Nichts gefunden' : `Noch kein ${word} angelegt`} action={!search && mayWrite && <Button look="primary" onClick={() => setAdding(true)}>{word} anlegen</Button>}>{search ? 'Suchen Sie nach einem Teil des Namens, dem Ort oder der Nummer.' : 'Adressen entstehen auch von selbst, wenn Sie auf eine neue Personenkontonummer buchen.'}</Empty>} />
      </Card>
      {adding && <PartnerForm kind={kind} id={null} onClose={() => setAdding(false)} />}
      {openId && <PartnerForm key={openId} kind={kind} id={openId} onClose={() => show(null)} />}
    </Page>
  )
}
