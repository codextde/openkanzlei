import { useEffect, useMemo, useRef } from 'react'
import { api } from '../api.ts'
import { useClient } from '../context.tsx'
import { Combobox } from './form.tsx'

interface Props {
  value: string | null | undefined
  onChange: (value: string) => void
  inputRef?: React.Ref<HTMLInputElement>
  onDone?: () => void
  placeholder?: string
  disabled?: boolean
}

/** Account of the client by number or name. `only` narrows the list; unknown personal accounts may be typed. */
export function AccountInput({ only, ...props }: Props & { only?: 'ledger' | 'customer' | 'supplier' | 'personal' | 'money' }) {
  const client = useClient()
  const { data } = api.ledger.accounts.use({ clientId: client.id })
  const options = useMemo(
    () =>
      (data ?? [])
        .filter((a) => {
          const personal = a.kind === 'customer' || a.kind === 'supplier'
          if (only === 'ledger') return !personal
          if (only === 'personal') return personal
          if (only === 'money') return a.bank || a.cash
          return !only || a.kind === only
        })
        .map((a) => ({ value: a.nr, label: a.name, note: a.auto })),
    [data, only],
  )
  const missing = (text: string) => (!/^\d+$/.test(text) ? `Kein Konto passt zu „${text}“.` : data?.some((a) => a.nr === text) ? `Konto ${text} passt hier nicht.` : `Konto ${text} gibt es nicht.`)
  return <Combobox placeholder="Konto" {...props} options={options} free={(text) => /^\d+$/.test(text) && (!data || text.length === client.accountLength + 1)} missing={missing} />
}

export function TaxKeyInput(props: Props) {
  const client = useClient()
  const { data } = api.ledger.taxKeys.use({ clientId: client.id })
  return <Combobox placeholder="Automatik" {...props} options={useMemo(() => (data ?? []).map((k) => ({ value: k.key, label: k.label })), [data])} free={(text) => /^\d{1,4}$/.test(text)} missing={(text) => `Den Schlüssel „${text}“ gibt es nicht.`} />
}

/** Cost centre or unit. A client without a list may type any. */
export function CostInput({ dimension, ...props }: Props & { dimension: 1 | 2 }) {
  const client = useClient()
  const { data } = api.ledger.costCenters.use({ clientId: client.id })
  const options = useMemo(() => (data ?? []).filter((c) => c.dimension === dimension && c.active).map((c) => ({ value: c.nr, label: c.name })), [data, dimension])
  const known = (nr: string) => data?.some((c) => c.dimension === dimension && c.nr === nr)
  return <Combobox placeholder={`Kost${dimension}`} {...props} options={options} free={!options.length} missing={(text) => `${dimension === 1 ? 'Kostenstelle' : 'Kostenträger'} „${text}“ ${known(text) ? 'ist nicht aktiv' : 'gibt es nicht'}.`} />
}

/** Swaps preset numbers of SKR03 and SKR04 for those of the client's own chart, once it is known. `false` for a form that shows something saved. */
export function useStandardAccounts(fill: false | ((std: (nr: string) => string) => void)): void {
  const { data } = api.ledger.accounts.use({ clientId: useClient().id })
  const done = useRef(false)
  useEffect(() => {
    if (!data || !fill || done.current) return
    done.current = true
    const numbers = new Map(data.flatMap((a) => (a.standard ? [[a.standard, a.nr] as const] : [])))
    if (numbers.size) fill((nr) => numbers.get(nr) ?? '')
  }, [data, fill])
}
