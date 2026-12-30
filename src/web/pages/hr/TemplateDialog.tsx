import { useEffect, useState } from 'react'
import { ArrowLeft, FolderInput, Printer } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, MoneyInput, NumberInput, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'

type Template = Out<'hr', 'templates'>[number]
type Values = Template['values']

/** Contract, reference, warning: fill in, look at the PDF, print or file it. */
export function TemplateDialog({ employeeId, onClose }: { employeeId: number; onClose: () => void }) {
  const client = useClient()
  const { data } = api.hr.templates.use({ clientId: client.id, employeeId })
  const [chosen, setChosen] = useState<Template | null>(null)
  if (chosen) return <Fill template={chosen} employeeId={employeeId} onBack={() => setChosen(null)} onClose={onClose} />
  return (
    <Dialog open title="Schreiben aus Vorlage" onClose={onClose}>
      {!data ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-4">
          <ul className="border border-line rounded-lg">{data.map((t) => <li key={t.key} className="border-t border-line first:border-0"><button type="button" className="w-full text-left px-4 py-2.5 hover:bg-hover" onClick={() => setChosen(t)}><span className="block font-medium">{t.title}</span><span className="block text-sm text-muted">{t.hint}</span></button></li>)}</ul>
          <Callout tone="warn">Die Vorlagen sind eigene Muster und keine Rechtsberatung. Lassen Sie den Text vor der ersten Verwendung von einem Anwalt prüfen.</Callout>
        </div>
      )}
    </Dialog>
  )
}

function Fill({ template: t, employeeId, onBack, onClose }: { template: Template; employeeId: number; onBack: () => void; onClose: () => void }) {
  const client = useClient()
  const [values, setValues] = useState<Values>(t.values)
  const [checked, setChecked] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const make = api.hr.makeTemplate.useMutation({ onError: (e) => (setError(e), setUrl(null), true) })
  const file = api.hr.makeTemplate.useMutation({ success: 'In der Personalakte abgelegt', onSuccess: onClose })
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  const input = { clientId: client.id, employeeId, key: t.key, values, checked }
  const preview = async () => {
    setError(null)
    const { pdf } = await make.mutateAsync(input).catch(() => ({ pdf: null }))
    if (pdf) setUrl(URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' })))
  }
  // A change makes the picture on the right out of date.
  const set = (key: string, value: Values[string]) => (setValues({ ...values, [key]: value }), setUrl(null))
  return (
    <Dialog open size="xl" title={t.title} hint={t.hint} onClose={onClose}
      footer={<>
        <span className="flex-1"><Checkbox checked={checked} onChange={(v) => (setChecked(v), setUrl(null))} label="Text ist anwaltlich geprüft (Entwurfsvermerk weglassen)" /></span>
        <Button icon={ArrowLeft} onClick={onBack}>Zurück</Button>
        {url ? <><Button icon={Printer} onClick={() => window.open(url, '_blank')}>Öffnen und drucken</Button><Button look="primary" icon={FolderInput} busy={file.isPending} onClick={() => file.mutate({ ...input, file: true })}>Ablegen</Button></> : <Button look="primary" busy={make.isPending} onClick={preview}>Vorschau</Button>}
      </>}>
      <div className="grid gap-5 lg:grid-cols-2 items-start">
        <div className="grid grid-cols-1 gap-3.5">
          {t.warnings.length > 0 && <Callout tone="bad" title="Vor der Kündigung prüfen">{t.warnings.map((w) => <div key={w}>{w}</div>)}</Callout>}
          {t.paper && <Callout tone="warn">{t.paper}</Callout>}
          <Fields>
            {t.fields.map((f) => {
              const at = error?.field === f.key ? error.message : undefined
              const v = values[f.key]
              if (f.type === 'yes') return <div key={f.key} className="sm:col-span-2"><Checkbox checked={Boolean(v)} onChange={(x) => set(f.key, x)} label={f.label} /></div>
              return (
                <Field key={f.key} label={f.label} hint={f.hint} error={at} className={f.type === 'long' ? 'sm:col-span-2' : ''}>
                  {f.type === 'long' ? <TextArea rows={4} value={v as string} onChange={(x) => set(f.key, x)} /> : f.type === 'date' ? <DateInput value={v as string | null} onChange={(x) => set(f.key, x)} /> : f.type === 'money' ? <MoneyInput value={v as number | null} onChange={(x) => set(f.key, x)} /> : f.type === 'number' ? <NumberInput value={v as number | null} onChange={(x) => set(f.key, x)} />
                    : f.type === 'choice' ? <Select value={v as string} onChange={(x) => set(f.key, x)} options={f.options ?? {}} /> : <TextInput value={v as string} onChange={(x) => set(f.key, x)} />}
                </Field>
              )
            })}
          </Fields>
          {error && !t.fields.some((f) => f.key === error.field) && <Callout tone="bad">{error.message}</Callout>}
        </div>
        <div className="lg:sticky lg:top-0">{url ? <iframe title={t.title} src={`${url}#navpanes=0&view=FitH`} className="w-full h-[62vh] rounded-lg border border-line bg-sunken" /> : <div className="h-[62vh] grid place-items-center rounded-lg border border-dashed border-line-strong text-muted max-lg:hidden">Hier erscheint die Vorschau.</div>}</div>
      </div>
    </Dialog>
  )
}
