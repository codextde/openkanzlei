import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Form, MoneyInput, Spinner, TextInput } from '../../kit/index.ts'

type Settings = Out<'audit', 'settings'>
export function LimitsDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.audit.settings.use({ clientId: client.id })
  return data ? <Inner settings={data} onClose={onClose} /> : <Dialog open onClose={onClose} title="Grenzwerte"><Spinner /></Dialog>
}
function Inner({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const client = useClient()
  const [floor, setFloor] = useState<number | null>(settings.floor)
  const [limits, setLimits] = useState<{ amount: number | null; label: string }[]>(settings.limits)
  const save = api.audit.saveSettings.useMutation({ success: 'Gespeichert. Gilt ab der nächsten Auswertung.', onSuccess: onClose })
  const set = (i: number, change: Partial<(typeof limits)[number]>) => setLimits(limits.map((l, n) => (n === i ? { ...l, ...change } : l)))
  const full = limits.filter((l) => l.amount && l.label.trim()) as Settings['limits']
  const ready = floor !== null && full.length === limits.length
  return (
    <Dialog open onClose={onClose} title="Grenzwerte" hint={`Für ${client.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="limits" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="limits" className="grid gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, floor, limits: full })}>
        <Field label="Kleinere Buchungen übergehen" hint="Unter diesem Betrag fragt die Auswertung nicht nach" className="max-w-[220px]"><MoneyInput value={floor} onChange={setFloor} /></Field>
        <div className="grid gap-2">
          <div className="font-medium">Grenzen für Rechnungen</div>
          <p className="text-sm text-muted -mt-1.5">Gesucht wird nach Rechnungen knapp darunter und nach Aufträgen, die geteilt wurden. Beträge sind brutto.</p>
          {limits.map((l, i) => (
            <div key={i} className="flex gap-2">
              <div className="w-32 shrink-0"><MoneyInput aria-label="Betrag" value={l.amount} onChange={(amount) => set(i, { amount })} /></div>
              <div className="flex-1"><TextInput aria-label="Bezeichnung" value={l.label} onChange={(label) => set(i, { label })} /></div>
              <Button look="quiet" icon={X} aria-label="Entfernen" onClick={() => setLimits(limits.filter((_, n) => n !== i))} />
            </div>
          ))}
          {limits.length < 12 && <div><Button size="sm" icon={Plus} onClick={() => setLimits([...limits, { amount: null, label: '' }])}>Grenze</Button></div>}
        </div>
      </Form>
    </Dialog>
  )
}
