import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, EyeOff, Play, Plus, Printer, Trash2 } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { buildSlides, type Measure, slideKinds, type SlidePlan } from '~/core/reports/talk.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, cx, DateInput, Empty, Field, Menu, Spacer, Spinner, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { Show } from './Show.tsx'
import { SlideView } from './SlideView.tsx'

/** Slides for the annual talk: the figures come from the books, order, notes and measures from the firm. */
export function Talk() {
  const client = useClient()
  const period = usePeriod()
  const { data, error } = api.reports.talk.use({ clientId: client.id, fiscalYearId: period.year.id }, { keepPrevious: false })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  if (data.facts.turnover.now === 0 && data.facts.costs.length === 0) return <Card><Empty title={`Für ${period.year.name} ist noch nichts gebucht`}>Sobald Buchungen da sind, entstehen hier die Folien für das Jahresgespräch.</Empty></Card>
  return <Editor key={period.year.id} data={data} />
}

function Editor({ data }: { data: Out<'reports', 'talk'> }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [plan, setPlan] = useState<SlidePlan[]>(data.plan)
  const [chosen, setChosen] = useState(plan[0]!.id)
  const [show, setShow] = useState<number | null>(null)
  const save = api.reports.saveTalk.useMutation()
  const pending = useRef<SlidePlan[] | null>(null)
  const store = () => {
    if (pending.current) save.mutate({ clientId: client.id, fiscalYearId: period.year.id, slides: pending.current })
    pending.current = null
  }
  const latest = useRef(store)
  latest.current = store
  const change = (next: SlidePlan[]) => (setPlan(next), (pending.current = next))
  useEffect(() => {
    const timer = setTimeout(() => latest.current(), 700)
    return () => clearTimeout(timer)
  }, [plan])
  useEffect(() => () => latest.current(), [])

  const all = buildSlides(plan, data.facts, true)
  const shown = buildSlides(plan, data.facts)
  const index = Math.max(0, plan.findIndex((s) => s.id === chosen))
  const current = plan[index]!
  const auto = buildSlides([{ ...current, title: '' }], data.facts, true)[0]!.title
  const set = (part: Partial<SlidePlan>) => change(plan.map((s) => (s.id === current.id ? { ...s, ...part } : s)))
  const move = (from: number, by: number) => {
    const next = [...plan]
    next.splice(from + by, 0, ...next.splice(from, 1))
    change(next)
  }
  const add = () => {
    const slide: SlidePlan = { id: crypto.randomUUID().slice(0, 8), kind: 'text', hidden: false, title: '', text: '', note: '' }
    change([...plan.slice(0, index + 1), slide, ...plan.slice(index + 1)])
    setChosen(slide.id)
  }
  const remove = () => (change(plan.filter((s) => s.id !== current.id)), setChosen(plan[index - 1]?.id ?? plan[index + 1]!.id))
  const pdf = (notes: boolean) => fileUrl(`reports/${client.id}/${period.year.id}/talk${notes ? '?notes=1' : ''}`)
  return (
    <>
      <Toolbar>
        <p className="text-muted">Zahlen {data.facts.complete ? `des Jahres ${data.facts.year}` : `bis ${formatMonth(data.facts.until)}`}{save.isPending ? ', wird gespeichert' : ''}</p>
        <Spacer />
        <Menu trigger={(p) => <Button icon={Printer} {...p}>PDF</Button>} items={[{ label: 'Folien', href: pdf(false) }, { label: 'Folien mit Notizen', href: pdf(true) }]} />
        <Button look="primary" icon={Play} disabled={shown.length === 0} onClick={() => setShow(Math.max(0, shown.findIndex((s) => s.id === current.id)))}>Vorführen</Button>
      </Toolbar>
      <div className="grid gap-4 lg:grid-cols-[270px_minmax(0,1fr)] items-start">
        <Card flush className="overflow-hidden">
          <ol className="divide-y divide-line">
            {all.map((s, i) => (
              <li key={s.id} className={cx('flex items-center gap-2 pl-3 pr-1.5 py-1.5', s.id === current.id && 'bg-accent-soft')}>
                <button type="button" className={cx('min-w-0 flex-1 text-left py-0.5', plan[i]!.hidden && 'opacity-45')} aria-current={s.id === current.id} onClick={() => setChosen(s.id)}>
                  <span className="block text-sm text-muted">{i + 1}. {slideKinds[s.kind]}</span>
                  <span className="block truncate">{s.title}</span>
                </button>
                {mayWrite && <Button look="quiet" size="sm" icon={plan[i]!.hidden ? EyeOff : Eye} aria-label={plan[i]!.hidden ? 'Folie zeigen' : 'Folie ausblenden'} onClick={() => change(plan.map((x) => (x.id === s.id ? { ...x, hidden: !x.hidden } : x)))} />}
              </li>
            ))}
          </ol>
          {mayWrite && <div className="p-2 border-t border-line"><Button look="quiet" size="sm" icon={Plus} onClick={add}>Eigene Folie</Button></div>}
        </Card>
        <div className="grid gap-4 min-w-0">
          <div className={cx('rounded-lg border border-line overflow-hidden', current.hidden && 'opacity-50')}><SlideView slide={all[index]!} /></div>
          {mayWrite && (
            <Card title={slideKinds[current.kind]} actions={
              <>
                <Button size="sm" icon={ArrowUp} aria-label="Nach vorn" disabled={index === 0} onClick={() => move(index, -1)} />
                <Button size="sm" icon={ArrowDown} aria-label="Nach hinten" disabled={index === plan.length - 1} onClick={() => move(index, 1)} />
                {current.kind === 'text' && <Button size="sm" icon={Trash2} aria-label="Folie löschen" onClick={remove} />}
              </>
            }>
              <div className="grid gap-3.5" key={current.id}>
                <Field label="Überschrift"><TextInput value={current.title} maxLength={140} onChange={(title) => set({ title })} placeholder={auto} /></Field>
                {current.kind === 'measures' && <MeasureRows measures={current.measures ?? []} onChange={(measures) => set({ measures })} />}
                <Field label="Text auf der Folie"><TextArea rows={3} maxLength={1200} value={current.text} onChange={(text) => set({ text })} /></Field>
                <Field label="Notiz für Sie" hint="Steht nicht auf der Folie, nur in der PDF mit Notizen."><TextArea rows={3} maxLength={4000} value={current.note} onChange={(note) => set({ note })} /></Field>
              </div>
            </Card>
          )}
        </div>
      </div>
      {show !== null && <Show slides={shown} start={show} onClose={() => setShow(null)} />}
    </>
  )
}

function MeasureRows({ measures, onChange }: { measures: Measure[]; onChange: (measures: Measure[]) => void }) {
  const set = (index: number, part: Partial<Measure>) => onChange(measures.map((m, i) => (i === index ? { ...m, ...part } : m)))
  return (
    <div className="grid gap-2">
      {measures.map((m, i) => (
        <div key={i} className="grid gap-2 grid-cols-[minmax(0,1fr)_36px] sm:grid-cols-[minmax(0,1fr)_170px_130px_36px]">
          <TextInput aria-label="Maßnahme" placeholder="Was soll passieren" value={m.what} onChange={(what) => set(i, { what })} />
          <Button look="quiet" icon={Trash2} aria-label="Maßnahme löschen" className="sm:order-last" onClick={() => onChange(measures.filter((_, k) => k !== i))} />
          <TextInput aria-label="Wer" placeholder="Wer" value={m.who} onChange={(who) => set(i, { who })} />
          <DateInput aria-label="Bis" value={m.until} onChange={(until) => set(i, { until })} />
        </div>
      ))}
      <div><Button size="sm" icon={Plus} disabled={measures.length >= 12} onClick={() => onChange([...measures, { what: '', who: '', until: null }])}>Maßnahme</Button></div>
    </div>
  )
}
