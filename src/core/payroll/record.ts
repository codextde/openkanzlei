import { z } from 'zod'
import { isDate } from '../dates.ts'
import { type Church, churches, type EmploymentKind, employmentKinds, endReasons, type NetPay, netPays, type OldAgeKind, oldAgeKinds, sexes, taxModes } from './kinds.ts'

export * from './kinds.ts'

/** The master data of an employee. Every field has a history: a change is stored with the day it applies from. */

const text = (max = 120) => z.string().trim().max(max).nullable()
const date = z.string().refine(isDate, 'Datum prüfen')
const cents = z.number().int().nonnegative()
const percent = z.number().min(0).max(100)

export const zCar = z.object({
  plate: text(20).default(null),
  /** Domestic list price when first registered, with VAT and extras. */
  listPrice: cents,
  /** Share of the list price that counts: electric cars a quarter or half (§ 6 Abs. 1 Nr. 4 EStG). */
  share: z.union([z.literal(1), z.literal(0.5), z.literal(0.25)]).default(1),
  method: z.enum(['percent', 'logbook']).default('percent'),
  /** Private use after the logbook, per month: the value for wage tax. */
  logbook: cents.default(0),
  /** Net costs of that private use for the VAT, with and without input VAT. */
  privateNet: cents.default(0),
  privateNoVat: cents.default(0),
  /** One way between home and work, full kilometres. */
  km: z.number().int().min(0).max(500).default(0),
  /** month: 0.03 % for each km. trips: 0.002 % for each trip, days come with the movements. */
  commute: z.enum(['month', 'trips']).default('month'),
  /** The employer taxes the commute at 15 % as far as the Entfernungspauschale goes. */
  flat15: z.boolean().default(false),
  /** One way to the family home when there is a second household, full kilometres. */
  homeKm: z.number().int().min(0).max(5000).default(0),
  /** Monthly co-payment of the employee: kept back from the pay, or paid by the employee. */
  copay: cents.default(0),
  copayWithheld: z.boolean().default(true),
})
export type Car = z.output<typeof zCar>

/** A bike or pedelec without number plate. */
export const zBike = z.object({
  /** Recommended price of the manufacturer with VAT. */
  listPrice: cents,
  /** On top of the pay (§ 3 Nr. 37 EStG) instead of a part of it. */
  extra: z.boolean().default(false),
})
export type Bike = z.output<typeof zBike>

