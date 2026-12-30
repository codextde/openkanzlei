import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Copy, FilePlus2, FileText, FolderDown, PenLine, Plus, Trash2, X } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { type CaseInputs, type CaseKind, caseKinds } from '~/core/advisory/cases.ts'
import { formatWhole } from '~/core/money.ts'
import { api, ApiError, fileUrl, type Out, queryClient } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, confirm, cx, Dialog, Empty, Field, Form, Menu, MoneyInput, NumberInput, Page, Select, Spinner, Table, TextArea, TextInput, toast } from '../../kit/index.ts'

type AnyCase = Out<'advisory', 'case'>
export interface Editor<K extends CaseKind> {
  input: CaseInputs[K]
  /** Changes some keys; saved by itself after a moment. */
  set: (change: Partial<CaseInputs[K]>) => void
  notes: ReactNode
}
interface FrameProps<K extends CaseKind> {
  kind: K
  title: string
  hint?: string
  tabs?: ReactNode
  /** Text and button of the empty page. */
  intro: string
  children: (editor: Editor<K>) => ReactNode
}

/** Page around saved calculations of one kind: choose, copy, print; changes are saved while typing. */
export function CasePage<K extends CaseKind>(props: FrameProps<K>) {
  const { kind, title, hint, tabs, intro } = props
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const [params, setParams] = useSearchParams()
  const list = api.advisory.cases.use({ clientId: client.id, kind }, { keepPrevious: false })
  const chosen = Number(params.get('fall')) || null
  const id = list.data?.find((c) => c.id === chosen)?.id ?? list.data?.[0]?.id ?? null
  const row = api.advisory.case.use(id ? { clientId: client.id, id } : false, { keepPrevious: false })
  const open = (next: number) => setParams((p) => (p.set('fall', String(next)), p), { replace: true })
  const add = api.advisory.addCase.useMutation({ onSuccess: (r) => open(r.id) })
  if (list.error || row.error) return <Page title={title}>{tabs}<Card><Empty title={(list.error ?? row.error)!.message} /></Card></Page>
  if (!list.data || (id && !row.data)) return <Page title={title} hint={hint}>{tabs}<Spinner /></Page>
  if (!id || !row.data)
    return (
      <Page title={title} hint={hint}>
        {tabs}
        <Card><Empty icon={FilePlus2} title={`${caseKinds[kind]}: noch nichts gerechnet`} action={mayWrite && <Button look="primary" busy={add.isPending} onClick={() => add.mutate({ clientId: client.id, kind })}>Anlegen</Button>}>{intro}</Empty></Card>
      </Page>
    )
  return <Opened key={id} {...props} row={row.data as Extract<AnyCase, { kind: K }>} list={list.data} onOpen={open} onAdd={(from) => add.mutate({ clientId: client.id, kind, from })} />
}

