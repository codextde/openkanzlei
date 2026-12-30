import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Details, Spinner } from '../../kit/index.ts'
import { atTime } from './parts.tsx'

const actions: Record<string, string> = {
  upload: 'Hochgeladen', change: 'Geändert', reread: 'Neu gelesen', readFailed: 'Nicht lesbar', file: 'Abgelegt', unfile: 'Zurück in den Eingang', delete: 'In den Papierkorb', restore: 'Zurückgeholt', version: 'Neue Fassung', book: 'Gebucht', unbook: 'Buchung zurückgenommen', link: 'Mit Buchung verbunden',
  approvalStart: 'Zur Freigabe gegeben', approve: 'Freigegeben', reject: 'Abgelehnt', approvalWithdraw: 'Freigabe zurückgenommen', question: 'Gefragt', answer: 'Geantwortet', note: 'Notiz', closeQuestion: 'Frage erledigt', pay: 'Zur Zahlung gegeben', share: 'Für den Mandanten freigegeben', letter: 'Brief erstellt',
  limit: 'Zugriff geändert', takeAccess: 'Zugriff genommen', checkOut: 'Ausgecheckt', checkIn: 'Zurückgegeben', finalise: 'Festgeschrieben', index: 'Art und Felder geändert', engagement: 'Auftrag geändert', handOver: 'Angaben übergeben', checkProposal: 'Buchungsvorschlag geprüft', hold: 'Löschsperre gesetzt', unhold: 'Löschsperre aufgehoben',
  runStart: 'In Umlauf gegeben', runWork: 'Im Umlauf erledigt', runSign: 'Abgezeichnet', runReject: 'Im Umlauf zurückgewiesen', runDone: 'Umlauf abgeschlossen', runCancel: 'Umlauf abgebrochen',
}
const detail = (h: Out<'documents', 'history'>[number]): string => {
  const d = h.data as Record<string, unknown>
  return [d.step, d.reason, d.text, d.comment, d.type].filter((t): t is string => typeof t === 'string' && t !== '').join(', ')
}
/** Everything that ever happened to a document, and the text it is found by. */
export function History({ id }: { id: number }) {
  const client = useClient()
  const { data } = api.documents.history.use({ clientId: client.id, id })
  const { data: text } = api.documents.text.use({ clientId: client.id, id })
  if (!data) return <Spinner />
  return (
    <>
      <ol className="flex flex-col gap-3">
        {data.map((h) => (
          <li key={h.id}>
            <div>{actions[h.action] ?? h.action}{h.name ? ` von ${h.name}` : ''}</div>
            <div className="text-sm text-muted">{atTime(h.at)}{detail(h) && `: ${detail(h)}`}</div>
          </li>
        ))}
        {data.length === 0 && <li className="text-muted">Dieses Dokument hat das Programm angelegt.</li>}
      </ol>
      {text && <Details label="Erkannter Text"><pre className="whitespace-pre-wrap break-words text-sm font-sans text-muted max-h-80 overflow-y-auto">{text}</pre></Details>}
    </>
  )
}
