import { useEffect, useState } from 'react'
import type { Depth } from '~/server/modules/documents/clientWork.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Segmented, Spinner } from '../../kit/index.ts'

const words: Record<Depth, string> = {
  upload: 'Der Mandant lädt hoch, sieht den Stand und beantwortet Fragen. Alle Angaben prüft die Kanzlei.',
  data: 'Der Mandant kann Art, Name, Nummer, Datum, Betrag und Zahlung eintragen und berichtigen, solange die Kanzlei den Beleg noch nicht bearbeitet hat. Was er anders angibt als gelesen, wird bei der Prüfung gezeigt.',
  proposal: 'Dazu sieht der Mandant, auf welches Konto gebucht werden soll, und kann ein anderes vorschlagen. Gebucht wird weiter nur in der Kanzlei.',
}

/** How far the people of the client take part in the work on documents. */
export function ClientWorkDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.documents.clientWork.use({ clientId: client.id })
  const [depth, setDepth] = useState<Depth | null>(null)
  useEffect(() => {
    if (data) setDepth((old) => old ?? data.depth)
  }, [data])
  const save = api.documents.saveClientWork.useMutation({ success: 'Mitarbeit gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Mitarbeit des Mandanten" hint={`Was die Personen von ${client.name} mit Belegen tun können.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!depth} onClick={() => depth && save.mutate({ clientId: client.id, depth })}>Speichern</Button></>}>
      {!depth ? <Spinner /> : (
        <div className="flex flex-col gap-3">
          <Segmented label="Umfang" value={depth} onChange={setDepth} items={[{ value: 'upload', label: 'Hochladen' }, { value: 'data', label: 'Mit Angaben' }, { value: 'proposal', label: 'Mit Vorschlag' }]} />
          <p className="min-h-20">{words[depth]}</p>
        </div>
      )}
    </Dialog>
  )
}
