import { createContext, type ReactNode, useContext, useMemo, useState } from 'react'
import { addMonths, endOfMonth, formatMonth, today } from '~/core/dates.ts'
import type { Area, Level, Permission } from '~/server/module.ts'
import { type Out } from './api.ts'

export type Me = Out<'system', 'me'>
export type ClientInfo = Out<'clients', 'get'>

export const MeContext = createContext<Me | null>(null)
export const useMe = (): Me => useContext(MeContext)!

export interface Period {
  /** The fiscal year in view. */
  year: ClientInfo['fiscalYears'][number]
  /** "YYYY-MM", or null for the whole year. */
  month: string | null
  /** First day shown: start of the month, or of the year. */
  from: string
  /** Last day shown. */
  to: string
  label: string
  months: string[]
  set(change: { yearId?: number; month?: string | null }): void
}

interface ClientScope {
  client: ClientInfo
  period: Period
}
export const ClientContext = createContext<ClientScope | null>(null)

/** The Mandant of the current page. Only inside pages with scope "client". */
export const useClient = (): ClientInfo => useContext(ClientContext)!.client
/** Year and month chosen in the bar on top; shared by all pages of the client. */
export const usePeriod = (): Period => useContext(ClientContext)!.period

/** Administration of the whole firm, or of the own site. */
export const useAdmin = (): boolean => {
  const me = useMe()
  return me.role === 'admin' || me.siteAdmin
}

const rank: Record<Level, number> = { none: 0, read: 1, write: 2, commit: 3 }
/** Whether the person has a right, at the client in view or in general. */
export function useRights(): (permission: Permission) => boolean {
  const scope = useContext(ClientContext)
  const me = useMe()
  const perms = scope ? scope.client.access : me.perms
  return (permission) => {
    const [area, level] = permission.split(':') as [Area, Level]
    return me.chief || rank[perms[area] ?? 'none'] >= rank[level]
  }
}
/** Hide what a person may not do: `const mayWrite = useCan('rewe:write')`. The server checks it again. */
export const useCan = (permission: Permission): boolean => useRights()(permission)

/** `start` finds the year at a client whose years have other ids. */
type Choice = { yearId?: number; start?: string; month?: string | null }
const remember = (id: number) => `period:${id}`
const chosen = (id: number): Choice => JSON.parse(sessionStorage.getItem(remember(id)) ?? '{}')
/** Whoever changes the client in November goes on in November. */
export function carryPeriod(from: number, to: number): void {
  const { start, month } = chosen(from)
  if (start) sessionStorage.setItem(remember(to), JSON.stringify({ start, month }))
}
/** The year chosen, the same year at another client, the current one, or the last. */
export function yearFor<T extends { id: number; start: string; end: string }>(years: T[], { yearId, start, month }: Choice, now = today()): T {
  const at = (day: string) => years.find((y) => y.start <= day && y.end >= day)
  return years.find((y) => y.id === yearId) ?? (start ? at(month ? `${month}-01` : start) : undefined) ?? at(now) ?? years[0]!
}

export function ClientProvider({ client, children }: { client: ClientInfo; children: ReactNode }) {
  const [choice, setChoice] = useState(() => chosen(client.id))
  const scope = useMemo<ClientScope>(() => {
    const year = yearFor(client.fiscalYears, choice)
    const months: string[] = []
    for (let m = year.start; m <= year.end; m = addMonths(m, 1)) months.push(m.slice(0, 7))
    const month = choice.month && months.includes(choice.month) ? choice.month : null
    return {
      client,
      period: {
        year, month, months,
        from: month ? `${month}-01` : year.start,
        to: month ? endOfMonth(`${month}-01`) : year.end,
        label: month ? formatMonth(month) : year.name,
        set(change) {
          const yearId = change.yearId ?? year.id
          const next = { yearId, start: client.fiscalYears.find((y) => y.id === yearId)?.start, month: change.month === undefined ? (change.yearId ? null : month) : change.month }
          sessionStorage.setItem(remember(client.id), JSON.stringify(next))
          setChoice(next)
        },
      },
    }
  }, [client, choice])
  return <ClientContext value={scope}>{children}</ClientContext>
}
