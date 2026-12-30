import { z } from 'zod'
import { isDate } from '../../../core/dates.ts'
import { type LegalForm, legalForms } from '../../module.ts'
import { idKinds, personRoles } from './intakeKinds.ts'

export * from './intakeKinds.ts'

const date = z.string().refine(isDate, 'Datum prüfen')
const text = (max = 120) => z.string().trim().max(max).nullable().default(null)
const cents = z.number().int().min(0).max(100_000_000_00).nullable().default(null)

/** § 11 Abs. 4 GwG: name, place and date of birth, nationality and address of everybody who is identified. */
const zPerson = z.object({
  name: z.string().trim().min(3, 'Vor- und Nachname fehlen').max(120),
  role: z.enum(Object.keys(personRoles) as [keyof typeof personRoles]),
  /** Percent of the capital or the votes. */
  share: z.number().min(0).max(100).nullable().default(null),
  birthDate: date.nullable().default(null), birthPlace: text(80), nationality: z.string().regex(/^[A-Z]{2}$/).default('DE'),
  street: text(), zip: text(12), city: text(80), email: text(), phone: text(40), taxId: text(20),
  /** Politically exposed, § 1 Abs. 12 GwG. */
  pep: z.boolean().default(false),
  idKind: z.enum(Object.keys(idKinds) as [keyof typeof idKinds]).nullable().default(null), idNumber: text(40), idAuthority: text(), idExpires: date.nullable().default(null),
})
export type IntakePerson = z.output<typeof zPerson>

export const zIntake = z.object({
  name: z.string().trim().min(2, 'Bitte den Namen eintragen').max(200),
  legalForm: z.enum(Object.keys(legalForms) as [LegalForm]),
  street: z.string().trim().min(3, 'Straße fehlt').max(120), zip: z.string().trim().min(4, 'PLZ fehlt').max(12), city: z.string().trim().min(2, 'Ort fehlt').max(80),
  email: z.email('Diese Adresse stimmt nicht').nullable().default(null), phone: text(40), contact: text(),
  industry: text(200), registerCourt: text(80), registerNumber: text(40),
  taxNumber: text(20), taxId: text(20), vatId: text(20),
  bankName: text(80), iban: text(42), bic: text(14),
  /** What the tax office asks about a new business (§ 138 Abs. 1b AO). */
  start: date.nullable().default(null), founding: z.enum(['new', 'takeover', 'running']).default('running'), activity: text(1000),
  revenueFirst: cents, revenueNext: cents, profitFirst: cents, profitNext: cents,
  smallBusiness: z.enum(['yes', 'no', 'unsure']).default('unsure'), employees: z.number().int().min(0).max(100_000).nullable().default(null), wagesFrom: date.nullable().default(null),
  euTrade: z.boolean().default(false), wantsVatId: z.boolean().default(false), church: text(40), married: z.boolean().default(false),
  previousAdviser: text(200), remarks: text(4000),
  people: z.array(zPerson).max(20).default([]),
  truth: z.literal(true, 'Bitte bestätigen'),
})
export type IntakeForm = z.output<typeof zIntake>
export type IntakeInput = z.input<typeof zIntake>

/** What the firm can take over into the master data, one by one. */
export const intakeFields = {
  name: 'Name', legalForm: 'Rechtsform', street: 'Straße', zip: 'PLZ', city: 'Ort', email: 'E-Mail', phone: 'Telefon', contact: 'Ansprechperson', industry: 'Branche',
  registerCourt: 'Registergericht', registerNumber: 'Registernummer', taxNumber: 'Steuernummer', taxId: 'Steuer-ID', vatId: 'USt-IdNr.', bankName: 'Bank', iban: 'IBAN', bic: 'BIC',
} as const
export type IntakeField = keyof typeof intakeFields
