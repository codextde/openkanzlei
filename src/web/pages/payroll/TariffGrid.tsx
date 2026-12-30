import { useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { formatCents } from '~/core/money.ts'
import { Button, MoneyInput, NumberInput, ParsedInput } from '../../kit/index.ts'

type Amounts = Record<string, (number | null)[]>

/** Groups down, steps across. Enter and the arrow keys move, a paste fills from the marked cell on. */
export function TariffGrid({ groups, steps, amounts, months, disabled, onAmounts, onMonths, onGroups, onPaste }: {
  groups: string[]; steps: number; amounts: Amounts; months: (number | null)[]; disabled: boolean
  onAmounts: (amounts: Amounts) => void; onMonths: (months: (number | null)[]) => void; onGroups: (groups: string[], renamed?: { from: string; to: string }) => void; onPaste: (text: string, row: number, column: number) => void
}) {
  const table = useRef<HTMLTableElement>(null)
  const columns = Array.from({ length: steps }, (_, i) => i)
  const cell = (g: string, i: number) => amounts[g]?.[i] ?? null
  const put = (g: string, i: number, value: number | null) => onAmounts({ ...amounts, [g]: Array.from({ length: Math.max(steps, i + 1) }, (_, n) => (n === i ? value : cell(g, n))) })
  const move = (row: number, column: number) => table.current?.querySelector<HTMLInputElement>(`[data-cell="${row}:${column}"]`)?.focus()
  const free = () => { for (let n = groups.length + 1; ; n++) if (!groups.includes(String(n))) return String(n) }
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table ref={table} className="grid-table">
          <thead>
            <tr>
              <th style={{ width: 110, minWidth: 90 }}>Gruppe</th>
              {columns.map((i) => <th key={i} style={{ width: 130, minWidth: 104 }} className="text-right!">{`Stufe ${i + 1}`}</th>)}
              {!disabled && <th style={{ width: 40 }} />}
            </tr>
          </thead>
          <tbody>
            {groups.map((g, row) => (
              <tr key={row}>
                <td className={disabled ? '' : 'p-1!'}>{disabled ? g : <GroupName key={g} value={g} taken={groups} onChange={(name) => onGroups(groups.map((x) => (x === g ? name : x)), { from: g, to: name })} />}</td>
                {columns.map((i) => (
                  <td key={i} className={disabled ? 'text-right tabular-nums' : 'p-1! text-right'}>
                    {disabled ? cell(g, i) !== null && formatCents(cell(g, i)!) : (
                      <MoneyInput aria-label={`${g}, Stufe ${i + 1}`} data-cell={`${row}:${i}`} className="h-8! border-line! focus:border-accent!" placeholder="" value={cell(g, i)} onChange={(v) => put(g, i, v)}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData('text/plain')
                          if (/[\t;]|\n\s*\S/.test(text)) (e.preventDefault(), onPaste(text, row, i))
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === 'ArrowDown') (e.preventDefault(), move(row + 1, i))
                          if (e.key === 'ArrowUp') (e.preventDefault(), move(row - 1, i))
                        }} />
                    )}
                  </td>
                ))}
                {!disabled && <td className="p-1!">{groups.length > 1 && <Button size="sm" look="quiet" icon={X} aria-label={`Gruppe ${g} entfernen`} onClick={() => onGroups(groups.filter((x) => x !== g))} />}</td>}
              </tr>
            ))}
            <tr>
              <td className="text-sm text-muted whitespace-normal!">Monate bis zur nächsten Stufe</td>
              {columns.map((i) => (
                <td key={i} className={disabled ? 'text-right text-muted' : 'p-1! text-right'}>
                  {i === steps - 1 ? null : disabled ? months[i] : <NumberInput aria-label={`Monate in Stufe ${i + 1}`} digits={0} className="h-8! border-line! focus:border-accent!" placeholder="kein Aufstieg" value={months[i]} onChange={(n) => onMonths(columns.map((x) => (x === i ? (n && Math.trunc(n)) || null : (months[x] ?? null))))} />}
                </td>
              ))}
              {!disabled && <td />}
            </tr>
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex flex-wrap gap-1 mt-1.5">
          <Button size="sm" look="quiet" icon={Plus} onClick={() => onGroups([...groups, free()])}>Gruppe</Button>
          <Button size="sm" look="quiet" icon={Plus} onClick={() => put(groups[0]!, steps, null)}>Stufe</Button>
          {steps > 1 && groups.every((g) => cell(g, steps - 1) === null) && <Button size="sm" look="quiet" icon={X} onClick={() => onAmounts(Object.fromEntries(groups.map((g) => [g, (amounts[g] ?? []).slice(0, steps - 1)])))}>Leere Stufe</Button>}
        </div>
      )}
    </div>
  )
}

/** The name counts once the field is left, so that half a name never meets another group. */
function GroupName({ value, taken, onChange }: { value: string; taken: string[]; onChange: (name: string) => void }) {
  const [name, setName] = useState(value)
  return <ParsedInput<string> aria-label="Gruppe" className="h-8! border-line! focus:border-accent!" value={name} onChange={(typed) => typed && setName(typed)} onBlur={() => name !== value && onChange(name)} format={(text) => text} missing="Bitte einen Namen eingeben."
    read={(text) => (text.trim() !== value && taken.includes(text.trim()) ? { problem: `Die Gruppe „${text.trim()}“ gibt es schon.` } : text.trim().length > 24 ? { problem: 'Höchstens 24 Zeichen.' } : { value: text.trim() })} />
}