/** Partial retirement (Altersteilzeit). The pay in the record stays the one for the hours before; half of it is paid. */
/** Work on a seagoing ship: keys of the DEÜV (Anlage 7) and the place in the table of the BG Verkehr. */
export const zSea = z.object({
  job: z.string().regex(/^\d\d$/).default('12'),
  insurance: z.string().regex(/^\d\d$/).default('10'),
  ship: z.string().regex(/^\d\d$/).default('40'),
  licence: z.string().regex(/^\d\d$/).default('00'),
  key: z.string().regex(/^(\d{4})?$/).default(''),
  /** Average pay typed in, for a year the program has no table for. */
  average: cents.nullable().default(null),
  board: z.enum(['full', 'breakfast', 'lunch', 'dinner', 'none']).default('full'),
  /** Who pays the Seemannskasse. */
  fund: z.enum(['both', 'employer', 'none']).default('both'),
  /** The company keeps the wage tax (§ 41a Abs. 4 EStG): merchant ship in the register and under the flag of the EU or EEA, in traffic with foreign ports. */
  taxKept: z.boolean().default(false),
})
/** Wertguthaben for a paid leave (§ 7b SGB IV). */
export const zTimeCredit = z.object({
  start: date,
  /** Saved each month from the basic pay. */
  saving: cents.default(0),
  /** First and last day of the agreed leave, in whole months, and its monthly pay. */
  leave: date.nullable().default(null),
  end: date.nullable().default(null),
  pay: cents.default(0),
  /** From another program, with the room up to the ceilings (SV-Luft). */
  carried: z.object({ credit: cents, health: cents, unemployment: cents, pension: cents }).nullable().default(null),
  /** Protection against insolvency (§ 7e SGB IV) and the day of the last yearly statement (§ 7d Abs. 2 SGB IV). */
  security: text(200).default(null),
  shown: date.nullable().default(null),
})
export type TimeCredit = z.output<typeof zTimeCredit>
export const zPartialRetirement = z.object({
  model: z.enum(['block', 'continuous']).default('block'),
  start: date,
  /** First day of the leave phase of the block model. */
  leave: date.nullable().default(null),
  end: date,
  /** Weekly hours before (§ 6 Abs. 2 AltTZG). */
  hours: z.number().min(0).max(60),
  /** Top-up in percent of the Regelarbeitsentgelt, at least 20. */
  topUp: percent.default(20),
  /** Net pay with the top-up reaches this share of the net pay without partial retirement. */
  net: percent.nullable().default(null),
  /** Extra pension contributions from this share of the Regelarbeitsentgelt, at least 80. */
  pension: percent.default(80),
  /** The extra contributions go on while Krankengeld is paid (§ 163 Abs. 5 Satz 2 SGB VI). */
  sickPension: z.boolean().optional(),
  /** Parts of the pay that are not halved, like a car, count for the top-up as well (§ 3 Abs. 1a AltTZG). */
  all: z.boolean().default(false),
  /** Halves of other regular pay that go into the credit each month beside half of the basic pay. */
  moreCredit: cents.default(0),
  /** Another job is planned afterwards: the general rate of the health insurance also applies in the leave phase. */
  further: z.boolean().default(false),
  /** Credit from another program, and the room up to the ceilings that goes with it (SV-Luft). */
  carried: z.object({ credit: cents, health: cents, unemployment: cents, pension: cents }).nullable().default(null),
  /** How the credit is protected against insolvency, and when the employee last got the proof (§ 8a AltTZG). */
  security: text(160).default(null),
  shown: date.nullable().default(null),
})

/** Company pensions of a former employee or the survivors. A raise is a new version from its day on. */
export const zPension = z.object({
  /** Health insurance of the recipient; it decides who pays the contributions. */
  cover: z.enum(['compulsory', 'voluntary', 'private']).default('compulsory'),
  list: z.array(z.object({
    /** File number: tells several pensions of a person apart in the reports to the insurer. */
    ref: z.string().trim().regex(/^[A-Za-z0-9 .\/-]{1,20}$/, 'Höchstens 20 Buchstaben ohne Umlaute, Ziffern, Punkte, Striche'),
    kind: z.enum(['old', 'disability', 'survivor', 'orphan']).default('old'),
    /** From the firm (§ 229 Abs. 1 Satz 1 Nr. 5 SGB V) or by law (Nr. 1, 3 and 4). */
    origin: z.enum(['company', 'official', 'profession', 'farmer']).default('company'),
    start: date,
    end: date.nullable().default(null),
    /** Full monthly amount, also when it is paid for several months at once. */
    amount: cents,
    /** Paid every 3, 6 or 12 months, in the month `pays` and then each time after that; before or after the months it is for. Missing: every month. */
    rhythm: z.object({ months: z.union([z.literal(3), z.literal(6), z.literal(12)]), pays: z.number().int().min(1).max(12), advance: z.boolean() }).nullable().default(null),
    /** Year the allowance follows; for survivors that of the deceased. Missing: worked out from the start and the age. */
    taxYear: z.number().int().min(1950).max(2100).nullable().default(null),
    /** Base of the Versorgungsfreibetrag: pay of the first full month and the extra pay expected for that year. */
    firstMonth: cents.default(0),
    extras: cents.default(0),
    /** Part from own contributions after leaving or from Riester savings: not in the amount, reported as a mark, and paid free of contributions when it is paid here. */
    ownPart: z.boolean().default(false),
    freePart: cents.default(0),
    aid: z.enum(['no', 'yes', 'unknown']).default('no'),
    /** What the health insurer answered; without it the allowance is given provisionally. */
    answer: z.object({
      duty: z.enum(['none', 'both', 'health', 'aid']),
      /** Highest amount that counts beside other income, before the allowance. */
      max: cents.nullable().default(null),
      multiple: z.enum(['no', 'above', 'below']).default('no'),
      /** Only counts beside other pensions: a single one always has the allowance (allowanceOf). */
      allowance: z.enum(['yes', 'no', 'part']).default('yes'),
      allowanceAmount: cents.default(0),
      /** Later changes of the amount have to be reported. */
      changes: z.boolean().default(true),
      /** As the insurer writes it, with leading blanks. */
      ref: z.string().max(20).nullable().default(null),
      /** Taken over from the insurer's file; otherwise typed in. */
      fromFile: z.boolean().optional(),
    }).nullable().default(null),
  })).min(1).max(6),
  /** The insurer reported the death itself: it gets no notice about it. */
  deathReported: z.boolean().optional(),
  /** The month a pension ends in is paid in full, as usual after a death. */
  fullEnd: z.boolean().optional(),
})

