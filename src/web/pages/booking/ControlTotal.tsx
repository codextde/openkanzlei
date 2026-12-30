import { useState } from 'react'
import { formatCents } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { MoneyInput } from '../../kit/index.ts'

/** Abstimmsumme: the sum on the adding machine strip or the change on the statement, against the balance of the batch. */
export function ControlTotal({ batchId, total, saldo }: { batchId: number; total: number | null; saldo: number }) {
  const client = useClient()
  const [value, setValue] = useState(total)
  const save = api.booking.setControlTotal.useMutation()
  const difference = value === null ? null : Math.abs(value) - Math.abs(saldo)
  return (
    <label className="flex items-center gap-2">
      <span className="text-muted">Abstimmsumme</span>
      <span className="w-28"><MoneyInput className="h-7!" value={value} onChange={setValue} onBlur={() => value !== total && save.mutate({ clientId: client.id, batchId, total: value })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /></span>
      {difference !== null && (difference === 0 ? <span className="text-good">stimmt</span> : <span className="text-warn whitespace-nowrap">Differenz {formatCents(difference)}</span>)}
    </label>
  )
}
