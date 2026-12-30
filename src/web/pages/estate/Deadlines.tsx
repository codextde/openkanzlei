import { FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type Duty, dutiesOf, reporters } from '~/core/tax/estate/duties.ts'
import type { Later } from '~/core/tax/estate/types.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Fields, Split, Switch, toast } from '../../kit/index.ts'
import { Day, type Editing } from './shared.tsx'

function State({ d }: { d: Duty }) {
  if (d.done) return <Badge tone="good">Erledigt am {formatDate(d.done)}</Badge>
  if (!d.due) return <span className="text-muted">{d.kind === 'return' ? 'Noch keine Frist' : 'Nicht nötig'}</span>
  const late = d.due < today() && (d.kind === 'notice' || d.kind === 'return')
  return <span className={late ? 'text-bad font-medium' : ''}>{d.kind === 'prior' ? 'ab ' : 'bis '}{formatDate(d.due)}</span>
}

export function Deadlines({ id, e, r, set, locked, place, open, later, tracked, flush }: Editing & { later: Later[]; tracked: boolean; flush: () => Promise<boolean> }) {
  const client = useClient()
  const track = api.estate.trackCase.useMutation({ onSuccess: (_, input) => toast(input.on ? 'Fristen stehen im Fristenbuch' : 'Fristen aus dem Fristenbuch genommen') })
  const duties = dutiesOf(e, r, place, later)
  const others = reporters(e)
  return (
    <Split side={
      <>
        <Card title="Steuererklärung, § 31 ErbStG">
          <fieldset disabled={locked}>
            <Fields columns={1}>
              <Day label="Vom Finanzamt verlangt am" value={e.filing.asked} onChange={(asked) => set({ filing: { ...e.filing, asked } })} />
              <Day label="Abzugeben bis" hint="Frist aus dem Schreiben des Finanzamts" value={e.filing.due} onChange={(due) => set({ filing: { ...e.filing, due } })} />
            </Fields>
            <div className="mt-3"><Switch checked={tracked} disabled={locked || track.isPending} onChange={(on) => void flush().then((ok) => ok && track.mutate({ clientId: client.id, id, on }))} label="Im Fristenbuch führen" hint="Anzeigen, Erklärung und Behaltensfristen" /></div>
          </fieldset>
        </Card>
        {others.length > 0 && (
          <Card title="Das Finanzamt erfährt es auch von">
            <ul className="grid gap-2.5">{others.map((o) => <li key={o.who}><span className="font-medium">{o.who}</span><span className="block text-sm text-muted">{o.what} ({o.law})</span></li>)}</ul>
          </Card>
        )}
      </>
    }>
      <Card flush title="Fristen und Pflichten">
        <ul>
          {duties.map((d) => (
            <li key={d.key} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 border-t border-line">
              <div className="min-w-0 flex-1 basis-64">
                <div className="font-medium">{d.title}</div>
                <div className="text-sm text-muted">{d.text}</div>
                <div className="text-sm text-faint">{d.law}</div>
              </div>
              <div className="flex items-center gap-2"><State d={d} />{d.key.startsWith('notice:') && d.due && !d.done && <Button size="sm" icon={FileText} onClick={() => open(`notice.pdf?who=${d.key.slice(7)}`)}>Anzeige</Button>}</div>
            </li>
          ))}
        </ul>
      </Card>
    </Split>
  )
}