/** Part in a fund of the building trades. */
export const zConstruction = z.object({
  staff: z.enum(['worker', 'clerk', 'none']).default('worker'),
  foreman: z.boolean().optional(),
  wageGroup: text(20).default(null),
  number: text(20).default(null),
  /** Trainees: first day of the training, when it is not that of the job. */
  trainingFrom: date.nullable().default(null),
  holidayDays: z.union([z.literal(25), z.literal(28), z.literal(30)]).nullable().default(null),
})

/** Place in a collective pay table: the pay follows from it (tariff.ts). */
export const zTariff = z.object({
  table: z.string().min(1).max(24),
  group: z.string().trim().min(1).max(40),
  step: z.number().int().min(1).max(20),
  /** Day the time in this step began. */
  since: date,
  /** Day of the next step when it is brought forward or put off; stopped: there is none. */
  next: date.nullable().default(null),
  stopped: z.boolean().default(false),
  /** Weekly hours of a full-time job, when not those of the table. */
  hours: z.number().min(1).max(60).nullable().default(null),
  /** Garantiebetrag for a full-time job, until the next step. */
  guarantee: cents.default(0),
  /** Insured with the usual pension fund of the client, with another of its funds (its id), or with none. */
  fund: z.union([z.boolean(), z.string().min(1).max(12)]).default(true),
  /** Additional levy paid already in December 2001 and January 2002 (§ 82 Abs. 2 VBLS). */
  extraLevy: z.boolean().default(false),
})

/** Civil servants: what decides about the pay beside group and step (official.ts). */
export const zOfficial = z.object({
  career: z.enum(['e', 'm', 'g', 'h']).default('m'),
  /** half: the spouse is in the public service as well. */
  partner: z.enum(['none', 'full', 'half']).default('none'),
  /** Children whose supplement is paid here, and older ones that only count for the order. */
  children: z.number().int().min(0).max(15).default(0),
  before: z.number().int().min(0).max(15).default(0),
  /** Mietenstufe or Ortsklasse of the home. */
  region: z.number().int().min(1).max(7).nullable().default(null),
  /** Both parents in the public service work a full job together: no cut for part-time. */
  uncut: z.boolean().default(false),
  structural: z.boolean().default(true),
  post: text(12).default(null),
  /** Limited capacity (§ 27 BeamtStG), with the full years of service. */
  capacity: z.object({ years: z.number().int().min(0).max(60) }).nullable().default(null),
  health: z.enum(['private', 'voluntary']).default('private'),
  /** Flat Beihilfe per month, tax-free. */
  aid: cents.default(0),
  /** Monthly levy to the pension association, when not the percentage of the settings. */
  levy: cents.nullable().default(null),
})

