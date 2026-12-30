import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { steps } from '~/core/industry/construction/project.ts'
import { sum } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, Money, MoneyInput, NumberInput, Segmented, TextInput } from '../../../kit/index.ts'
import type { Project } from './ProjectSheet.tsx'

interface Line { key: number; id?: number; text: string; percent: number | null; amount: number | null; dueDate: string | null; doc1: string | null; fixed: boolean; docId: number | null }
let next = 0
const blank = (percent: number | null): Line => ({ key: next++, text: '', percent, amount: null, dueDate: null, doc1: null, fixed: percent === null, docId: null })

export function PlanForm({ project: p, onClose }: { project: Project; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [lines, setLines] = useState<Line[]>(() => (p.steps.length ? p.steps.map((s) => ({ key: next++, id: s.id, text: s.text, percent: s.percent, amount: s.amount, dueDate: s.dueDate, doc1: s.doc1, fixed: s.percent === null, docId: s.docId })) : [{ ...blank(30), text: 'Arbeit begonnen' }, { ...blank(60), text: 'Arbeit fertig' }, { ...blank(10), text: 'Nach der Abnahme' }]))
  const save = api.industry.buildSavePlan.useMutation({ success: 'Zahlungsplan gespeichert', onSuccess: onClose })
  const change = (key: number, part: Partial<Line>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...part } : l)))
  const amounts = steps(p.orderValue, lines)
  const left = p.orderValue - sum(amounts)
  return (
    <Dialog
      open size="lg" title="Zahlungsplan" hint={`${p.nr}, ${p.name}`} onClose={onClose}
      footer={<><span className="mr-auto text-muted">{left === 0 ? 'Der Plan deckt die ganze Auftragssumme.' : <>Noch nicht verplant: <Money cents={left} euro /></>}</span><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="plan" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="plan" onSubmit={() => save.mutate({ clientId, projectId: p.id, steps: lines.map((l) => ({ id: l.id, text: l.text, percent: l.fixed ? null : (l.percent ?? 0), amount: l.fixed ? (l.amount ?? 0) : null, dueDate: l.dueDate, doc1: l.doc1 || null })) })}>
        <div className="grid gap-4">
          {lines.map((l, i) => (
            <div key={l.key} className="border border-line rounded-lg p-3">
              <div className="flex items-end gap-2">
                <Field label={`${i + 1}. Abschlag`} className="flex-1"><TextInput value={l.text} placeholder="Wofür wird gezahlt?" onChange={(text) => change(l.key, { text })} /></Field>
                <Button look="quiet" icon={Trash2} aria-label="Abschlag entfernen" onClick={() => setLines(lines.filter((x) => x.key !== l.key))} />
              </div>
              <div className="mt-3">
                <Fields columns={3}>
                  <Field label={<span className="flex items-center justify-between gap-2">Höhe <Segmented label="Höhe" value={l.fixed ? 'amount' : 'percent'} onChange={(v) => change(l.key, v === 'amount' ? { fixed: true, amount: amounts[i]!, percent: null } : { fixed: false, percent: 0, amount: null })} items={[{ value: 'percent', label: '%' }, { value: 'amount', label: '€' }]} /></span>}>
                    {l.fixed ? <MoneyInput value={l.amount} onChange={(amount) => change(l.key, { amount })} /> : <NumberInput value={l.percent} onChange={(percent) => change(l.key, { percent })} />}
                  </Field>
                  <Field label="Geplant für"><DateInput value={l.dueDate} onChange={(dueDate) => change(l.key, { dueDate })} /></Field>
                  <Field label="Rechnungsnummer" hint={l.docId ? 'Kommt aus Rechnungen schreiben' : 'Nur bei Rechnungen aus anderen Programmen'}><TextInput disabled={l.docId !== null} value={l.doc1} onChange={(doc1) => change(l.key, { doc1 })} /></Field>
                </Fields>
                {!l.fixed && <p className="text-sm text-muted mt-1"><Money cents={amounts[i]!} euro /> netto</p>}
              </div>
            </div>
          ))}
        </div>
        <Button className="mt-3" icon={Plus} onClick={() => setLines([...lines, blank(null)].map((l, i, all) => (i === all.length - 1 ? { ...l, fixed: false, percent: 0 } : l)))}>Abschlag hinzufügen</Button>
      </Form>
    </Dialog>
  )
}
