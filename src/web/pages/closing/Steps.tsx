import { ChevronRight, Plus } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, cx, Dialog, Empty, Field, Form, Segmented, Select, Spacer, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { Law, Mark, SavedText, Tick, useYear } from './parts.tsx'

type Overview = Out<'closing', 'overview'>
type Step = Overview['steps'][number]
const statusNames = { open: 'Offen', progress: 'In Arbeit', done: 'Erledigt', none: 'Trifft nicht zu' }

/** Arrow keys move, space ticks off, enter opens. */
function moveOn(e: KeyboardEvent<HTMLElement>) {
  if (e.target !== e.currentTarget || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
  e.preventDefault()
  const rows = [...document.querySelectorAll<HTMLElement>('[data-step]')]
  rows[rows.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

export function Steps({ data, onLead }: { data: Overview; onLead: () => void }) {
  const { may } = useYear()
  const [filter, setFilter] = useState<'open' | 'review' | 'all'>(data.progress.done === data.progress.total ? 'all' : 'open')
  const [current, setCurrent] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const shown = data.steps.filter((s) => filter === 'all' || s.id === current || (filter === 'open' ? s.status === 'open' || s.status === 'progress' : s.status === 'done' && !s.reviewedAt))
  const sections = [...new Set(data.steps.map((s) => s.section))]
  return (
    <>
      <Toolbar>
        <Segmented label="Anzeige" value={filter} onChange={setFilter} items={[{ value: 'open', label: 'Offen' }, { value: 'review', label: 'Zu prüfen' }, { value: 'all', label: 'Alle' }]} />
        <Spacer />
        {may && <Button icon={Plus} onClick={() => setAdding(true)}>Eigener Schritt</Button>}
      </Toolbar>
      {shown.length === 0 && <Card><Empty title={filter === 'review' ? 'Nichts zu prüfen' : 'Alles erledigt'} /></Card>}
      {sections.map((section) => {
        const rows = shown.filter((s) => s.section === section)
        const all = data.steps.filter((s) => s.section === section && s.status !== 'none')
        return rows.length > 0 && (
          <Card key={section} flush title={<>{data.areas[section]} <span className="font-normal text-sm text-muted">{all.filter((s) => s.status === 'done').length}/{all.length}</span></>}>
            <ul className="border-t border-line">{rows.map((s) => <StepRow key={s.id} step={s} open={current === s.id} onOpen={() => setCurrent(current === s.id ? null : s.id)} onLead={onLead} />)}</ul>
          </Card>
        )
      })}
      {adding && <AddStep areas={data.areas} sections={sections} onClose={() => setAdding(false)} />}
    </>
  )
}

function StepRow({ step: s, open, onOpen, onLead }: { step: Step; open: boolean; onOpen: () => void; onLead: () => void }) {
  const { key, may } = useYear()
  const set = api.closing.setStep.useMutation()
  const remove = api.closing.removeStep.useMutation()
  const change = (patch: { status?: Step['status']; note?: string | null; reviewed?: boolean }) => set.mutate({ ...key, id: s.id, ...patch })
  const toggle = may ? () => change({ status: s.status === 'done' ? 'open' : 'done' }) : undefined
  return (
    <li className="border-b border-line last:border-0">
      <div data-step tabIndex={0} role="button" aria-expanded={open} onClick={onOpen}
        onKeyDown={(e) => { moveOn(e); if (e.target === e.currentTarget && e.key === ' ') (e.preventDefault(), toggle?.()); if (e.target === e.currentTarget && e.key === 'Enter') onOpen() }}
        className="flex items-center gap-3 px-4 min-h-[40px] py-1.5 cursor-pointer hover:bg-hover">
        <Tick state={s.status} onClick={toggle} label={s.status === 'done' ? 'Wieder öffnen' : 'Erledigt'} />
        <span className={cx('min-w-0', s.status === 'none' && 'text-faint line-through')}>{s.title}</span>
        {s.who === 'mandant' && <Badge>Mandant</Badge>}
        {s.auto && <span className={cx('text-sm truncate max-md:hidden', s.auto.ok ? 'text-muted' : 'text-warn')}>{s.auto.text}</span>}
        <span className="flex-1" />
        {s.note && !open && <span className="text-sm text-muted truncate max-w-[24ch] max-md:hidden">{s.note}</span>}
        <span className="text-sm max-md:hidden"><Mark name={s.doneName} at={s.doneAt} /></span>
        {s.reviewedAt && <Badge tone="good">geprüft</Badge>}
        <ChevronRight size={16} className={cx('text-faint shrink-0 transition-transform', open && 'rotate-90')} />
      </div>
      {open && (
        <div className="pl-[46px] pr-4 pb-4 grid gap-3 max-w-[900px]">
          {s.hint && <p className="text-muted">{s.hint}</p>}
          {s.auto && <p className={cx('md:hidden', s.auto.ok ? 'text-muted' : 'text-warn')}>{s.auto.text}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Status" className="w-40!" disabled={!may} value={s.status} onChange={(status) => change({ status })} options={statusNames} />
            {s.status === 'done' && may && <Button onClick={() => change({ reviewed: !s.reviewedAt })}>{s.reviewedAt ? 'Prüfung zurücknehmen' : 'Als geprüft markieren'}</Button>}
            {s.auto?.page && <Button href={`/${s.auto.page}`}>Buchung ansehen</Button>}
            {s.positions.length > 0 && <Button look="quiet" onClick={onLead}>Bilanzposten ansehen</Button>}
            {!s.key && may && <Button look="quiet" onClick={async () => { if (await confirm({ title: 'Schritt löschen?', text: s.title, action: 'Löschen', danger: true })) remove.mutate({ ...key, id: s.id }) }}>Löschen</Button>}
            {s.law && <Law>{s.law}</Law>}
            {s.reviewedName && <Law>geprüft von {s.reviewedName}</Law>}
          </div>
          <SavedText aria-label="Notiz" placeholder="Notiz" disabled={!may} maxLength={2000} value={s.note ?? ''} onSave={(note) => change({ note })} />
        </div>
      )}
    </li>
  )
}

function AddStep({ areas, sections, onClose }: { areas: Record<string, string>; sections: string[]; onClose: () => void }) {
  const { key } = useYear()
  const [form, setForm] = useState({ section: sections[0]!, title: '', hint: '' })
  const save = api.closing.saveStep.useMutation({ success: 'Hinzugefügt. Er kommt auch im nächsten Jahr wieder.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Eigener Schritt" size="sm" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} type="submit" form="step">Hinzufügen</Button></>}>
      <Form id="step" onSubmit={() => save.mutate({ ...key, ...form })} className="grid gap-3">
        <Field label="Was ist zu tun"><TextInput value={form.title} onChange={(title) => setForm({ ...form, title })} /></Field>
        <Field label="Bereich"><Select value={form.section} onChange={(section) => setForm({ ...form, section })} options={sections.map((value) => ({ value, label: areas[value]! }))} /></Field>
        <Field label="Hinweis"><TextArea rows={3} value={form.hint} onChange={(hint) => setForm({ ...form, hint })} /></Field>
      </Form>
    </Dialog>
  )
}