/** Another job at the same time; its pay counts for the ceilings and the Übergangsbereich. */
export const zJob = z.object({
  employer: z.string().trim().min(1, 'Arbeitgeber fehlt').max(80),
  /** Regular pay of a month. */
  pay: cents,
  start: date,
  end: date.nullable().default(null),
  contributionGroup: z.string().regex(/^\d{4}$/).default('1111'),
  /** Net pay of a month, for the subsidy to the maternity benefit (§ 20 Abs. 2 MuSchG). */
  net: cents.nullable().optional(),
})
export type Job = z.output<typeof zJob>

/** Work abroad. The entries carry their own dates and hold for the whole employment. */
export const zAbroad = z.object({
  /** What splits the pay of a month until the year is over: days of the month, or a forecast for the year (BMF 08.10.2024, Rn. 5 and 6). */
  method: z.enum(['month', 'year']).default('month'),
  stays: z.array(z.object({
    country: z.string().length(2),
    start: date,
    end: date,
    tax: z.enum(['home', 'treaty', 'decree']).default('home'),
    /** Freistellungsbescheinigung of the Betriebsstättenfinanzamt; without it the pay is taxed. */
    certificate: z.object({ received: z.boolean(), office: text(80), issued: date.nullable(), from: date.nullable(), until: date.nullable() }),
    /** Who bears the pay, and whether a permanent establishment there does: decides with the 183 days. */
    bears: z.enum(['unknown', 'home', 'host']).default('unknown'),
    establishment: z.enum(['unknown', 'no', 'yes']).default('unknown'),
    /** Weekends are spent outside the country, and other days without any presence there. */
    weekendsHome: z.boolean().default(false),
    away: z.number().int().min(0).max(366).default(0),
    /** Auslandstätigkeitserlass: kind of work, and foreign tax of at least 10 percent. */
    activity: z.enum(['none', 'plant', 'goods', 'resources', 'advice', 'aid']).default('none'),
    foreignTax: z.boolean().default(false),
    sv: z.enum(['german', 'foreign']).default('german'),
    /** The A1 certificate or the one of the agreement is there. */
    proof: z.boolean().default(false),
    /** The employer keeps the tax the person would pay at home and pays the foreign tax. */
    hypoTax: z.boolean().default(false),
    note: text(400),
  })).max(40).default([]),
  /** Working days that differ from the weekly pattern; `both`: work in both countries on one day. */
  days: z.array(z.object({ month: z.string().regex(/^\d{4}-\d\d$/), abroad: z.number().min(0).max(31), home: z.number().min(0).max(31), both: z.number().min(0).max(31) })).max(60).default([]),
  /** Pay that belongs to one side alone, or was earned in the previous year. */
  direct: z.array(z.object({ nr: z.string().min(1).max(8), to: z.enum(['abroad', 'home', 'lastYear']) })).max(20).default([]),
  /** Months in which another post with other pay began: the days before do not count for it (BMF 12.12.2023, Rn. 238). */
  periods: z.array(z.string().regex(/^\d{4}-\d\d$/)).max(10).default([]),
})

const zPaper = z.object({ received: z.boolean(), office: text(80), issued: date.nullable(), from: date.nullable(), until: date.nullable() })
/** Lives across the border and works here; the days of a year decide for the whole year. */
export const zCommuter = z.object({
  country: z.enum(['FR', 'CH', 'AT']),
  certificate: zPaper,
  /** Working days without return or outside the border zone, and all working days when they are counted. */
  years: z.array(z.object({ year: z.number().int().min(2024).max(2100), away: z.number().int().min(0).max(366), work: z.number().int().min(0).max(366).nullable() })).max(20).default([]),
  note: text(400),
})

