import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Combobox } from '../../../kit/index.ts'

export const percentText = (n: number | null | undefined): string => (n === null || n === undefined ? '' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`)
export const file = (clientId: number, path: string): string => `/api/industry/construction/${clientId}/${path}`

function usePartners(kind: 'customer' | 'supplier') {
  const { data } = api.ledger.partners.use({ clientId: useClient().id, kind })
  return data ?? []
}
/** Customers or suppliers by name; gives the id. */
export function PartnerInput({ kind, value, onChange, disabled }: { kind: 'customer' | 'supplier'; value: number | null; onChange: (id: number | null) => void; disabled?: boolean }) {
  const partners = usePartners(kind)
  return (
    <Combobox
      value={partners.find((p) => p.id === value)?.account} disabled={disabled} placeholder={kind === 'customer' ? 'Kunde wählen' : 'Lieferant wählen'}
      options={partners.map((p) => ({ value: p.account, label: p.name }))} onChange={(account) => onChange(partners.find((p) => p.account === account)?.id ?? null)}
    />
  )
}
