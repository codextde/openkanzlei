import { z } from 'zod'
import { refineBwa } from '../../../core/industry/bwa.ts'
import { packOf, packs, suggested } from '../../../core/industry/packs.ts'
import { type Check, type PackId, packIds } from '../../../core/industry/types.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { type Client, client, zId } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { requireFirm } from '../clients/setup.ts'
import { getChart } from '../ledger/chart.ts'
import { offerScheme, schemeFor, useScheme } from '../reports/schemes.ts'
import { servers } from './servers.ts'
import { activePacks, addPackAccounts, type Registered, removePackAccounts, requirePack } from './store.ts'

for (const b of packs.flatMap((p) => p.bwa ?? [])) offerScheme(b.key, { name: b.name, scheme: refineBwa(b.detail) })

const zPack = z.enum(packIds)

/** Report schemes of the pack become own reports of the client; the old ones of the same name are replaced. */
function placeReports(db: Db, c: Client, pack: PackId, userId: number | null): number {
  const reports = packOf(pack).reports ?? []
  for (const r of reports) {
    db.run('DELETE FROM reportTemplates WHERE clientId = ? AND name = ?', [c.id, r.name])
    db.insert('reportTemplates', { clientId: c.id, chart: c.chart, name: r.name, definition: JSON.stringify(r.definition[c.chart]), updatedAt: new Date().toISOString(), updatedBy: userId })
  }
  return reports.length
}

/** Switches a pack on: accounts, reports, and what the pack itself needs. Running it again repairs what is missing. */
export function activatePack(db: Db, c: Client, pack: PackId, userId: number | null = null): Registered & { reports: number } {
  return db.tx(() => {
    db.run('INSERT OR IGNORE INTO industryPacks (clientId, pack, activatedAt, activatedBy) VALUES (?, ?, ?, ?)', [c.id, pack, new Date().toISOString(), userId])
    const accounts = addPackAccounts(db, c, pack)
    const reports = placeReports(db, c, pack, userId)
    const [bwa] = packOf(pack).bwa ?? []
    // A BWA somebody chose stays.
    if (bwa && schemeFor(db, getClient(db, c.id)).key === 'standard') useScheme(db, c.id, bwa.key)
    servers[pack].activated?.(db, c)
    return { ...accounts, reports }
  })
}

export const packApi = {
  packs: client('rewe:read', {}, (c) => {
    const active = new Set(activePacks(c.db, c.clientId))
    const fits = new Set(suggested(c.client))
    return packs.map((p) => ({ id: p.id, name: p.name, text: p.text, active: active.has(p.id), suggested: fits.has(p.id), accounts: p.accounts?.[c.client.chart].length ?? 0, reports: (p.reports ?? []).map((r) => r.name) }))
  }),
  /** What a pack brings along: its accounts as the client has them now, and the legal figures with their source. */
  pack: client('rewe:read', { pack: zPack }, (c, i) => {
    const p = packOf(i.pack)
    const chart = getChart(c.db, c.client)
    return {
      accounts: (p.accounts?.[c.client.chart] ?? []).map((a) => {
        const nr = chart.std(a.nr)
        const now = chart.get(nr)
        return { nr, name: a.name, like: chart.std(a.like), state: !now ? ('missing' as const) : now.name === a.name ? ('there' as const) : ('other' as const), nameNow: now?.name ?? null }
      }),
      rates: p.rates ?? [],
      reports: (p.reports ?? []).map((r) => r.name),
      bwa: (p.bwa ?? []).map((b) => b.name),
    }
  }),
  activatePack: client('rewe:write', { pack: zPack }, (c, i) => {
    requireFirm(c.user)
    const result = activatePack(c.db, c.client, i.pack, c.user.id)
    c.audit('activate', 'industryPack', i.pack, { added: result.added })
    return result
  }),
  /** Entered data stays in the database and comes back when the pack is switched on again. */
  deactivatePack: client('rewe:write', { pack: zPack }, (c, i) => {
    requireFirm(c.user)
    requirePack(c.db, c.clientId, i.pack)
    const removed = removePackAccounts(c.db, c.client, i.pack)
    if (packOf(i.pack).bwa?.some((b) => b.key === schemeFor(c.db, c.client).key)) useScheme(c.db, c.clientId, 'standard')
    c.db.run('DELETE FROM industryPacks WHERE clientId = ? AND pack = ?', [c.clientId, i.pack])
    c.audit('deactivate', 'industryPack', i.pack, { removed })
    return { removed }
  }),
  checks: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return activePacks(c.db, c.clientId).flatMap((pack) => (servers[pack].checks?.(c.db, c.client, fy) ?? []).map((check): Check & { pack: PackId } => ({ ...check, pack })))
  }),
}