/** Sent here by an employer abroad. */
export const zInbound = z.object({
  country: z.string().length(2),
  start: date,
  end: date,
  employer: text(120),
  /** Both companies belong to one group. */
  related: z.boolean().default(false),
  bears: z.enum(['unknown', 'home', 'host']).default('unknown'),
  establishment: z.enum(['unknown', 'no', 'yes']).default('unknown'),
  /** Days of the time spent outside Germany. */
  away: z.number().int().min(0).max(366).default(0),
  tax: z.enum(['german', 'treaty']).default('german'),
  certificate: zPaper,
  /** Insured at home: the A1 certificate or the one of the agreement is there. */
  proof: z.boolean().default(false),
  note: text(400),
})

/** Number of children from a day on, for a subscription (`to` empty) or a past period; `parentFrom` is empty when no child is known. */
export const zChildReport = z.object({ from: date, to: date.nullable().default(null), parentFrom: date.nullable().default(null), counts: z.array(z.object({ from: date, count: z.number().int().min(0).max(99) })).max(50).default([]) })
export type ChildReport = z.output<typeof zChildReport>

export const zRecord = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  title: text(30).default(null),
  /** Namenszusatz, a former title of nobility like „Freiherr“. Words like „von“ stand in small letters before the name. */
  nameAddition: text(20).default(null),
  birthName: text(60).default(null),
  birthNameAddition: text(20).default(null),
  birthDate: date.nullable().default(null),
  birthPlace: text(60).default(null),
  /** ISO code; only needed to apply for an insurance number. */
  birthCountry: z.string().length(2).nullable().default(null),
  sex: z.enum(Object.keys(sexes) as [keyof typeof sexes]).default('x'),
  /** ISO code. */
  /** Empty: not told yet. */
  nationality: z.string().length(2).or(z.literal('')).default('DE'),
  street: text().default(null),
  zip: text(12).default(null),
  city: text(80).default(null),
  country: z.string().length(2).default('DE'),
  /** Adresszusatz: another name at the door, building, floor. */
  addressExtra: text(40).default(null),
  email: text().default(null),
  phone: text(40).default(null),

  kind: z.enum(Object.keys(employmentKinds) as [EmploymentKind]).default('employee'),
  /** First and last day of the employment. */
  start: date,
  end: date.nullable().default(null),
  endReason: z.enum(Object.keys(endReasons) as [keyof typeof endReasons]).nullable().default(null),
  /** Day the notice was given, the agreement made or the pension applied for. */
  endGiven: date.nullable().default(null),
  limitedUntil: date.nullable().default(null),
  probationUntil: date.nullable().default(null),
  /** Trainees: first day of the training when it began before this job. */
  trainingFrom: date.nullable().default(null),
  notice: text(80).default(null),
  jobTitle: text().default(null),
  department: text(80).default(null),
  /** Betriebsnummer of the place of work when it has one of its own; null: that of the firm. */
  site: text(8).default(null),
  payKind: z.enum(['salary', 'hourly']).default('salary'),
  /** Monthly pay, or pay for one hour. */
  salary: cents.default(0),
  /** The pay is agreed net: the employer bears these deductions. */
  netPay: z.enum(Object.keys(netPays) as [NetPay]).nullable().default(null),
  /** Agreed hours for Monday to Sunday. */
  week: z.array(z.number().min(0).max(24)).length(7).default([8, 8, 8, 8, 8, 0, 0]),
  vacationDays: z.number().min(0).max(60).default(30),
  /** Cost centres with their share; together 100. */
  costs: z.array(z.object({ nr: z.string().trim().min(1).max(36), percent })).max(12).default([]),
  /** State of the workplace when it is not the client's. */
  workState: z.string().length(2).nullable().default(null),

  taxMode: z.enum(Object.keys(taxModes) as [keyof typeof taxModes]).default('elstam'),
  taxIdNumber: text(20).default(null),
  taxClass: z.number().int().min(1).max(6).nullable().default(null),
  factor: z.number().min(0.001).max(0.999).nullable().default(null),
  childAllowance: z.number().min(0).max(20).default(0),
  church: z.enum(Object.keys(churches) as [Church]).nullable().default(null),
  /** Church of the spouse when it is another one: the tax is halved in most states. */
  spouseChurch: z.enum(Object.keys(churches) as [Church]).nullable().default(null),
  /** Freibetrag and Hinzurechnungsbetrag per month. */
  allowance: cents.default(0),
  addition: cents.default(0),
  mainJob: z.boolean().default(true),
  /** Day the tax features were last taken from the ELStAM list. */
  elstamDate: date.nullable().default(null),
  /** Aktivrente (§ 3 Nr. 21 EStG) from the month after the Regelaltersgrenze. */
  activePension: z.boolean().default(false),

  svNumber: text(12).default(null),
  /** Betriebsnummer of the health insurer. */
  insurer: text(8).default(null),
  /** Short-term jobs: how the person is insured against illness, for the registration (§ 28a Abs. 9a SGB IV). */
  healthCover: z.enum(['statutory', 'private']).nullable().default(null),
  personGroup: z.string().regex(/^(\d{3})?$/).default('101'),
  contributionGroup: z.string().regex(/^\d{4}$/).default('1111'),
  /** Tätigkeitsschlüssel, nine digits. */
  activityKey: text(9).default(null),
  /** Gefahrtarifstelle of the Berufsgenossenschaft. */
  hazardClass: text(12).default(null),
  /** More of them at the same time, with their part of the working time; the rest belongs to `hazardClass`. */
  hazardShares: z.array(z.object({ nr: z.string().trim().min(1).max(12), percent })).max(8).default([]),
  /** Unternehmensnummer the person belongs to when the firm has several; null: the usual one. */
  accidentFirm: text(15).default(null),
  /** Spouse, registered partner or descendant of the employer: marked in the registration (§ 28a Abs. 3 SGB IV). */
  family: z.boolean().default(false),
  /** A managing director who also holds shares of the GmbH: marked in the registration (§ 7a Abs. 1 Satz 2 SGB IV); null: not said yet. */
  shareholder: z.boolean().nullable().default(null),
  /** Seasonal worker from abroad: marked in the registration (§ 28a Abs. 3 Nr. 1 Buchst. f SGB IV). */
  seasonal: z.boolean().default(false),
  /** Parenthood is proven, also for grown-up children. */
  parent: z.boolean().default(false),
  children: z.array(z.object({ name: z.string().trim().max(60).default(''), birthDate: date })).max(15).default([]),
  /** What the Bundeszentralamt has said about children for the care insurance and somebody has taken over; the last one that covers a month wins over the own proofs. */
  childCount: z.array(zChildReport).max(20).default([]),
  /** Monthly premiums of a private health insurance. */
  privateHealth: cents.default(0),
  privateCare: cents.default(0),
  privateSickPay: z.boolean().default(true),
  /** Voluntary members of the statutory health insurance: who pays the insurer, what the subsidy follows, the day lower contributions were applied for during short-time work, and the monthly contribution the agricultural fund has told. */
  voluntary: z.object({ selfPays: z.boolean().default(false), subsidy: z.enum(['pay', 'ceiling']).default('pay'), reducedFrom: date.nullable().default(null), health: cents.optional() }).nullable().default(null),
  /** Contribution to a professional pension scheme per month, and its membership number. */
  pensionFund: cents.default(0),
  pensionFundNumber: text(40).default(null),
  /** Betriebsnummer of the scheme: it gets the notices and the monthly pay (§ 28a Abs. 10 and 11 SGB IV). */
  pensionFundOffice: z.string().regex(/^\d{8}$/).nullable().default(null),
  /** Voluntary service that follows an insured job within four weeks: unemployment insurance from the Bezugsgröße (§ 344 Abs. 2 SGB III). */
  serviceAfterJob: z.boolean().default(false),
  /** Levies the firm pays, but not for this person. */
  noLevies: z.array(z.enum(['u1', 'u2', 'insolvency'])).max(3).default([]),
  /** Training outside a firm paid for by the Agentur für Arbeit (§ 76 SGB III): no levies (§ 11 Abs. 2 Nr. 3 AAG). */
  fundedTraining: z.boolean().default(false),
  /** Training with Qualifizierungsgeld (§ 82a SGB III). Soll- and Ist-Entgelt and the tax class are those of the month of reference, `hours` the length of the whole training. */
  qualification: z.object({ name: text(120), start: date, end: date, customer: text(20), hours: z.number().min(0).max(9999).nullable().default(null), target: cents, actual: cents, taxClass: z.number().int().min(1).max(6).nullable().default(null) }).nullable().default(null),
  /** Transfer-Kurzarbeitergeld (§ 111 SGB III): time in the transfer company, day of the registration as looking for work and of the profiling, and what the employer pays for public holidays: the whole pay or the level of the benefit. */
  transfer: z.object({ start: date, end: date, registered: date.nullable().default(null), profiled: date.nullable().default(null), holidays: z.enum(['full', 'benefit']).default('full') }).nullable().default(null),
  /** Workshops and facilities for people with disabilities (person groups 107 and 111): the institution takes over the surcharge for the childless, a pension insurer pays for the measure, or it is a training. */
  workshop: z.object({ surcharge: z.boolean().default(false), pensionCarrier: z.boolean().default(false), training: z.boolean().default(false) }).nullable().default(null),
  otherJobs: z.boolean().default(false),
  jobs: z.array(zJob).max(10).default([]),
  /** Pension drawn beside the job, see pensioner.ts. `waiver`: freedom from pension insurance given up, received by the employer and valid from a day; null: not said. `miner`: Anpassungsgeld of the mining industry came before it. */
  oldAge: z.object({
    kind: z.enum(Object.keys(oldAgeKinds) as [OldAgeKind]), start: date.nullable().default(null), waiver: z.boolean().nullable().default(null), received: date.nullable().default(null), from: date.nullable().default(null), miner: z.boolean().default(false),
  }).nullable().default(null),
  disability: z.object({ degree: z.number().int().min(20).max(100), equal: z.boolean().default(false), until: date.nullable().default(null) }).nullable().default(null),

  iban: text(34).default(null),
  bic: text(11).default(null),
  accountHolder: text().default(null),
  payBy: z.enum(['transfer', 'cash']).default('transfer'),

  car: zCar.nullable().default(null),
  bike: zBike.nullable().default(null),
  pension: zPension.nullable().default(null),
  partialRetirement: zPartialRetirement.nullable().default(null),
  timeCredit: zTimeCredit.nullable().default(null),
  sea: zSea.nullable().default(null),
  construction: zConstruction.nullable().default(null),
  /** Group of the minimum wage of the trade, see bauMindestlohn.json; null: the general one. */
  minWageGroup: text(20).default(null),
  tariff: zTariff.nullable().default(null),
  official: zOfficial.nullable().default(null),
  abroad: zAbroad.nullable().default(null),
  commuter: zCommuter.nullable().default(null),
  inbound: zInbound.nullable().default(null),
  notes: text(4000).default(null),
})
export type EmployeeRecord = z.output<typeof zRecord>
export type RecordInput = z.input<typeof zRecord>
export const zPatch = z.object(Object.fromEntries(Object.entries(zRecord.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v).optional()]))) as unknown as z.ZodType<Partial<EmployeeRecord>, Partial<EmployeeRecord>>
/** Premiums of a private insurance count for people without a statutory one. In the record they may stay after a change, for the day somebody goes back. */
export const paysPremiums = (e: Pick<EmployeeRecord, 'kind' | 'contributionGroup' | 'voluntary' | 'pension'>): boolean => (e.contributionGroup ?? '0')[0] === '0' && !e.voluntary?.selfPays && (e.kind !== 'companyPension' || e.pension?.cover === 'private')