function Opened<K extends CaseKind>({ kind, title, hint, tabs, children, row, list, onOpen, onAdd }: FrameProps<K> & { row: AnyCase; list: Out<'advisory', 'cases'>; onOpen: (id: number) => void; onAdd: (from?: number) => void }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const [input, setInput] = useState(row.input as CaseInputs[K])
  const [notes, setNotes] = useState(row.notes ?? '')
  const [state, setState] = useState<'saved' | 'dirty' | 'failed'>('saved')
  const [renaming, setRenaming] = useState(false)
  const live = useRef({ input: row.input as CaseInputs[K], notes: row.notes ?? '', version: row.version, dirty: false, running: null as Promise<boolean> | null })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    const now = live.current
    if (now.running) await now.running
    if (!now.dirty) return true
    now.dirty = false
    now.running = api.advisory.saveCase.call({ clientId: client.id, id: row.id, version: now.version, input: now.input, notes: now.notes || null }).then(
      (r) => {
        now.version = r.version
        if (!now.dirty) setState('saved')
        void queryClient.invalidateQueries({ queryKey: ['advisory', 'cases'] })
        queryClient.removeQueries({ queryKey: ['advisory', 'case', { clientId: client.id, id: row.id }], type: 'inactive' })
        return true
      },
      (e: unknown) => {
        now.dirty = true
        setState('failed')
        toast(e instanceof ApiError ? e.message : 'Das hat nicht geklappt.', 'bad')
        return false
      },
    )
    const ok = await now.running
    now.running = null
    return ok
  }, [client.id, row.id])
  useEffect(() => () => void flush(), [flush])
  const touched = () => {
    live.current.dirty = true
    setState('dirty')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 900)
  }
  const set = (change: Partial<CaseInputs[K]>) => {
    if (!mayWrite) return
    live.current.input = { ...live.current.input, ...change }
    setInput(live.current.input)
    touched()
  }
  const file = api.advisory.fileCase.useMutation({ success: 'Als PDF in den Belegen abgelegt' })
  const remove = api.advisory.removeCase.useMutation({ success: 'Gelöscht' })
  const print = async () => {
    const tab = window.open('', '_blank')
    if (await flush()) tab?.location.replace(fileUrl(`advisory/${client.id}/cases/${row.id}/pdf`))
    else tab?.close()
  }
  return (
    <Page
      title={title} hint={hint}
      actions={
        <>
          <span className="text-sm text-faint" role="status">{state === 'saved' ? '' : state === 'dirty' ? 'Speichert' : 'Nicht gespeichert'}</span>
          <Select aria-label="Berechnung" className="w-64! max-md:w-48!" value={row.id} onChange={(id) => void flush().then(() => onOpen(id))} options={list.map((c) => ({ value: c.id, label: c.title }))} />
          <Menu
            trigger={(p) => <Button {...p} icon={ChevronDown}>Mehr</Button>}
            items={[
              mayWrite && { label: 'Neu', icon: Plus, onSelect: () => void flush().then(() => onAdd()) }, mayWrite && { label: 'Kopieren', icon: Copy, onSelect: () => void flush().then(() => onAdd(row.id)) },
              mayWrite && { label: 'Umbenennen', icon: PenLine, onSelect: () => setRenaming(true) }, mayWrite && { label: 'PDF bei den Belegen ablegen', icon: FolderDown, onSelect: () => void flush().then((ok) => ok && file.mutate({ clientId: client.id, id: row.id })) },
              mayWrite && { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => {
                if (!(await confirm({ title: `„${row.title}“ löschen?`, text: 'Die Eingaben gehen verloren. Abgelegte PDFs bleiben.', action: 'Löschen', danger: true }))) return
                live.current.dirty = false
                remove.mutate({ clientId: client.id, id: row.id })
              } },
            ]}
          />
          <Button look="primary" icon={FileText} onClick={() => void print()}>PDF</Button>
        </>
      }
    >
      {tabs}
      <fieldset disabled={!mayWrite} className="contents">
        {children({ input, set, notes: (
          <Card title="Unser Rat"><Field label="Steht am Ende des PDFs"><TextArea rows={3} value={notes} onChange={(v) => (setNotes(v), (live.current.notes = v), touched())} /></Field></Card>
        ) })}
      </fieldset>
      {renaming && <Rename title={row.title} onClose={() => setRenaming(false)} onSave={async (name) => {
        if (!(await flush())) return
        const r = await api.advisory.saveCase.call({ clientId: client.id, id: row.id, version: live.current.version, title: name }).catch((e: Error) => (toast(e.message, 'bad'), null))
        if (!r) return
        live.current.version = r.version
        setRenaming(false)
        void queryClient.invalidateQueries({ queryKey: ['advisory'] })
      }} />}
    </Page>
  )
}

function Rename({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (title: string) => void }) {
  const [name, setName] = useState(title)
  return (
    <Dialog open size="sm" onClose={onClose} title="Umbenennen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="rename" disabled={!name.trim()}>Speichern</Button></>}>
      <Form id="rename" onSubmit={() => onSave(name)}><Field label="Name"><TextInput value={name} onChange={setName} autoFocus /></Field></Form>
    </Dialog>
  )
}

