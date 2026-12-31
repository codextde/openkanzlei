import { z } from 'zod'
import { formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { advantages, type BusTrip, busUse, declarationDue, type Energy, energyLaw, energyRelief, type EnergyRelief, type Firm, isTransit, needsMonth, partOf, type Period, periodNames, periodRule, reliefDeadline, type ReliefId, reliefIds, reliefOf, usesOf } from '../../../core/tax/reliefs/energy.ts'
import { firmSizes, type FirmSize } from '../../../core/tax/reliefs/stateAid.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { legalGroup } from '../reports/data.ts'
import { keepDeadline } from './deadline.ts'
import { addressOf, type Declaration, energySheets, type Facts, factsOf, lastCapital, quantity, zFacts } from './energySheets.ts'
import { type FormSection, section } from './form.ts'

interface UseRow {
  id: number
  year: number
  month: number | null
  energy: Energy
  use: string
  quantity: number
  note: string | null
  trip: string | null
}
interface ClaimRow {
  year: number
  relief: ReliefId
  part: number
  filedOn: string
  amount: number
  paidOn: string | null
  paid: number | null
}
const [firstYear, lastYear] = energyLaw.years as [number, number]
const zYear = z.number().int().min(firstYear).max(lastYear)
const zRelief = z.enum(reliefIds)

/** Guess from the name of the trade; the person confirms it. */
const firmGuess = (owner: Client): Firm => (/landwirt|forst|hofladen|gärtner|weinbau|imker/i.test(owner.industry ?? '') ? 'farm' : /gewerbe|handwerk|tischler|bau|herstell|produ|fertig|bäcker|metall|druck/i.test(owner.industry ?? '') ? 'production' : 'other')

/** Farming and fishing report from 10,000 euro on (§ 3 Abs. 1 Nr. 1, 2 EnSTransV). */
const smallScale = (f: Facts) => f.primary || f.fishery
const refOf = (clientId: number, year: number, relief: ReliefId) => `relief:energy:${clientId}:${year}:${relief}`

export function loadEnergy(db: Db, owner: Client, year: number) {
  const chosen = db.value<Firm>('SELECT firm FROM energyYears WHERE clientId = ? AND year <= ? ORDER BY year DESC LIMIT 1', [owner.id, year])
  const firm = chosen ?? firmGuess(owner)
  const facts = factsOf(db, owner, year, firm)
  const rows = db.all<UseRow>('SELECT id, year, month, energy, use, quantity, note, trip FROM energyUse WHERE clientId = ? AND year = ? ORDER BY energy, month, id', [owner.id, year])
  const claims = db.all<ClaimRow>('SELECT * FROM energyClaims WHERE clientId = ? AND year = ?', [owner.id, year])
  const periods = Object.fromEntries(db.all<{ relief: ReliefId; period: Period }>('SELECT relief, period FROM energyPeriods WHERE clientId = ? AND year = ?', [owner.id, year]).map((p) => [p.relief, p.period])) as Partial<Record<ReliefId, Period>>
  const paid = paidByYear(db, owner.id)
  const reliefs = energyRelief({ year, firm, quantities: rows, periods }).map((r) => {
    const claim = claims.find((c) => c.relief === r.id && c.part === r.part) ?? null
    return { ...r, claim, declareBy: claim?.paidOn ? declareBy(paid, r.id, yearOf(claim.paidOn), smallScale(facts)) : null }
  })
  return { year, firm, confirmed: chosen !== null, facts, rows: rows.map((x) => ({ ...x, trip: x.trip ? (JSON.parse(x.trip) as BusTrip) : null })), reliefs, periods, advantages: advantages(year, rows), due: reliefDeadline(year), uses: usesOf(year) }
}
export type EnergyData = ReturnType<typeof loadEnergy>

/** Refunds of one relief in one calendar year count together, whatever year they were for (§ 5 EnSTransV). */
const paidByYear = (db: Db, clientId: number) => db.all<{ relief: ReliefId; paidYear: number; paid: number }>('SELECT relief, CAST(substr(paidOn, 1, 4) AS INTEGER) paidYear, SUM(paid) paid FROM energyClaims WHERE clientId = ? AND paidOn IS NOT NULL GROUP BY 1, 2', [clientId])
const declareBy = (paid: ReturnType<typeof paidByYear>, relief: ReliefId, year: number, primary: boolean) =>
  energyLaw.reliefs[relief].stateAid ? declarationDue({ year, primary, amount: paid.find((p) => p.relief === relief && p.paidYear === year)?.paid ?? 0 }) : null

/** Declarations on refunds of this consumption year, and notices on its reduced rates. */
export function declarationsOf(db: Db, owner: Client, data: EnergyData): Declaration[] {
  const paid = paidByYear(db, owner.id)
  const years = [...new Set(data.reliefs.filter((r) => r.declareBy).map((r) => `${r.id}:${yearOf(r.claim!.paidOn!)}`))]
  const refunds = years.map((key): Declaration => {
    const [id, text] = key.split(':') as [ReliefId, string]
    const year = Number(text)
    const rows = db.all<ClaimRow>("SELECT * FROM energyClaims WHERE clientId = ? AND relief = ? AND substr(paidOn, 1, 4) = ? ORDER BY year, part", [owner.id, id, text]).flatMap((c) => (c.year === data.year ? data : loadEnergy(db, owner, c.year)).reliefs.find((r) => r.id === id && r.part === c.part)?.rows ?? [])
    return { key: `${id}-${year}`, kind: 'refund', law: energyLaw.reliefs[id].law, year, rows, amount: paid.find((p) => p.relief === id && p.paidYear === year)!.paid, due: declareBy(paid, id, year, smallScale(data.facts))! }
  })
  const notices = data.advantages.flatMap((a): Declaration[] => {
    const due = declarationDue({ year: data.year, primary: smallScale(data.facts), amount: a.amount })
    return due ? [{ key: `${a.id}-${data.year}`, kind: 'notice', law: a.law, year: data.year, rows: a.rows, amount: a.amount, due }] : []
  })
  return [...refunds, ...notices]
}
export const sheetsOf = (db: Db, owner: Client, data: EnergyData) => energySheets(db, owner, data, declarationsOf(db, owner, data))
const declarationRef = (clientId: number, year: number, id: string) => `relief:transparency:${clientId}:${year}:${id}`
const settleRefunds = (db: Db, owner: Client, relief: ReliefId, year: number, primary: boolean): void => {
  const due = declareBy(paidByYear(db, owner.id), relief, year, primary)
  const base = declarationRef(owner.id, year, relief)
  keepDeadline(db, due ? { clientId: owner.id, kind: 'other', title: `EnSTransV-Erklärung ${energyLaw.reliefs[relief].law}, Auszahlung ${year}`, due, ref: base } : null, base)
}

const settle = (db: Db, owner: Client, year: number, again = false): void => {
  const data = loadEnergy(db, owner, year)
  for (const id of reliefIds) {
    const parts = data.reliefs.filter((r) => r.id === id)
    const relief = parts.find((r) => !r.claim && r.amount > 0)
    const filed = parts.some((r) => r.claim)
    if (!relief && filed) continue
    const base = refOf(owner.id, year, id)
    keepDeadline(db, relief ? { clientId: owner.id, kind: 'other', title: `${relief.title} ${year} beantragen`, due: data.due, ref: base, strict: true } : null, base, { again: again || filed })
  }
  for (const a of energyLaw.advantages) {
    const worth = data.advantages.find((x) => x.id === a.use)
    const due = worth ? declarationDue({ year, primary: smallScale(data.facts), amount: worth.amount }) : null
    const base = declarationRef(owner.id, year, a.use)
    keepDeadline(db, due ? { clientId: owner.id, kind: 'other', title: `EnSTransV-Anzeige ${a.law} ${year}`, due, ref: base } : null, base)
  }
}
const periodOf = (db: Db, clientId: number, year: number, relief: ReliefId) => db.value<Period>('SELECT period FROM energyPeriods WHERE clientId = ? AND year = ? AND relief = ?', [clientId, year, relief]) ?? 'year'
/** An application covers its period and rests on all earlier ones, because the share of the firm comes off first. */
const claimed = (db: Db, clientId: number, x: { year: number; month: number | null; use: string }) => {
  const relief = reliefOf(x.use)
  if (!relief) return
  const part = x.month === null ? 0 : partOf(periodOf(db, clientId, x.year, relief), x.month)
  if (db.value('SELECT 1 FROM energyClaims WHERE clientId = ? AND year = ? AND relief = ? AND (part = 0 OR part >= ?)', [clientId, x.year, relief, part])) throw new AppError(`Der Antrag nach ${energyLaw.reliefs[relief].law} für ${x.year} ist schon gestellt.`)
}

export interface UseInput {
  year: number
  month: number | null
  energy: Energy
  use: string
  quantity: number
  note: string | null
  trip?: BusTrip | null
}
export function saveUse(db: Db, owner: Client, i: UseInput, id?: number): number {
  if (!usesOf(i.year).find((u) => u.id === i.use)?.energies.includes(i.energy)) throw new AppError('Diese Verwendung passt nicht zu der Energie.', 'use')
  if (i.month === null && needsMonth(i.year, i)) throw new AppError(`${i.year} hat sich der Satz im Laufe des Jahres geändert. Bitte den Monat angeben.`, 'month')
  const relief = reliefOf(i.use)
  if (i.month === null && relief && periodOf(db, owner.id, i.year, relief) !== 'year') throw new AppError(`Der Antrag nach ${energyLaw.reliefs[relief].law} läuft nicht nach dem Kalenderjahr. Bitte den Monat angeben.`, 'month')
  if (i.trip && !isTransit(i.use)) throw new AppError('Kilometer gibt es nur für den Nahverkehr.', 'use')
  if (i.trip && i.trip.lineKm > i.trip.km) throw new AppError('Die begünstigten Kilometer können nicht mehr sein als alle Kilometer.', 'lineKm')
  if (id) claimed(db, owner.id, useOf(db, owner.id, id))
  claimed(db, owner.id, i)
  const quantity = i.trip ? busUse(i.trip).quantity : i.quantity
  if (quantity <= 0) throw new AppError('Menge fehlt', 'quantity')
  const row = { ...i, quantity, trip: i.trip ? JSON.stringify(i.trip) : null, clientId: owner.id }
  if (id) db.update('energyUse', id, row)
  const saved = id ?? db.insert('energyUse', row)
  settle(db, owner, i.year)
  return saved
}
const useOf = (db: Db, clientId: number, id: number): UseRow => {
  const row = db.one<UseRow>('SELECT * FROM energyUse WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Menge gibt es nicht.', undefined, 404)
  return row
}
export function saveFirm(db: Db, owner: Client, year: number, firm: Firm): void {
  db.run('INSERT INTO energyYears (clientId, year, firm) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET firm = excluded.firm', [owner.id, year, firm])
  settle(db, owner, year)
}
export function saveFacts(db: Db, owner: Client, year: number, firm: Firm, facts: Facts): void {
  db.run('INSERT INTO energyYears (clientId, year, firm, facts) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET facts = excluded.facts', [owner.id, year, firm, JSON.stringify(facts)])
  settle(db, owner, year)
}
export function savePeriod(db: Db, owner: Client, i: { year: number; relief: ReliefId; period: Period }): void {
  const rule = periodRule(i.relief)
  const { law } = energyLaw.reliefs[i.relief]
  if (i.period !== 'year' && !rule.options.includes(i.period)) throw new AppError(`Für ${law} gibt es diesen Zeitraum nicht.`, 'period')
  if (db.value('SELECT 1 FROM energyClaims WHERE clientId = ? AND year = ? AND relief = ?', [owner.id, i.year, i.relief])) throw new AppError(`Der Zeitraum gilt für das ganze Jahr, und für ${i.year} ist schon ein Antrag gestellt.`, 'period')
  if (i.period !== 'year' && db.all<UseRow>('SELECT use FROM energyUse WHERE clientId = ? AND year = ? AND month IS NULL', [owner.id, i.year]).some((u) => reliefOf(u.use) === i.relief)) throw new AppError('Mindestens eine Menge gilt für das ganze Jahr. Bitte tragen Sie die Mengen zuerst nach Monaten ein.', 'period')
  if (i.period === 'year') db.run('DELETE FROM energyPeriods WHERE clientId = ? AND year = ? AND relief = ?', [owner.id, i.year, i.relief])
  else db.run('INSERT INTO energyPeriods (clientId, year, relief, period) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET period = excluded.period', [owner.id, i.year, i.relief, i.period])
  settle(db, owner, i.year)
}

interface ClaimKey {
  year: number
  relief: ReliefId
  part: number
}
export function fileClaim(db: Db, owner: Client, i: ClaimKey & { date: string }, userId: number | null): void {
  const parts = loadEnergy(db, owner, i.year).reliefs.filter((r) => r.id === i.relief)
  const relief = parts.find((r) => r.part === i.part)
  if (!relief || relief.amount === 0) throw new AppError('Hier gibt es nichts zu beantragen.')
  if (relief.claim) throw new AppError('Der Antrag ist schon eingetragen.')
  if (i.date > today()) throw new AppError('Bitte den Tag des Antrags prüfen.', 'date')
  if (i.date <= relief.end) throw new AppError(`Der Antrag geht erst nach dem ${formatDate(relief.end)}, wenn der Zeitraum vorbei ist.`, 'date')
  if (parts.some((r) => r.part < i.part && r.amount > 0 && !r.claim)) throw new AppError('Bitte beantragen Sie die Zeiträume der Reihe nach.')
  db.insert('energyClaims', { clientId: owner.id, year: i.year, relief: i.relief, part: i.part, filedOn: i.date, amount: relief.amount })
  if (!parts.some((r) => r !== relief && r.amount > 0 && !r.claim)) keepDeadline(db, null, refOf(owner.id, i.year, i.relief), { userId })
}
const claimOf = (db: Db, clientId: number, i: ClaimKey): ClaimRow => {
  const claim = db.one<ClaimRow>('SELECT * FROM energyClaims WHERE clientId = ? AND year = ? AND relief = ? AND part = ?', [clientId, i.year, i.relief, i.part])
  if (!claim) throw new AppError('Zu dieser Entlastung ist kein Antrag eingetragen.', undefined, 404)
  return claim
}
export function payClaim(db: Db, owner: Client, i: ClaimKey & { date: string; amount: number }): void {
  const claim = claimOf(db, owner.id, i)
  if (i.date < claim.filedOn) throw new AppError('Gezahlt wird erst nach dem Antrag.', 'date')
  db.run('UPDATE energyClaims SET paidOn = ?, paid = ? WHERE clientId = ? AND year = ? AND relief = ? AND part = ?', [i.date, i.amount, owner.id, i.year, i.relief, i.part])
  const primary = smallScale(loadEnergy(db, owner, i.year).facts)
  for (const year of new Set([yearOf(i.date), ...(claim.paidOn ? [yearOf(claim.paidOn)] : [])])) settleRefunds(db, owner, i.relief, year, primary)
}
export function withdrawClaim(db: Db, owner: Client, i: ClaimKey): void {
  const claim = claimOf(db, owner.id, i)
  db.run('DELETE FROM energyClaims WHERE clientId = ? AND year = ? AND relief = ? AND part = ?', [owner.id, i.year, i.relief, i.part])
  settle(db, owner, i.year, true)
  if (claim.paidOn) settleRefunds(db, owner, i.relief, yearOf(claim.paidOn), smallScale(loadEnergy(db, owner, i.year).facts))
}

/** Berechnungsbogen C, one vehicle at a time. */
const busSection = (name: string | null, trip: BusTrip, energy: Energy) => {
  const bus = busUse(trip)
  const km = (n: number) => `${n.toLocaleString('de-DE')} km`
  return section(`Fahrzeug ${name ?? ''}`.trim(), ['Gefahren insgesamt', km(trip.km)], ['Davon begünstigte Fahrten', km(trip.lineKm)], [energy === 'strom' ? 'Strom insgesamt' : 'Getankt insgesamt', quantity(bus.total, energy)], ['Durchschnitt je 100 km', `${bus.average.toLocaleString('de-DE', { minimumFractionDigits: 3 })} ${energyLaw.energies[energy].unit}`], ['Für begünstigte Fahrten', quantity(bus.quantity, energy)])
}
export function energyForm(owner: Client, d: EnergyData, r: EnergyRelief): FormSection[] {
  const useName = (id: string) => energyLaw.uses.find((u) => u.id === id)!.label
  return [
    section('Antragsteller', ['Name', owner.name], ['Anschrift', addressOf(owner)], ['Telefon', owner.phone], ['Bankverbindung', owner.iban], ['Unternehmen', energyLaw.firms[d.firm]], ['Entlastungsabschnitt', r.period === 'year' ? `Kalenderjahr ${d.year}` : `${r.span} ${d.year}`]),
    ...r.rows.map((x) => section(`${energyLaw.energies[x.energy].label}: ${useName(x.use)}`, ['Menge', quantity(x.quantity, x.energy)], [`Entlastungssatz je ${energyLaw.energies[x.energy].rateUnit}`, x.rate], ['Betrag', x.amount])),
    ...d.rows.filter((x) => x.trip && reliefOf(x.use) === r.id && (r.part === 0 || partOf(r.period, x.month!) === r.part)).map((x) => busSection(x.note, x.trip!, x.energy)),
    section('Entlastung', ['Summe', r.gross], ['Selbstbehalt', r.deducted || null], ['Entlastungsbetrag', r.amount]),
    section('Dazu gehört', ['Antrag', r.form ? `Vordruck ${r.form}` : r.portal], [energyLaw.selfDeclaration.title, r.selfDeclaration && `Vordruck ${energyLaw.selfDeclaration.form}`], ['Muss bei der Zolldirektion sein bis', formatDate(d.due)]),
  ]
}
export const energyNote = `Reihenfolge wie im amtlichen Antrag, zum Übertragen in den Antrag beim Zoll. Direkt senden geht nicht: Das Zoll-Portal verlangt das ELSTER-Organisationszertifikat des Unternehmens. Stand der Sätze ${formatDate(energyLaw.checked)}.`

const zClaim = { year: zYear, relief: zRelief, part: z.number().int().min(0).max(12).default(0) }
const zMonth = z.number().int().min(1).max(12).nullable()
export const energyApi = {
  energy: client('steuern:read', { year: zYear }, (c, i) => {
    const data = loadEnergy(c.db, c.client, i.year)
    const legal = legalGroup(c.client)
    return { ...data, sheets: sheetsOf(c.db, c.client, data), sizes: firmSizes as Record<FirmSize, string>, legal, capital: lastCapital(c.db, c.client), choices: Object.fromEntries(reliefIds.map((id) => [id, periodRule(id)])) as Record<ReliefId, ReturnType<typeof periodRule>>, periodNames, years: Array.from({ length: lastYear - firstYear + 1 }, (_, n) => lastYear - n), firms: energyLaw.firms as Record<Firm, string>, energies: energyLaw.energies as Record<Energy, { label: string; unit: string; rateUnit: string; hint?: string }>, ended: energyLaw.ended, reliefs: data.reliefs.map((r) => ({ ...r, sections: energyForm(c.client, data, r) })) }
  }),
  saveEnergyFirm: client('steuern:write', { year: zYear, firm: z.enum(['production', 'farm', 'other']) }, (c, i) => {
    saveFirm(c.db, c.client, i.year, i.firm)
    c.audit('update', 'energyYear', i.year, { firm: i.firm })
  }),
  saveEnergyUse: client('steuern:write', { id: zId.optional(), year: zYear, month: zMonth, energy: z.enum(Object.keys(energyLaw.energies) as [Energy]), use: z.string().max(20), quantity: z.number().min(0).max(1e12), note: z.string().trim().max(200).nullable(), trip: z.object({ km: z.number().positive('Kilometer fehlen').max(1e8), lineKm: z.number().min(0).max(1e8), total: z.number().positive('Strommenge fehlt').max(1e12) }).nullish() }, (c, i) => {
    const id = saveUse(c.db, c.client, { year: i.year, month: i.month, energy: i.energy, use: i.use, quantity: Math.round(i.quantity * 1000) / 1000, note: i.note, trip: i.trip }, i.id)
    c.audit(i.id ? 'update' : 'create', 'energyUse', id)
    return { id }
  }),
  removeEnergyUse: client('steuern:write', { id: zId }, (c, i) => {
    const row = useOf(c.db, c.clientId, i.id)
    claimed(c.db, c.clientId, row)
    c.db.remove('energyUse', row.id)
    settle(c.db, c.client, row.year)
    c.audit('delete', 'energyUse', row.id)
  }),
  saveEnergyFacts: client('steuern:write', { year: zYear, facts: zFacts }, (c, i) => {
    saveFacts(c.db, c.client, i.year, loadEnergy(c.db, c.client, i.year).firm, i.facts)
    c.audit('update', 'energyFacts', i.year)
  }),
  saveEnergyPeriod: client('steuern:write', { year: zYear, relief: zRelief, period: z.enum(['year', 'half', 'quarter', 'month']) }, (c, i) => {
    savePeriod(c.db, c.client, i)
    c.audit('update', 'energyPeriod', i.year, { relief: i.relief, period: i.period })
  }),
  fileEnergy: client('steuern:commit', { ...zClaim, date: zDate }, (c, i) => {
    requireStaff(c.user)
    fileClaim(c.db, c.client, i, c.user.id)
    c.audit('file', 'energyClaim', i.year, { relief: i.relief })
  }),
  payEnergy: client('steuern:write', { ...zClaim, date: zDate, amount: zCents.min(0) }, (c, i) => {
    payClaim(c.db, c.client, i)
    c.audit('paid', 'energyClaim', i.year, { relief: i.relief, amount: i.amount })
  }),
  withdrawEnergy: client('steuern:commit', zClaim, (c, i) => {
    requireStaff(c.user)
    withdrawClaim(c.db, c.client, i)
    c.audit('delete', 'energyClaim', i.year, { relief: i.relief })
  }),
}
