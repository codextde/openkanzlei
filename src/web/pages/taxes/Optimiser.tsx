import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, cx, Spinner } from '../../kit/index.ts'
import type { Editor } from './useReturn.ts'

export function Optimiser({ editor }: { editor: Editor }) {
  const client = useClient()
  const { data, locked } = editor
  const { data: choices } = api.taxes.optimise.use({ clientId: client.id, id: data.id })
  if (!choices) return <Spinner label="Rechnet Varianten" />
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      {choices.map((c) => (
        <Card key={c.id} title={c.title} actions={c.done ? (c.options.length > 1 && c.advantage > 0 && <Badge tone="good">spart {formatEuro(c.advantage)}</Badge>) : c.advantage > 0 && <Badge tone="warn">bis {formatEuro(c.advantage)} möglich</Badge>}>
          <p className="text-muted">{c.text}</p>
          {c.options.length > 1 && (
            <div className="mt-3 grid gap-1">
              {c.options.map((o) => <div key={o.label} className={cx('flex justify-between gap-4 rounded-md px-2.5 py-1', o.used ? 'bg-accent-soft font-medium' : 'text-muted')}><span>{o.label}{o.used && ' (gewählt)'}</span><span className="tabular-nums">{formatEuro(o.amount)}</span></div>)}
            </div>
          )}
          {c.apply && !locked && <div className="mt-3"><Button size="sm" onClick={() => (editor.set(c.apply!.path, c.apply!.value), editor.flush())}>Günstigere Wahl übernehmen</Button></div>}
        </Card>
      ))}
    </div>
  )
}
