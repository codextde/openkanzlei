import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm } from '../../kit/index.ts'

/** Why the assistant does not answer here, and the way to change that. */
export function Blocked({ reason, state, instead }: { reason: string; state: Out<'assistant', 'state'>; instead?: string }) {
  const client = useClient()
  const me = useMe()
  const allow = api.assistant.setClients.useMutation({ success: 'Freigegeben' })
  if (me.kind !== 'staff') return <Callout title="Hier gibt es noch keine Antworten">Ihre Kanzlei hat diese Funktion nicht freigeschaltet. Bitte schreiben Sie ihr eine Nachricht.</Callout>
  const admin = me.role === 'admin'
  const release = state.configured && !state.clientActive
  const start = async () => {
    const text = state.local ? 'Das Modell läuft im eigenen Netz, die Daten bleiben im Haus.' : `Fragen, Belege und nachgeschlagene Zahlen dieses Mandanten gehen dann an ${state.host}.`
    if (await confirm({ title: `KI für ${client.name} freigeben?`, text, action: 'Freigeben' })) allow.mutate({ ids: [client.id], active: true })
  }
  return (
    <Callout title={reason} actions={admin && (release ? <Button size="sm" onClick={start}>Freigeben</Button> : <Button size="sm" href="~/verwaltung/ki">Einrichten</Button>)}>
      {instead} {release ? 'Die Freigabe gilt je Mandant.' : 'Möglich sind Claude von Anthropic, jeder Dienst mit OpenAI-Schnittstelle und eigene Modelle, etwa über Ollama.'}{!admin && ' Das macht Ihre Administration unter Verwaltung, KI.'}
    </Callout>
  )
}
