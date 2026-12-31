import { z } from 'zod'
import { isDate, isDayForm } from '../core/dates.ts'
import type { Db } from './db.ts'
import './validation.ts'

/** What a person may see of a client (Mandant) or the firm (Kanzlei). */
export const areas = {
  stammdaten: 'Stammdaten',
  belege: 'Belege',
  rewe: 'Rechnungswesen',
  bank: 'Bank und Zahlungen',
  auftrag: 'Rechnungen schreiben',
  lohn: 'Lohn und Personal',
  steuern: 'Steuern',
  abschluss: 'Jahresabschluss',
  beratung: 'Beratung',
  kanzlei: 'Kanzleiorganisation',
} as const
export type Area = keyof typeof areas
export type Level = 'none' | 'read' | 'write' | 'commit'
export type Permission = `${Area}:${Exclude<Level, 'none'>}`
export type Permissions = Partial<Record<Area, Level>>

export const levelRank: Record<Level, number> = { none: 0, read: 1, write: 2, commit: 3 }

export interface User {
  id: number
  email: string
  name: string
  /** staff works in the firm, client belongs to a Mandant, employee sees only their own payroll. */
  kind: 'staff' | 'client' | 'employee'
  role: 'admin' | 'partner' | 'staff' | 'client' | 'employee'
  allClients: boolean
  perms: Permissions
  /** Works for one site (Standort) only; null for the whole firm. */
  siteId: number | null
  /** Runs the site: its people, clients and log. `role` is then 'partner'. */
  siteAdmin: boolean
  /** The browser session behind this call; missing for API tokens. */
  sessionId?: number
}

export interface Client {
  id: number
  number: number
  name: string
  legalForm: LegalForm
  chart: 'skr03' | 'skr04'
  accountLength: number
  profitMethod: 'bilanz' | 'euer'
  vatMethod: 'soll' | 'ist' | 'none'
  vatPeriod: 'month' | 'quarter' | 'year' | 'none'
  vatExtension: number
  fiscalYearStart: string
  taxNumber: string | null
  taxId: string | null
  vatId: string | null
  taxOffice: string | null
  state: string
  street: string | null
  zip: string | null
  city: string | null
  country: string
  email: string | null
  phone: string | null
  contact: string | null
  industry: string | null
  registerCourt: string | null
  registerNumber: string | null
  tradeTaxRate: number | null
  bankName: string | null
  iban: string | null
  bic: string | null
  creditorId: string | null
  since: string | null
  until: string | null
  notes: string | null
  settings: string
  archived: number
}

export const legalForms = {
  einzelunternehmen: 'Einzelunternehmen',
  freiberufler: 'Freiberufler',
  gbr: 'GbR',
  ohg: 'OHG',
  kg: 'KG',
  gmbh_co_kg: 'GmbH & Co. KG',
  partg: 'Partnerschaftsgesellschaft',
  gmbh: 'GmbH',
  ug: 'UG (haftungsbeschränkt)',
  ag: 'AG',
  eg: 'eG',
  verein: 'Verein',
  stiftung: 'Stiftung',
  kommune: 'Kommune, öffentliche Körperschaft',
  bga: 'Betrieb gewerblicher Art',
  privat: 'Privatperson',
} as const
export type LegalForm = keyof typeof legalForms
export const corporations: LegalForm[] = ['gmbh', 'ug', 'ag', 'eg', 'verein', 'stiftung', 'bga']
export const partnerships: LegalForm[] = ['gbr', 'ohg', 'kg', 'gmbh_co_kg', 'partg']

