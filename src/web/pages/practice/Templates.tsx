import { useRef, useState } from 'react'
import { placeholders } from '~/core/practice/letters.ts'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Field, Fields, Form, Select, Sheet, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'

type Template = Out<'practice', 'letterTemplates'>[number]
const recipients = { client: 'Mandant', office: 'Finanzamt' } as const

export function Templates({ adding, onClose }: { adding: boolean; onClose: () => void }) {
  const { data } = api.practice.letterTemplates.use()
  const [open, setOpen] = useState<Template | null>(null)
  return (
    <>
      <Card flush>
        <Table rows={data} rowKey={(t) => t.key} onRow={setOpen} height="calc(100dvh - 210px)"
          columns={[
            { key: 'name', label: 'Vorlage', render: (t) => <span className={t.archived ? 'text-faint' : ''}>{t.name}</span> }, { key: 'subject', label: 'Betreff', wide: true, render: (t) => <span className="block truncate max-w-[56ch] text-muted">{readable(t.subject).split('\n')[0]}</span> },
            { key: 'recipient', label: 'An', value: (t) => recipients[t.recipient] }, { key: 'state', label: '', sortable: false, className: 'text-right', render: (t) => (t.archived ? <Badge>Ausgeblendet</Badge> : t.own ? <Badge tone="accent">Eigener Text</Badge> : null) },
          ]} />
      </Card>
      {(open || adding) && <TemplateSheet key={open?.key ?? 'new'} template={open} onClose={() => (setOpen(null), onClose())} />}
    </>
  )
}
const readable = (text: string) => text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, name: string) => `[${placeholders[name] ?? name}]`)

function TemplateSheet({ template: t, onClose }: { template: Template | null; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = useState({ name: t?.name ?? '', recipient: t?.recipient ?? ('client' as 'client' | 'office'), subject: t?.subject ?? '', body: t?.body ?? '{{anrede}},\n\n\n\nMit freundlichen Grüßen\n\n{{unterzeichner}}', archived: t?.archived ?? false })
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(''))
  const save = api.practice.saveLetterTemplate.useMutation({ success: 'Vorlage gespeichert.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const reset = api.practice.resetLetterTemplate.useMutation({ success: 'Der Standardtext gilt wieder.', onSuccess: onClose })
  const insert = (name: string) => {
    const area = box.current!.querySelector('textarea[data-body]') as HTMLTextAreaElement
    const at = area.selectionStart
    set({ body: `${form.body.slice(0, at)}{{${name}}}${form.body.slice(area.selectionEnd)}` })
    requestAnimationFrame(() => (area.focus(), area.setSelectionRange(at + name.length + 4, at + name.length + 4)))
  }
  const standard = t && !t.key.startsWith('own-')
  return (
    <Sheet open size="lg" onClose={onClose} title={t?.name ?? 'Neue Vorlage'} hint={me.chief ? undefined : 'Vorlagen ändert die Kanzleileitung.'}
      footer={me.chief && <>{standard && t.own && <Button onClick={async () => (await confirm({ title: 'Standardtext zurückholen?', text: 'Ihr eigener Text geht dabei verloren.', action: 'Zurückholen', danger: true })) && reset.mutate({ key: t.key })}>Standardtext zurückholen</Button>}<Button type="submit" form="template" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <div ref={box}>
        <Form id="template" className="grid gap-3.5" onSubmit={() => save.mutate({ ...form, key: t?.key })}>
          {error && <Callout tone="bad">{error}</Callout>}
          <Fields>
            <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
            <Field label="Geht an"><Select value={form.recipient} onChange={(recipient) => set({ recipient })} options={recipients} /></Field>
          </Fields>
          <Field label="Betreff"><TextArea rows={2} value={form.subject} onChange={(subject) => set({ subject })} /></Field>
          <Field label="Text"><TextArea data-body rows={18} value={form.body} onChange={(body) => set({ body })} /></Field>
          <div>
            <div className="text-sm font-medium text-muted mb-1.5">Platzhalter einfügen</div>
            <div className="flex flex-wrap gap-1.5">{Object.entries(placeholders).map(([name, label]) => <button key={name} type="button" onClick={() => insert(name)} className="h-7 px-2 rounded-md border border-line text-sm hover:bg-hover">{label}</button>)}</div>
          </div>
          {t && <Switch checked={!form.archived} onChange={(on) => set({ archived: !on })} label="In der Auswahl zeigen" />}
        </Form>
      </div>
    </Sheet>
  )
}
