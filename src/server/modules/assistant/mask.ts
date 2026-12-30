import { createMasker, type Known, type Masker, type Replacement } from '../../../core/assistant/mask.ts'
import { type Db, json } from '../../db.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

type Text = string | null | undefined
interface Entry {
  person?: Text
  company?: Text
  street?: Text
  phone?: Text
  taxNumber?: Text
  taxId?: Text
  birthDate?: Text
}
const fields: Record<Exclude<keyof Entry, 'person' | 'company' | 'birthDate'>, 'street' | 'phone' | 'taxNumber' | 'taxId'> = { street: 'street', phone: 'phone', taxNumber: 'taxNumber', taxId: 'taxId' }
function known(e: Entry): Known[] {
  return [
    ...(e.person ? [{ type: 'person', name: e.person } as const] : []),
    ...(e.company ? [{ type: 'company', name: e.company } as const] : []),
    ...(e.birthDate && /^\d{4}-\d\d-\d\d$/.test(e.birthDate) ? [{ type: 'birthDate', date: e.birthDate } as const] : []),
    ...(Object.keys(fields) as (keyof typeof fields)[]).flatMap((k) => (e[k] ? [{ type: fields[k], text: e[k] } as const] : [])),
  ]
}

/** People in stored forms: wage records and tax returns keep them as objects with firstName, lastName, birthDate. */
function peopleIn(value: unknown, family = ''): Known[] {
  if (Array.isArray(value)) return value.flatMap((v) => peopleIn(v, family))
  if (!value || typeof value !== 'object') return []
  const o = value as Record<string, unknown>
  const text = (key: string) => (typeof o[key] === 'string' ? (o[key] as string) : '')
  const [first, last] = [text('firstName') || (text('birthDate') ? text('name') : ''), text('lastName') || family]
  return [
    ...known({ person: first && last ? `${first} ${last}` : first || last, birthDate: text('birthDate') || text('birthday'), street: text('street'), phone: text('phone'), taxId: text('taxId') || text('taxIdNumber') }),
    ...(text('birthName') ? known({ person: text('birthName') }) : []),
    ...(text('accountHolder') ? known({ company: text('accountHolder') }) : []),
    ...(text('employer') ? known({ company: text('employer') }) : []),
    ...(text('svNumber') ? [{ type: 'svNumber', text: text('svNumber') } as const] : []),
    ...Object.values(o).flatMap((v) => (v && typeof v === 'object' ? peopleIn(v, last) : [])),
  ]
}

/** Everybody the firm and this client have on file. Without a client the partners of all of them. */
export function knownFor(db: Db, clientId: number | null): Known[] {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const p = { clientId }
  const mine = clientId === null ? '' : 'WHERE clientId = $clientId'
  const all = <T>(sql: string) => db.all<T>(sql, clientId === null ? undefined : p)
  const clients = db.all<{ id: number; name: string; contact: string | null; street: string | null; phone: string | null; taxNumber: string | null; taxId: string | null }>('SELECT id, name, contact, street, phone, taxNumber, taxId FROM clients')
  return [
    ...clients.filter((c) => c.id === clientId).flatMap((c) => [...known({ ...c, company: c.name }), ...known({ person: c.contact })]),
    ...all<Entry>(`SELECT name AS company, street, phone, taxNumber FROM partners ${mine}`).flatMap(known),
    ...all<Entry>(`SELECT contact AS person FROM partners ${mine}`).flatMap(known),
    ...all<Entry>(`SELECT name AS company, street, phone, birthday AS birthDate FROM clientContacts ${mine}`).flatMap(known),
    ...all<Entry & { firstName: string | null; name: string }>(`SELECT firstName, name, street, taxNumber, taxId FROM shareholders ${mine}`).flatMap((s) => known(s.firstName ? { ...s, person: `${s.firstName} ${s.name}` } : { ...s, company: s.name })),
    ...all<Entry>(`SELECT firstName || ' ' || lastName AS person FROM employees ${mine}`).flatMap(known),
    ...all<{ data: string }>(`SELECT patch AS data FROM employeeChanges ${mine}`).flatMap((r) => peopleIn(json(r.data, {}))),
    ...(clientId === null ? [] : all<{ data: string }>(`SELECT data FROM taxReturns ${mine}`).flatMap((r) => peopleIn(json(r.data, {})))),
    ...all<Entry>(`SELECT p.name AS company, p.street, p.phone FROM legalParties p JOIN legalMatters m ON m.id = p.matterId ${mine}`).flatMap(known),
    ...all<Entry>(`SELECT p.represented AS person FROM legalParties p JOIN legalMatters m ON m.id = p.matterId ${mine}`).flatMap(known),
    ...clients.filter((c) => c.id !== clientId).flatMap((c) => [...known({ company: c.name }), ...known({ person: c.contact })]),
    ...known({ company: own.name, person: own.owner, street: own.street, phone: own.phone, taxNumber: own.taxNumber }),
    ...db.all<Entry>('SELECT name AS person FROM users').flatMap(known),
  ]
}

export const maskerFor = (db: Db, clientId: number | null, saved?: Replacement[]): Masker => createMasker(knownFor(db, clientId), saved)