export class AppError extends Error {
  constructor(
    message: string,
    readonly field?: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export interface Ctx {
  db: Db
  user: User
  /** Checks a right beyond the one the procedure declares. */
  can(permission: Permission, clientId?: number): boolean
  audit(action: string, entity: string, id: number | string | null, data?: unknown): void
  /** As in PublicCtx; missing outside of calls from a page. */
  origin?: string | null
}
export interface ClientCtx extends Ctx {
  client: Client
  clientId: number
}
export interface PublicCtx {
  db: Db
  ip: string
  /** Browser of the visitor, for the list of sessions. */
  agent: string
  setCookie(token: string | null): void
  /** Address of the page that calls, as the browser reports it; null unless the request went to that same address. */
  origin: string | null
}

type Shape = z.ZodRawShape
type In<S extends Shape> = z.output<z.ZodObject<S>>
type Sent<S extends Shape> = keyof S extends never ? {} : z.input<z.ZodObject<S>>

export interface Proc<I = unknown, O = unknown> {
  access: 'public' | 'user' | 'firm' | 'admin' | 'siteAdmin' | 'client'
  permission?: Permission
  input: z.ZodType
  run: (ctx: never, input: never) => O | Promise<O>
  /** Whether it only reads, where the permission says something else: a broken row is left out and named then, see rows.ts. */
  reads?: boolean
  /** Types only: what the browser sends and gets. */
  types?: { input: I; output: O }
}

const make = (access: Proc['access'], permission: Permission | undefined, shape: Shape, run: unknown) => ({ access, permission, input: z.object(shape), run }) as never

/** Anybody, signed in or not. */
export const open = <S extends Shape, O>(shape: S, run: (c: PublicCtx, i: In<S>) => O | Promise<O>): Proc<Sent<S>, Awaited<O>> => make('public', undefined, shape, run)

/** Anybody signed in, for their own things. */
export const self = <S extends Shape, O>(shape: S, run: (c: Ctx, i: In<S>) => O | Promise<O>): Proc<Sent<S>, Awaited<O>> => make('user', undefined, shape, run)

/** Staff of the firm with a right in one area. */
export const firm = <S extends Shape, O>(permission: Permission, shape: S, run: (c: Ctx, i: In<S>) => O | Promise<O>): Proc<Sent<S>, Awaited<O>> =>
  make('firm', permission, shape, run)

/** Administration of the whole firm. */
export const admin = <S extends Shape, O>(shape: S, run: (c: Ctx, i: In<S>) => O | Promise<O>): Proc<Sent<S>, Awaited<O>> => make('admin', undefined, shape, run)

/** Administration, also that of one site; the handler keeps to `c.user.siteId`. */
export const siteAdmin = <S extends Shape, O>(shape: S, run: (c: Ctx, i: In<S>) => O | Promise<O>): Proc<Sent<S>, Awaited<O>> => make('siteAdmin', undefined, shape, run)

/** Anybody with the right for this client. Callers send `clientId`; the handler reads it from the context (c.clientId, c.client). */
export const client = <S extends Shape, O>(permission: Permission, shape: S, run: (c: ClientCtx, i: In<S>) => O | Promise<O>): Proc<Sent<S> & { clientId: number }, Awaited<O>> =>
  make('client', permission, { clientId: z.number().int(), ...shape }, run)

export interface RouteCtx extends Ctx {
  params: Record<string, string>
  url: URL
  req: Request
  /** Loads the client and throws when the right is missing. */
  requireClient(id: number, permission: Permission): Client
}

export interface Job {
  name: string
  /** Minutes between two runs. */
  every: number
  run: (db: Db) => void | Promise<void>
}

export interface Module {
  /** SQL scripts, each run once, in order. Never change one that was released: add another. */
  migrations?: string[]
  api: Record<string, Proc<any, any>>
  /** Raw HTTP for files: 'GET /documents/:id/file', served below /api. */
  routes?: Record<string, (c: RouteCtx) => Response | Promise<Response>>
  /** Same without a session, e.g. webhooks. */
  publicRoutes?: Record<string, (c: { db: Db; params: Record<string, string>; url: URL; req: Request }) => Response | Promise<Response>>
  /** What a public page of the web app carries in its head for readers that run no script, by its path. HTML, so the module escapes it. */
  heads?: Record<string, (c: { db: Db; params: Record<string, string> }) => string | null>
  jobs?: Job[]
  /** Runs once with every start, after the migrations. */
  ready?: (db: Db) => void
  /** Fills the demo firm; runs in module order, after the ledger of the demo clients exists. */
  demo?: (db: Db) => void | Promise<void>
  /** What has to wait until every module has filled the demo. */
  demoLast?: (db: Db) => void | Promise<void>
}

export const defineModule = <M extends Module>(module: M): M => module

let seen: ((day: string) => void) | null = null
/**
 * Reads what is stored already. Before 0.4 a day such as 31 February was taken; with it the rest must stay readable.
 * `note` hears of each one. Only for reading at once, not across an await.
 */
export function withOlderDays<T>(read: () => T, note: (day: string) => void = () => {}): T {
  const before = seen
  seen = note
  try {
    return read()
  } finally {
    seen = before
  }
}
export const isRealDay = (day: string): boolean => isDate(day) || (seen !== null && isDayForm(day) && (seen(day), true))
export const zDate = z.string().regex(/^\d{4}-\d\d-\d\d$/, 'Datum fehlt').refine(isRealDay, 'Diesen Tag gibt es nicht.')
export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Diesen Monat gibt es nicht.')
export const zCents = z.number().int()
export const zId = z.number().int().positive()

export const fileResponse = (body: Uint8Array | string, name: string, mime: string, inline = false): Response =>
  new Response(body as BodyInit, {
    headers: {
      'content-type': mime,
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      ...(mime === 'application/pdf' ? {} : { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" }),
    },
  })
