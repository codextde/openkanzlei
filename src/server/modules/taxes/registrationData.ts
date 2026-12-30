import { type Cents, allocate, round, sum } from '../../../core/money.ts'
import { wageTaxRhythm } from '../../../core/tax/deadlines.ts'
import { type Db, json } from '../../db.ts'
import { type Client, legalForms } from '../../module.ts'
import { unseal } from '../../secrets.ts'
import { type IntakeForm, zIntake } from '../clients/intakeForm.ts'
import { fullName, type Shareholder, shareholders } from '../closing/shareholders.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { putStatutes } from './bodyRequests.ts'
import type { RequestKey } from './forms/requests.ts'
import { ownIncome } from './incomeKind.ts'
import { automaticId, type Data, only, pathOf, type Suggestions, type Value } from './forms/types.ts'

const fromClient = 'Stammdaten'
const fromIntake = 'Aufnahmebogen'

/** What the client has written into the onboarding form, once the firm has taken it over. */
function intakeOf(db: Db, clientId: number): IntakeForm | null {
  const sealed = db.value<string>("SELECT data FROM intakes WHERE clientId = ? AND status = 'done' AND data IS NOT NULL ORDER BY id DESC LIMIT 1", [clientId])
  return sealed ? (zIntake.safeParse(json(unseal(db, sealed), {})).data ?? null) : null
}
export function nameParts(name: string): { firstName: string; lastName: string } {
  const [last, first] = name.split(',').map((x) => x.trim())
  if (first) return { firstName: first, lastName: last! }
  const words = name.replace(/^((Dr|Prof)\.\s+)+/, '').trim().split(/\s+/)
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1) ?? '' }
}

export class Filler {
  readonly suggestions: Suggestions = {}
  /** The first source that knows a value wins. */
  put(path: string, value: Value | undefined, source: string): void {
    if (value === null || value === undefined || value === '' || value === false || this.suggestions[path]) return
    this.suggestions[path] = { value, source }
  }
  one = (group: string, field: string, value: Value | undefined, source = fromClient): void => this.put(pathOf(group, only, field), value, source)
}
export function putAddress(f: Filler, group: string, c: Pick<Client, 'street' | 'zip' | 'city'>, source = fromClient): void {
  for (const field of ['street', 'zip', 'city'] as const) f.one(group, field, c[field], source)
}

interface Holder {
  id: string
  values: Record<string, Value | undefined>
  source: string
  manager: boolean
}
/** Owners from the master data, otherwise the people of the onboarding form. */
function holdersOf(owners: Shareholder[], intake: IntakeForm | null): Holder[] {
  if (owners.length)
    return owners.map((s) => ({
      id: automaticId(s.id), source: 'Gesellschafter', manager: s.manager,
      values: { name: fullName(s), person: s.person, role: s.role === 'limited' ? 'limited' : 'unlimited', street: s.street, zip: s.zip, city: s.city, taxNumber: s.taxNumber, taxId: s.taxId, since: s.since, nominal: s.nominal, share: `${s.numerator}/${s.denominator}` },
    }))
  return (intake?.people ?? []).map((p, i) => ({
    id: automaticId('bogen', i + 1), source: fromIntake, manager: p.role === 'managing',
    values: { name: p.name, person: 'natural', role: 'unlimited', street: p.street, zip: p.zip, city: p.city, birthDate: p.birthDate, taxId: p.taxId, share: p.share === null ? null : `${p.share}/100`, phone: p.phone },
  }))
}
const ratio = (share: Value | undefined): number => {
  const [part = 0, whole = 1] = String(share ?? '0/1').split('/').map(Number)
  return whole ? part / whole : 0
}