/** Inputs left, results right; on a phone one below the other. */
export const Sides = ({ inputs, children }: { inputs: ReactNode; children: ReactNode }) => (
  <div className="grid gap-4 items-start lg:grid-cols-[340px_minmax(0,1fr)]">
    <div className="min-w-0 grid gap-4">{inputs}</div>
    <div className="min-w-0 grid gap-4">{children}</div>
  </div>
)

interface FieldProps<T> {
  label: ReactNode
  value: T
  onChange: (value: T) => void
  hint?: ReactNode
}
export const Cash = ({ label, value, onChange, hint }: FieldProps<number>) => <Field label={label} hint={hint}><MoneyInput value={value} onChange={(v) => onChange(v ?? 0)} /></Field>
export const Num = ({ label, value, onChange, hint, digits }: FieldProps<number> & { digits?: number }) => <Field label={label} hint={hint}><NumberInput digits={digits} value={value} onChange={(v) => onChange(v ?? 0)} /></Field>

export const whole = (cents: number) => `${formatWhole(cents)} €`
export const percent = (n: number | null, digits = 1) => (n === null ? '–' : `${n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`)

export interface EditColumn<T> {
  label: string
  /** CSS width of the column in the grid. */
  width: string
  cell: (row: T, set: (change: Partial<T>) => void) => ReactNode
  right?: boolean
}
/** Small list that is edited in place; every row has the same inputs. */
export function EditRows<T>({ rows, onChange, columns, create, add, empty, narrow }: { rows: T[]; onChange: (rows: T[]) => void; columns: EditColumn<T>[]; create: () => T; add: string; empty?: string; /** Few columns: fits a phone without scrolling. */ narrow?: boolean }) {
  const grid = { gridTemplateColumns: `${columns.map((c) => c.width).join(' ')} 32px` }
  return (
    <div className="overflow-x-auto">
      <div className={cx('grid gap-1.5 *:min-w-auto', !narrow && 'min-w-[560px]')}>
        {rows.length > 0 && <div className="grid gap-2 text-sm text-muted" style={grid}>{columns.map((c) => <span key={c.label} className={c.right ? 'text-right pr-2.5' : ''}>{c.label}</span>)}<span /></div>}
        {rows.length === 0 && empty && <p className="text-muted">{empty}</p>}
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 items-center" style={grid}>
            {columns.map((c) => <div key={c.label} className="min-w-0">{c.cell(row, (change) => onChange(rows.map((r, n) => (n === index ? { ...r, ...change } : r))))}</div>)}
            <Button look="quiet" size="sm" icon={X} aria-label="Zeile entfernen" onClick={() => onChange(rows.filter((_, n) => n !== index))} />
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => onChange([...rows, create()])}>{add}</Button></div>
      </div>
    </div>
  )
}

export interface Row {
  id: string
  label: ReactNode
  values: (number | string | null)[]
  sum?: boolean
  /** The best of all rows. */
  mark?: boolean
}
/** Figures in columns, whole euros. */
export const Figures = ({ head, rows, first = 'In Euro' }: { head: ReactNode[]; rows: Row[]; first?: string }) => (
  <div className={head.length > 6 ? '[&_td]:px-2! [&_th]:px-2! [&_:is(td,th):first-child]:pl-4! [&_:is(td,th):last-child]:pr-4!' : '[&_:is(td,th):first-child]:pl-4! [&_:is(td,th):last-child]:pr-4!'}><Table<Row>
    rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.sum ? 'font-semibold bg-sunken' : r.mark ? 'text-good font-semibold' : undefined)}
    columns={[{ key: 'label', label: first, sortable: false, render: (r) => r.label }, ...head.map((label, n) => ({ key: String(n), label, type: 'number' as const, sortable: false, render: (r: Row) => (typeof r.values[n] === 'number' ? formatWhole(r.values[n]) : r.values[n]) }))]}
  /></div>
)
