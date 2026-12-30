import { partyRoles, type PartyRole } from '../../../core/legal/labels.ts'
import { compareNames, type Match } from '../../../core/legal/names.ts'
import type { Ctx } from '../../module.ts'

export interface Conflict {
  /** Name that was asked for. */
  query: string
  /** null: the person may not see that client. */
  name: string | null
  as: string
  match: Match
  matter: { id: number; number: string; title: string; closed: boolean } | null
  /** The name stands on the other side of what is asked. */
  opposite: boolean
}

interface Known {
  name: string
  clientId: number
  as: string
  side: 'client' | 'opponent' | 'other'
  matter: Conflict['matter']
}

/** Compares names with all clients, their contacts and every party of every matter (§ 43a Abs. 4 BRAO, § 3 BORA). */
export function findConflicts(c: Ctx, queries: { name: string; side: 'client' | 'opponent' }[], except: { matterId?: number; clientId?: number } = {}): Conflict[] {
  const known: Known[] = [
    ...c.db.all<{ id: number; name: string; contact: string | null; archived: number }>('SELECT id, name, contact, archived FROM clients').flatMap((r): Known[] => {
      const as = r.archived ? 'Früherer Mandant' : 'Mandant'
      return [{ name: r.name, clientId: r.id, as, side: 'client', matter: null }, ...(r.contact && !r.name.includes(r.contact) ? [{ name: r.contact, clientId: r.id, as: `Ansprechpartner von ${r.name}`, side: 'client' as const, matter: null }] : [])]
    }),
    ...c.db.all<{ clientId: number; name: string; role: string; clientName: string }>('SELECT x.clientId, x.name, x.role, c.name AS clientName FROM clientContacts x JOIN clients c ON c.id = x.clientId').map((r): Known => ({ name: r.name, clientId: r.clientId, as: `Kontakt von ${r.clientName}`, side: 'client', matter: null })),
    ...c.db.all<{ id: number; number: string; title: string; status: string; clientId: number; name: string; role: PartyRole }>('SELECT m.id, m.number, m.title, m.status, m.clientId, p.name, p.role FROM legalParties p JOIN legalMatters m ON m.id = p.matterId').filter((r) => r.id !== except.matterId).map((r): Known => ({
      name: r.name, clientId: r.clientId, as: partyRoles[r.role], side: r.role === 'opponent' ? 'opponent' : r.role === 'coClient' ? 'client' : 'other', matter: { id: r.id, number: r.number, title: r.title, closed: r.status === 'closed' },
    })),
  ]
  const seen = new Set<string>()
  return queries.flatMap((q) =>
    known.flatMap((k): Conflict[] => {
      if (q.side === 'client' && k.side === 'client' && k.clientId === except.clientId) return []
      const match = compareNames(q.name, k.name)
      const key = `${q.side} ${q.name} ${k.name} ${k.clientId} ${k.matter?.id}`
      if (!match || seen.has(key)) return []
      seen.add(key)
      const visible = c.can('kanzlei:read', k.clientId)
      return [{ query: q.name, name: visible ? k.name : null, as: visible ? k.as : 'Mandat ohne Einsicht für Sie', match, matter: visible ? k.matter : null, opposite: k.side !== 'other' && k.side !== q.side }]
    }),
  ).sort((a, b) => Number(b.opposite) - Number(a.opposite) || a.match.localeCompare(b.match))
}
