import { type RefObject, useRef, useState } from 'react'
import { PenLine, Plus, TextQuote, Trash2 } from 'lucide-react'
import { type MatterArea, matterAreas } from '~/core/legal/labels.ts'
import { blockFields } from '~/core/legal/textBlocks.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { Badge, Button, confirm, Dialog, Empty, Field, Form, SearchInput, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'

type Block = Out<'legal', 'textBlocks'>[number]

/** Puts text where the cursor stands and leaves the cursor behind it. */
function insert(field: HTMLTextAreaElement, text: string, onChange: (value: string) => void): void {
  const { selectionStart: from, selectionEnd: to, value } = field
  onChange(value.slice(0, from) + text + value.slice(to))
  requestAnimationFrame(() => (field.focus(), field.setSelectionRange(from + text.length, from + text.length)))
}

/** A button for below the field and its window, which has forms of its own and so stands outside the form. */
export function useTextBlocks(matter: MatterData, field: RefObject<HTMLTextAreaElement | null>, onChange: (value: string) => void) {
  const [open, setOpen] = useState<{ selection: string } | null>(null)
  const start = () => setOpen({ selection: field.current ? field.current.value.slice(field.current.selectionStart, field.current.selectionEnd).trim() : '' })
  return {
    button: <div><Button size="sm" icon={TextQuote} onClick={start}>Textbaustein einfügen</Button></div>,
    dialog: open && <BlockDialog matter={matter} selection={open.selection} onClose={() => setOpen(null)} onPick={(text) => (setOpen(null), field.current && insert(field.current, text, onChange))} />,
  }
}

function BlockDialog({ matter, selection, onPick, onClose }: { matter: MatterData; selection: string; onPick: (text: string) => void; onClose: () => void }) {
  const { data, error } = api.legal.textBlocks.use({ matterId: matter.id })
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Partial<Block> | null>(null)
  if (editing) return <EditBlock block={editing} onClose={() => setEditing(null)} />
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((b) => words.every((w) => `${b.title} ${b.text}`.toLowerCase().includes(w)))
  return (
    <Dialog open size="lg" onClose={onClose} title="Textbausteine" hint="Wird an der Stelle des Cursors eingefügt" footer={<><Button onClick={onClose}>Schließen</Button><Button icon={Plus} onClick={() => setEditing({ text: selection })}>{selection ? 'Markierten Text ablegen' : 'Neuer Baustein'}</Button></>}>
      {error ? <Empty title={error.message} /> : !rows ? <Spinner /> : data!.length === 0 ? <Empty title="Noch keine Textbausteine">Legen Sie Absätze ab, die Sie öfter schreiben. Mandant, Gegenseite und Aktenzeichen setzt OpenKanzlei beim Einfügen ein.</Empty> : (
        <>
          <SearchInput value={search} onChange={setSearch} placeholder="Name oder Text" className="mb-2" />
          {rows.length === 0 && <Empty title="Nichts gefunden" />}
          <ul>
            {rows.map((b) => (
              <li key={b.id} className="flex items-start gap-1 border-b border-line last:border-0">
                <button type="button" onClick={() => onPick(b.filled)} className="min-w-0 flex-1 text-left rounded-md px-2 py-2.5 hover:bg-hover">
                  <span className="flex flex-wrap items-center gap-2 font-medium">{b.title}{b.area && <Badge>{matterAreas[b.area]}</Badge>}</span>
                  <span className="block text-sm text-muted line-clamp-2 whitespace-pre-line">{b.filled}</span>
                </button>
                <Button size="sm" look="quiet" icon={PenLine} className="mt-2" aria-label={`${b.title} ändern`} onClick={() => setEditing(b)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}

function EditBlock({ block, onClose }: { block: Partial<Block>; onClose: () => void }) {
  const [title, setTitle] = useState(block.title ?? '')
  const [area, setArea] = useState<MatterArea | null>(block.area ?? null)
  const [text, setText] = useState(block.text ?? '')
  const [error, setError] = useState<ApiError | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const save = api.legal.saveTextBlock.useMutation({ success: 'Baustein gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const remove = api.legal.removeTextBlock.useMutation({ success: 'Baustein gelöscht', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title={block.id ? 'Baustein ändern' : 'Neuer Baustein'} footer={(
      <>
        {block.id && <Button look="quiet" icon={Trash2} className="mr-auto" onClick={async () => (await confirm({ title: `„${block.title}“ löschen?`, text: 'Der Baustein verschwindet für die ganze Kanzlei. Fertige Schreiben bleiben, wie sie sind.', action: 'Löschen' })) && remove.mutate({ id: block.id! })}>Löschen</Button>}
        <Button onClick={onClose}>Zurück</Button><Button look="primary" type="submit" form="block" busy={save.isPending} disabled={title.trim().length < 2 || text.trim().length < 5}>Speichern</Button>
      </>
    )}>
      <Form id="block" className="grid gap-4" onSubmit={() => save.mutate({ id: block.id, title, area, text })}>
        <Field label="Name"><TextInput value={title} onChange={setTitle} placeholder="Zum Beispiel: Fristsetzung mit Klageandrohung" /></Field>
        <Field label="Rechtsgebiet" hint="In Akten dieses Gebiets steht der Baustein oben."><Select value={area ?? undefined} empty="Alle Rechtsgebiete" onChange={(a) => setArea((a as MatterArea) || null)} options={matterAreas} /></Field>
        <Field label="Text" error={error?.field === 'text' ? error.message : undefined}><TextArea ref={field} rows={10} value={text} onChange={setText} /></Field>
        <section>
          <h3 className="text-sm font-medium text-muted mb-1.5">Aus der Akte einsetzen</h3>
          <div className="flex flex-wrap gap-1.5">{Object.entries(blockFields).map(([key, label]) => <Button key={key} size="sm" onClick={() => field.current && insert(field.current, `{{${key}}}`, setText)}>{label}</Button>)}</div>
        </section>
      </Form>
    </Dialog>
  )
}
