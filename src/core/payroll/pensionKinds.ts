import type { z } from 'zod'
import type { zPension } from './record.ts'

export type Pension = z.output<typeof zPension>
export type PensionPart = Pension['list'][number]
export type PensionAnswer = NonNullable<PensionPart['answer']>

/** What the pension is paid for: only the one for age waits for the 63rd birthday (§ 19 Abs. 2 Satz 2 Nr. 2 EStG). */
export const pensionKinds = { old: 'Altersrente', disability: 'Rente wegen Erwerbsminderung', survivor: 'Witwen- oder Witwerrente', orphan: 'Waisenrente' } as const
export const pensionCovers = { compulsory: 'Gesetzlich, pflichtversichert', voluntary: 'Gesetzlich, freiwillig oder familienversichert', private: 'Privat' } as const
/** Answer of the health insurer: Kennzeichen zur Beitragsabführungspflicht 1 to 4. */
export const pensionDuties = { none: 'Nein', both: 'Ja, Kranken- und Pflegeversicherung', health: 'Ja, nur Krankenversicherung', aid: 'Ja, mit Anspruch auf Beihilfe' } as const
/** Kennzeichen Mehrfachbezug 1 to 3. */
export const pensionOthers = { no: 'Nein', above: 'Ja, zusammen über der Freigrenze', below: 'Ja, zusammen nicht über der Freigrenze' } as const
/** Kennzeichen Freibetrag 1 to 3. */
export const pensionAllowances = { yes: 'Ja', no: 'Nein', part: 'Anteilig' } as const

export const newPensionPart = (start: string, ref: string): PensionPart => ({ ref, kind: 'old', start, end: null, amount: 0, taxYear: null, firstMonth: 0, extras: 0, ownPart: false, aid: 'no', answer: null })
export const newPension = (start: string): Pension => ({ cover: 'compulsory', list: [newPensionPart(start, '1')] })
export const newPensionAnswer = (): PensionAnswer => ({ duty: 'both', max: null, multiple: 'no', allowance: 'yes', allowanceAmount: 0, changes: true, ref: null })
