import { useState } from 'react'
import { api } from '../../api.ts'
import { Badge, Button, Card, Spinner } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'

/** "Safari auf dem iPhone" out of the user agent. */
export function device(agent: string | null): string {
  if (!agent) return 'Unbekanntes Gerät'
  const pick = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(agent))?.[1]
  const browser = pick([[/Edg/, 'Edge'], [/OPR|Opera/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']])
  const system = pick([[/iPhone/, 'dem iPhone'], [/iPad/, 'dem iPad'], [/Android/, 'Android'], [/Mac OS|Macintosh/, 'dem Mac'], [/Windows/, 'Windows'], [/Linux/, 'Linux']])
  return browser && system ? `${browser} auf ${system}` : (browser ?? agent.slice(0, 60))
}

export function DevicesCard() {
  const sessions = api.system.sessions.use()
  const end = api.system.endSessions.useMutation({ success: 'Abgemeldet' })
  const [all, setAll] = useState(false)
  // This device first, then the ones used last.
  const list = sessions.data?.toSorted((a, b) => Number(b.current) - Number(a.current))
  return (
    <Card title="Angemeldete Geräte" flush actions={list && list.length > 1 && <Button size="sm" onClick={() => end.mutate({})}>Alle anderen abmelden</Button>}>
      {!list ? <Spinner /> : (
        <ul>
          {(all ? list : list.slice(0, 5)).map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-2.5 border-t border-line first:border-0">
              <span className="min-w-0 flex-1"><span className="block">{device(s.agent)}</span><span className="block text-sm text-muted">angemeldet {when(s.createdAt)}, zuletzt aktiv {when(s.lastSeen ?? s.createdAt)}</span></span>
              {s.current ? <Badge tone="accent">dieses Gerät</Badge> : <Button size="sm" look="quiet" onClick={() => end.mutate({ id: s.id })}>Abmelden</Button>}
            </li>
          ))}
          {!all && list.length > 5 && <li className="px-4 py-2 border-t border-line"><Button size="sm" look="quiet" onClick={() => setAll(true)}>Alle {list.length} zeigen</Button></li>}
        </ul>
      )}
    </Card>
  )
}
