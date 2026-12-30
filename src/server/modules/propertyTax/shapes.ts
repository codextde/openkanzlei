import { z } from 'zod'
import { type Facts, isHousing, modelOf } from '../../../core/tax/property/types.ts'
import type { State } from '../../../core/tax/est.ts'
import { FIRST_YEAR } from '../../../core/tax/property/tables.ts'
import { AppError, zCents, zDate } from '../../module.ts'

const kinds = ['vacant', 'single', 'double', 'rental', 'flat', 'unit', 'business', 'mixed', 'other', 'farm'] as const
export const states = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const
const zArea = z.number().int('Bitte volle Quadratmeter angeben').min(0).max(1e9)
const zYear = z.number().int().min(1000, 'Bitte vier Ziffern angeben').max(2100).nullable()
const zPercent = z.number().min(0).max(100, 'Höchstens 100 %')
const zShare = z.number().positive().max(1e8)
const text = (max: number) => z.string().trim().max(max)

export const zTaxYear = z.number().int().min(FIRST_YEAR, `Die neue Grundsteuer gilt ab ${FIRST_YEAR}.`).max(2100)

export const zFacts = z.object({
  kind: z.enum(kinds),
  zones: z.array(z.object({ area: zArea, price: zCents.min(0).max(10_000_000), stage: z.enum(['ready', 'raw', 'planned']), separate: z.boolean() })).max(20),
  numerator: zShare, denominator: zShare,
  buildings: z.array(z.object({
    name: text(80).min(1, 'Name des Gebäudes fehlt'), year: zYear, renewed: zYear, demolition: zYear, homes: z.array(z.object({ count: z.number().int().min(0).max(5000), area: zArea })).length(3),
    living: zArea, useful: zArea, garages: z.number().int().min(0).max(5000), type: z.string().max(5).nullable(), gross: zArea, monument: z.boolean(), subsidised: z.boolean(), farmer: z.boolean(),
  })).max(50),
  level: z.number().int().min(1).max(7), average: zCents.positive().max(10_000_000).nullable(), rural: z.boolean(), living: z.boolean(), normal: z.boolean(), open: z.boolean(),
  garageArea: zArea, shedArea: zArea, social: zPercent, company: zPercent, monument: zPercent, proven: zCents.min(0).max(1e13).nullable(), split: z.number().min(0.01).max(100), shares: z.array(z.object({ place: z.string().trim().max(120), size: z.number().min(0).max(1e10) })).max(50).optional(),
  farm: z.object({
    rows: z.array(z.object({ use: z.string().max(30), area: zArea, yield: z.number().int().min(0).max(1e9), forest: z.number().int().min(0).max(81).nullable() })).max(300),
    animals: z.array(z.object({ index: z.number().int().min(0).max(60), count: z.number().min(0).max(1e7) })).max(60),
    leasedOut: zArea, leasedIn: zArea, buildings: zArea, wind: zArea, flow: zArea.optional(),
  }).nullable(),
})
export const zPlace = {
  name: text(120).min(2, 'Bezeichnung fehlt'), state: z.enum(states), street: text(120), zip: text(10), place: text(120).min(1, 'Ort fehlt'), taxOffice: text(120), fileNumber: text(60), usage: text(200),
  ownership: z.number().int().min(0).max(9),
  parcels: z.array(z.object({ district: text(120), sheet: text(40), field: text(20), parcel: text(40), area: zArea, numerator: zShare, denominator: zShare })).max(200),
  owners: z.array(z.object({ name: text(160).min(2, 'Name fehlt'), street: text(120), city: text(120), taxNumber: text(40), taxId: text(20), numerator: zShare, denominator: zShare })).max(100),
  soldOn: zDate.nullable(), note: text(2000).nullable(),
}

/** Refuses figures that no property can have. */
export function checkFacts(state: State, f: Facts): void {
  const no = (message: string, field: string): never => { throw new AppError(message, field) }
  if (f.kind === 'farm') return void (f.farm ?? no('Angaben zum Betrieb fehlen.', 'farm'))
  if (!f.zones.length) no('Bitte mindestens eine Fläche angeben.', 'zones')
  if (f.numerator > f.denominator) no('Der Anteil ist größer als das Ganze.', 'numerator')
  if (f.kind === 'vacant' && f.buildings.length) no('Ein unbebautes Grundstück hat keine Gebäude.', 'buildings')
  if (f.kind !== 'vacant' && !f.buildings.length && modelOf(state) !== 'bw') no('Bitte mindestens ein Gebäude angeben.', 'buildings')
  if (modelOf(state) !== 'bund') return
  for (const b of f.buildings) {
    if (b.renewed && b.year && b.renewed < b.year) no(`${b.name}: Die Kernsanierung liegt vor dem Baujahr.`, 'renewed')
    if (b.demolition && b.year && b.demolition <= b.year) no(`${b.name}: Der Abbruch liegt vor dem Baujahr.`, 'demolition')
    if (!isHousing(f.kind)) continue
    const count = b.homes.reduce((n, h) => n + h.count, 0)
    b.homes.forEach((h) => { if (h.area > 0 !== h.count > 0) no(`${b.name}: Bitte Anzahl und Wohnfläche der Wohnungen zusammen angeben.`, 'homes') })
    if (f.kind === 'double' && f.buildings.length === 1 && count > 2) no('Ein Zweifamilienhaus hat zwei Wohnungen (§ 249 Abs. 3 BewG).', 'homes')
  }
}
