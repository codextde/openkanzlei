import { Copy, Settings2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Button, Callout, confirm, toast } from '../../../kit/index.ts'
import { ExportMenu } from '../../costing/shared.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

export type FarmSettings = Out<'industry', 'farmSettings'>['settings']
export const num = (n: number, digits = 2) => n.toLocaleString('de-DE', { maximumFractionDigits: digits })

/** Client and fiscal year, as every procedure here takes them. */
export function useYear() {
  const client = useClient()
  const { year } = usePeriod()
  return { clientId: client.id, fiscalYearId: year.id, year }
}

export function Tools({ report }: { report: 'umsatzsteuer' | 'flaechen' | 'anbauverzeichnis' | 'tiere' | 'inventar' | 'gewinn' }) {
  const { clientId, fiscalYearId } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmSettings.use({ clientId })
  const [open, setOpen] = useState(false)
  return (
    <>
      <ExportMenu base={`industry/farming/${clientId}/${report}`} params={{ fy: fiscalYearId }} csv={report === 'anbauverzeichnis'} />
      {data && mayWrite && <Button icon={Settings2} onClick={() => setOpen(true)}>Einstellungen</Button>}
      {data && open && <SettingsDialog settings={data.settings} onClose={() => setOpen(false)} />}
    </>
  )
}

/** What the checks found for one tab. */
export function Notices({ tab }: { tab: string }) {
  const { clientId, fiscalYearId } = useYear()
  const { data } = api.industry.checks.use({ clientId, fiscalYearId })
  return (data ?? []).filter((c) => c.pack === 'farming' && c.tab === tab && c.tone !== 'good').map((c) => <Callout key={c.id} tone={c.tone} title={c.title}>{c.text}</Callout>)
}

/** A name with a detail under it, for the first column of a table. */
export const Two = ({ children, detail }: { children: ReactNode; detail?: ReactNode }) => <div className="min-w-0 py-1.5">{children}{detail && <div className="text-sm text-muted">{detail}</div>}</div>

export const CopyButton = ({ text, label, children }: { text: string; label: string; children?: ReactNode }) => (
  <Button size="sm" look="quiet" icon={Copy} aria-label={label} title={label} onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Kopiert'))}>{children}</Button>
)

/** Footer of an edit dialog: delete on the left when there is something to delete. */
export function EditFooter({ form, busy, onClose, onDelete, what }: { form: string; busy: boolean; onClose: () => void; onDelete?: () => void; what: string }) {
  const ask = async () => {
    if (await confirm({ title: `${what} löschen?`, action: 'Löschen', danger: true })) onDelete!()
  }
  return (
    <>
      {onDelete && <Button look="danger" className="mr-auto" onClick={() => void ask()}>Löschen</Button>}
      <Button onClick={onClose}>Abbrechen</Button>
      <Button look="primary" type="submit" form={form} busy={busy}>Speichern</Button>
    </>
  )
}
