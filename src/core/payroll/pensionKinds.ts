import type { z } from 'zod'
import type { zPension } from './record.ts'

export type Pension = z.output<typeof zPension>
export type PensionPart = Pension['list'][number]
export type PensionAnswer = NonNullable<PensionPart['answer']>

/** What the pension is paid for: only the one for age waits for the 63rd birthday (§ 19 Abs. 2 Satz 2 Nr. 2 EStG). */
export const pensionKinds = { old: 'Altersrente', disability: 'Rente wegen Erwerbsminderung', survivor: 'Witwen- oder Witwerrente', orphan: 'Waisenrente' } as const
/** Who pays by which law (§ 229 Abs. 1 Satz 1 Nr. 5, 1, 3 and 4 SGB V): only pensions from the firm have the allowance. */
export const pensionOrigins = { company: 'Betriebliche Altersversorgung', official: 'Versorgung nach Beamtenrecht', profession: 'Versorgungswerk eines Berufs', farmer: 'Alterssicherung der Landwirte' } as const
/** The recipient declares them himself (§ 22 Nr. 1 EStG); there is no wage tax. */
export const taxedLater = (p: PensionPart): boolean => p.origin === 'profession' || p.origin === 'farmer'
export const pensionCovers = { compulsory: 'Gesetzlich, pflichtversichert', voluntary: 'Gesetzlich, freiwillig oder familienversichert', private: 'Privat' } as const
/** Answer of the health insurer: Kennzeichen zur Beitragsabführungspflicht 1 to 4. */
export const pensionDuties = { none: 'Nein', both: 'Ja, Kranken- und Pflegeversicherung', health: 'Ja, nur Krankenversicherung', aid: 'Ja, mit Anspruch auf Beihilfe' } as const
/** Kennzeichen Mehrfachbezug 1 to 3. */
export const pensionOthers = { no: 'Nein', above: 'Ja, zusammen über der Freigrenze', below: 'Ja, zusammen nicht über der Freigrenze' } as const
/** Kennzeichen Freibetrag 1 to 3. */
export const pensionAllowances = { yes: 'Ja', no: 'Nein', part: 'Anteilig' } as const
/** The insurer only speaks about the allowance when there are several pensions; a single one always has it (§ 226 Abs. 2 Satz 2 SGB V). */
export const allowanceOf = (a: PensionAnswer): PensionAnswer['allowance'] => (a.multiple === 'no' ? 'yes' : a.allowance)
/** How often a pension is paid. */
export const pensionRhythms = { '1': 'Monatlich', '3': 'Vierteljährlich', '6': 'Halbjährlich', '12': 'Jährlich' } as const

export const newPensionPart = (start: string, ref: string): PensionPart => ({ ref, kind: 'old', origin: 'company', start, end: null, amount: 0, rhythm: null, taxYear: null, firstMonth: 0, extras: 0, ownPart: false, freePart: 0, aid: 'no', answer: null })
export const newPension = (start: string): Pension => ({ cover: 'compulsory', list: [newPensionPart(start, '1')] })
export const newPensionAnswer = (): PensionAnswer => ({ duty: 'both', max: null, multiple: 'no', allowance: 'yes', allowanceAmount: 0, changes: true, ref: null })
