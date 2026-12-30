import { formatDate } from '~/core/dates.ts'
import type { FilingStatus } from '~/server/modules/elster/service.ts'
import { upload } from '../../api.ts'
import { Badge } from '../../kit/index.ts'

export const statusNames: Record<FilingStatus, string> = { draft: 'Entwurf', checked: 'Geprüft', approved: 'Freigegeben', sent: 'Ungeklärt', accepted: 'Angenommen', failed: 'Abgelehnt', manual: 'Abgegeben' }
const tones = { draft: 'plain', checked: 'accent', approved: 'accent', sent: 'warn', accepted: 'good', failed: 'bad', manual: 'good' } as const
export const StatusBadge = ({ status }: { status: FilingStatus }) => <Badge tone={tones[status]}>{statusNames[status]}</Badge>
export const isDone = (status: FilingStatus) => status === 'accepted' || status === 'manual'

export const typeNames: Record<string, string> = {
  UStVA: 'Umsatzsteuer-Voranmeldung', UStDV: 'Dauerfristverlängerung', UStSVA: 'Sondervorauszahlung', ZM: 'Zusammenfassende Meldung', LStA: 'Lohnsteuer-Anmeldung', LStB: 'Lohnsteuerbescheinigung', USt: 'Umsatzsteuererklärung', EUER: 'Einnahmenüberschussrechnung',
  ESt: 'Einkommensteuererklärung', KSt: 'Körperschaftsteuererklärung', GewSt: 'Gewerbesteuererklärung', Feststellung: 'Feststellungserklärung', EBilanz: 'E-Bilanz', Sonstige: 'Sonstige Übermittlung',
}
export const logNames: Record<string, string> = {
  prepared: 'Vorbereitet', replaced: 'Mit neuen Zahlen ersetzt', checked: 'Geprüft', failedCheck: 'Prüfung mit Fehlern', asked: 'Freigabe beim Mandanten angefragt', approved: 'Freigegeben', rejected: 'Vom Mandanten abgelehnt', tested: 'Als Testfall gesendet', accepted: 'Angenommen', manual: 'Von Hand übermittelt', failed: 'Nicht angenommen', unclear: 'Keine eindeutige Antwort',
}
export const stamp = (at: string) => `${formatDate(new Date(at).toLocaleDateString('sv-SE'))}, ${new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
export const day = (at: string | null) => (at ? formatDate(at.slice(0, 10)) : '')

export const fileByHand = (target: { clientId: number; id: number }, input: { date: string; ticket: string; file: File | null }) => upload(`/elster/${target.clientId}/${target.id}/manual`, input.file ? [input.file] : [], { date: input.date, ticket: input.ticket })
