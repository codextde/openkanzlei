import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { bonusOf } from '~/core/hr/goals.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Dialog, Field, Form, MoneyInput, NumberInput, TextInput } from '../../kit/index.ts'
import type { TalkFile } from './TalkSheet.tsx'

interface Draft { key: number; title: string; measure: string; due: string | null; weight: number | null; achieved: number | null }

/** Targets of a year with weight, result and the bonus that hangs on them. */
export function GoalsDialog({ file: f, year, onClose }: { file: TalkFile; year: number; onClose: () => void }) {
  const client = useClient()
  const [goals, setGoals] = useState<Draft[]>(f.goals.length ? f.goals.map((g) => ({ ...g, key: g.id, measure: g.measure ?? '' })) : [{ key: 0, title: '', measure: '', due: null, weight: 100, achieved: null }])
  const [bonus, setBonus] = useState<number | null>(f.bonus.amount || null)
  const [error, setError] = useState<string>()
  const save = api.hr.saveGoals.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const set = (key: number, patch: Partial<Draft>) => setGoals(goals.map((g) => (g.key === key ? { ...g, ...patch } : g)))
  const sum = goals.reduce((n, g) => n + (g.weight ?? 0), 0)
  const due = bonus ? bonusOf(bonus, goals.map((g) => ({ weight: g.weight ?? 0, achieved: g.achieved }))) : null
  const ready = goals.every((g) => g.title.trim().length > 2 && g.weight) && (goals.length === 0 || sum === 100)
  return (
    <Dialog open size="lg" title={`Ziele ${year}: ${f.name}`} hint="Ergebnis erst am Ende eintragen: 100 % heißt voll erreicht." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="goals" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="goals" className="grid grid-cols-1 gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, employeeId: f.id, year, bonus: bonus ?? 0, goals: goals.map((g) => ({ title: g.title, measure: g.measure || null, due: g.due, weight: g.weight!, achieved: g.achieved })) })}>
        {goals.map((g, i) => (
          <fieldset key={g.key} className="border border-line rounded-lg px-4 py-3 grid grid-cols-1 gap-3">
            <div className="flex items-end gap-2"><Field label={`Ziel ${i + 1}`} className="flex-1"><TextInput autoFocus={i === 0} value={g.title} onChange={(title) => set(g.key, { title })} placeholder="Reklamationen halbieren" /></Field><Button look="quiet" icon={Trash2} aria-label={`Ziel ${i + 1} löschen`} onClick={() => setGoals(goals.filter((x) => x.key !== g.key))} /></div>
            <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_130px_90px_90px] gap-3">
              <Field label="Woran wir es messen" className="max-sm:col-span-2"><TextInput value={g.measure} onChange={(measure) => set(g.key, { measure })} placeholder="höchstens 6 im Jahr" /></Field><Field label="Bis" className="max-sm:col-span-2"><DateInput value={g.due} onChange={(d) => set(g.key, { due: d })} /></Field>
              <Field label="Gewicht %"><NumberInput digits={0} value={g.weight} onChange={(weight) => set(g.key, { weight })} /></Field><Field label="Erreicht %"><NumberInput digits={0} value={g.achieved} onChange={(achieved) => set(g.key, { achieved })} /></Field>
            </div>
          </fieldset>
        ))}
        <div className="flex flex-wrap items-center gap-3"><Button size="sm" icon={Plus} onClick={() => setGoals([...goals, { key: Math.max(0, ...goals.map((g) => g.key)) + 1, title: '', measure: '', due: null, weight: Math.max(0, 100 - sum) || null, achieved: null }])}>Ziel</Button>{goals.length > 0 && <span className={sum === 100 ? 'text-muted' : 'text-warn'}>Gewichte zusammen {sum.toLocaleString('de-DE')} %{sum !== 100 && ', es müssen 100 % sein'}</span>}</div>
        <Field label="Bonus brutto bei 100 % (freiwillig)" hint={due === null ? 'Wird nach Gewicht und Ergebnis berechnet.' : `Nach dem Ergebnis: ${formatEuro(due)}`} className="max-w-72"><MoneyInput value={bonus} onChange={setBonus} /></Field>
        {error && <Callout tone="bad">{error}</Callout>}
      </Form>
    </Dialog>
  )
}
