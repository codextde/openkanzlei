import data from '../../data/lohn/besoldung.json' with { type: 'json' }
import { lawTariff, type OfficialLaw } from './official.ts'
import type { Tariff } from './tariff.ts'

/** Laws on the pay of civil servants with their tables; sources stand in the data file. */
export const officialLaws = data.laws as unknown as OfficialLaw[]
export const officialsRead = data.read
export const officialTariffs: Tariff[] = officialLaws.map(lawTariff)
export const officialLaw = (id: string | undefined): OfficialLaw | undefined => officialLaws.find((l) => l.id === id)
