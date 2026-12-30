import { useState } from 'react'
import { ChevronDown, Copy, Pencil, Plus, Star, Trash2, Users } from 'lucide-react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, confirm, Menu } from '../../kit/index.ts'
import { CopyTemplate } from './BabTemplateCopy.tsx'
import { type Draft, NewTemplate, type Template, TemplateForm } from './BabTemplateForm.tsx'

/** Everything one can do with the form that is shown. `onChoose` switches to another one, 0 is the standard. */
export function TemplateMenu({ template, templates, onChoose }: { template: Template | null; templates: Template[]; onChoose: (id: number) => void }) {
  const { id: clientId } = useClient()
  const [open, setOpen] = useState<'new' | 'copy' | Draft | null>(null)
  const activate = api.costing.activateBabTemplate.useMutation({ success: 'Der BAB öffnet jetzt mit dieser Gliederung' })
  const remove = api.costing.removeBabTemplate.useMutation({ success: 'Vorlage gelöscht', onSuccess: () => onChoose(0) })
  const saved = (id: number) => (setOpen(null), onChoose(id))
  const duplicate = () => {
    const base = `${template!.name.slice(0, 50)} Kopie`
    const taken = new Set(templates.map((t) => t.name))
    setOpen({ name: taken.has(base) ? `${base} ${templates.length}` : base, data: template!.data })
  }
  const askRemove = async () => (await confirm({ title: `Vorlage „${template!.name}“ löschen?`, text: 'Die Buchungen und Umlagen bleiben, wie sie sind.', action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: template!.id })
  const isDefault = template ? template.active : templates.every((t) => !t.active)
  return (
    <>
      <Menu
        align="start" trigger={(p) => <Button icon={ChevronDown} {...p}>Vorlage</Button>}
        items={[
          template && { label: 'Bearbeiten', icon: Pencil, onSelect: () => setOpen(template) },
          { label: 'Neu anlegen', icon: Plus, onSelect: () => setOpen('new') },
          template && { label: 'Duplizieren', icon: Copy, onSelect: duplicate },
          template && { label: 'Zu anderen Mandanten übertragen', icon: Users, onSelect: () => setOpen('copy') },
          !isDefault && { label: 'Als Vorgabe verwenden', icon: Star, onSelect: () => activate.mutate({ clientId, id: template?.id ?? null }) },
          template && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void askRemove() },
        ]}
      />
      {open === 'new' ? <NewTemplate onClose={() => setOpen(null)} onSaved={saved} /> : open === 'copy' ? template && <CopyTemplate template={template} onClose={() => setOpen(null)} /> : open && <TemplateForm draft={open} onClose={() => setOpen(null)} onSaved={saved} />}
    </>
  )
}