/** Values for the questionnaires, and the entries that follow the owners. */
export function registrationData(db: Db, c: Client, key: RequestKey, data: Data): { suggestions: Suggestions; entries: Record<string, string[]> } {
  const f = new Filler()
  const intake = intakeOf(db, c.id)
  const own = (group: string, field: string): Value => data[group]?.find((i) => i.id === only)?.values[field] ?? f.suggestions[pathOf(group, only, field)]?.value ?? null
  const single = key === 'registerPerson'
  const holders = holdersOf(shareholders(db, c.id), intake)

  if (single) {
    const owner = intake?.people.find((p) => p.role === 'owner') ?? intake?.people[0]
    const name = nameParts(c.contact ?? owner?.name ?? c.name)
    f.one('person:A', 'firstName', name.firstName)
    f.one('person:A', 'lastName', name.lastName)
    f.one('person:A', 'taxId', c.taxId)
    if (owner) {
      f.one('person:A', 'birthDate', owner.birthDate, fromIntake)
      f.one('person:A', 'taxId', owner.taxId, fromIntake)
      putAddress(f, 'person:A', owner, fromIntake)
    }
    const church = intake?.church?.toLowerCase() ?? ''
    f.one('person:A', 'religion', /^(rk|röm|kath)/.test(church) ? 'rk' : /^(ev|luth|prot)/.test(church) ? 'ev' : /^(kein|ohne|nein)/.test(church) ? 'none' : church ? 'other' : null, fromIntake)
    f.one('business', 'name', c.name)
    putAddress(f, 'business', c)
    putAddress(f, 'person:A', c)
  } else {
    f.one('company', 'name', c.name)
    if (key !== 'registerForeign') f.one('company', 'legalForm', legalForms[c.legalForm])
    putAddress(f, 'company', c)
  }
  const place = single ? 'business' : 'company'
  f.one(place, 'start', intake?.start, fromIntake)
  f.one('founding', 'kind', intake?.founding === 'new' || intake?.founding === 'takeover' ? intake.founding : null, fromIntake)
  f.one('founding', 'date', own(place, 'start'), 'Beginn der Tätigkeit')
  f.one('activity', 'text', intake?.activity, fromIntake)
  f.one('activity', 'text', c.industry)
  f.one('contact', 'phone', c.phone)
  f.one('contact', 'email', c.email)
  f.one('bank', 'iban', c.iban)
  f.one('bank', 'holder', c.iban ? c.name : null)
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  for (const field of ['name', 'street', 'zip', 'city', 'phone', 'email'] as const) f.one('adviser', field, firm[field], 'Kanzlei')
  if (c.registerNumber) {
    f.one('register', 'state', 'entered')
    f.one('register', 'court', c.registerCourt)
    f.one('register', 'number', c.registerNumber)
  }
  if (key === 'registerBody') putStatutes(f, db, c)
  const corporate = key === 'registerCompany' || key === 'registerForeign'
  if (!corporate) f.one('profit', 'method', c.profitMethod)
  const fiscal = c.fiscalYearStart.slice(5) === '01-01' ? null : c.fiscalYearStart
  f.one(corporate ? 'company' : 'profit', 'fiscalStart', fiscal)

  f.one('wages', 'all', intake?.employees || null, fromIntake)
  f.one('wages', 'start', intake?.wagesFrom, fromIntake)
  const tax = own('wages', 'tax')
  if (tax !== null) f.one('wages', 'rhythm', wageTaxRhythm(Number(tax)), 'Aus der erwarteten Lohnsteuer, § 41a Abs. 2 EStG')
  f.one('vat', 'first', intake?.revenueFirst, fromIntake)
  f.one('vat', 'next', intake?.revenueNext, fromIntake)
  f.one('vat', 'small', intake ? { yes: 'use', no: 'waive', unsure: null }[intake.smallBusiness] : null, fromIntake)
  f.one('vat', 'small', c.vatMethod === 'none' ? 'use' : null)
  f.one('vat', 'method', c.vatMethod === 'none' ? null : c.vatMethod)
  f.one('vat', 'vatId', intake?.wantsVatId, fromIntake)
  f.one('vat', 'oldVatId', c.vatId)

  if (single) {
    const own = ownIncome(db, c)?.kind
    const kind = own === 'free' || own === 'farm' ? own : 'trade'
    f.one('forecastFirst:A', kind, intake?.profitFirst, fromIntake)
    f.one('forecastNext:A', kind, intake?.profitNext, fromIntake)
    return { suggestions: f.suggestions, entries: {} }
  }
  const managers = holders.filter((h) => h.manager)
  for (const h of managers) for (const field of ['name', 'street', 'zip', 'city', 'birthDate', 'phone', 'taxNumber', 'taxId']) f.put(pathOf('manager', h.id, field), h.values[field], h.source)
  if (key === 'registerBody') return { suggestions: f.suggestions, entries: { manager: managers.map((h) => h.id) } }
  if (corporate) {
    for (const [group, amount] of [['forecastFirst', intake?.profitFirst], ['forecastNext', intake?.profitNext]] as const) {
      f.one(group, 'income', amount, fromIntake)
      f.one(group, 'tradeIncome', amount, fromIntake)
    }
    for (const h of holders) {
      for (const field of ['name', 'person', 'street', 'zip', 'city', 'birthDate', 'taxNumber', 'taxId', 'nominal']) f.put(pathOf('holder', h.id, field), h.values[field], h.source)
      f.put(pathOf('holder', h.id, 'share'), h.values.share ? round(ratio(h.values.share) * 100, 4) : null, h.source)
    }
    f.one('capital', 'amount', sum(holders.map((h) => Number(h.values.nominal ?? 0))) || null, 'Summe der Anteile')
    return { suggestions: f.suggestions, entries: { holder: holders.map((h) => h.id), manager: managers.map((h) => h.id) } }
  }
  f.one('forecast', 'first', intake?.profitFirst, fromIntake)
  f.one('forecast', 'next', intake?.profitNext, fromIntake)
  for (const h of holders) for (const field of ['name', 'person', 'role', 'street', 'zip', 'city', 'birthDate', 'taxNumber', 'taxId', 'since', 'share']) f.put(pathOf('partner', h.id, field), h.values[field], h.source)
  const weights = holders.map((h) => ratio(h.values.share))
  const parts = (amount: Value): Cents[] => (amount === null || !sum(weights) ? [] : allocate(Number(amount), weights))
  const [first, next] = [parts(own('forecast', 'first')), parts(own('forecast', 'next'))]
  holders.forEach((h, i) => {
    f.put(pathOf('partner', h.id, 'profitFirst'), first[i], 'Anteil am erwarteten Gewinn')
    f.put(pathOf('partner', h.id, 'profitNext'), next[i], 'Anteil am erwarteten Gewinn')
  })
  return { suggestions: f.suggestions, entries: { partner: holders.map((h) => h.id), manager: managers.map((h) => h.id) } }
}
