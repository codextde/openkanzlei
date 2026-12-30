/**
 * Programmablaufplan für die maschinelle Berechnung der Lohnsteuer 2025
 * ("Geänderter Programmablaufplan", Stand 22.01.2025, endgültig; anzuwenden spätestens ab 01.03.2025).
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2025-01-22-geaenderte-PAP-2025-anlage-1.pdf
 *
 * This file also holds the steps whose flow charts are identical in the 2025, 2026 and 2027 documents
 * (class PapSteps). Everything that differs lives in pap2025.ts, pap2026.ts and pap2027.ts.
 *
 * Units: every amount is a bigint in cents, including the fields the PAP keeps in whole euros
 * (they are then multiples of 100). Rates are integers with the scale named next to them.
 * No floating point is used, so each rounding happens exactly where the flow chart shows an arrow.
 */

export interface PapInput {
  /** 1 = Faktorverfahren (nur Steuerklasse IV) */
  AF?: 0 | 1
  /** Auf die Vollendung des 64. Lebensjahres folgendes Kalenderjahr (nur bei ALTER1 = 1) */
  AJAHR?: number
  /** 1 = 64. Lebensjahr vor Beginn des Kalenderjahres vollendet */
  ALTER1?: 0 | 1
  /** ab 2026: 0 = arbeitslosenversicherungspflichtig, 1 = nicht */
  ALV?: 0 | 1
  /** Faktor mit drei Nachkommastellen, z. B. 0.923 */
  F?: number
  /** Jahresfreibetrag für sonstige Bezüge, Cent */
  JFREIB?: number
  /** Jahreshinzurechnungsbetrag für sonstige Bezüge, Cent */
  JHINZU?: number
  /** Voraussichtlicher Jahresarbeitslohn ohne sonstige Bezüge, Cent (Pflicht bei SONSTB) */
  JRE4?: number
  /** In JRE4 enthaltene Entschädigungen nach § 24 Nr. 1 EStG, Cent */
  JRE4ENT?: number
  /** In JRE4 enthaltene Versorgungsbezüge, Cent */
  JVBEZ?: number
  /** 0 = rentenversicherungspflichtig, 1 = nicht */
  KRV?: 0 | 1
  /** Kassenindividueller Zusatzbeitragssatz in Prozent, voller Satz, z. B. 2.45 */
  KVZ?: number
  /** Lohnzahlungszeitraum: 1 = Jahr, 2 = Monat, 3 = Woche, 4 = Tag */
  LZZ: 1 | 2 | 3 | 4
  /** Freibetrag für den Lohnzahlungszeitraum, Cent */
  LZZFREIB?: number
  /** Hinzurechnungsbetrag für den Lohnzahlungszeitraum, Cent */
  LZZHINZU?: number
  /** Nicht zu besteuernde Vorteile bei Vermögensbeteiligungen, Cent */
  MBV?: number
  /** Beiträge zur privaten Basiskranken- und Pflege-Pflichtversicherung, Cent, immer Monatsbetrag */
  PKPV?: number
  /** ab 2026: steuerfreier Arbeitgeberzuschuss zur PKV/PPV, Cent, immer Monatsbetrag */
  PKPVAGZ?: number
  /** 0 = gesetzlich, 1 = privat versichert (2025: ohne Arbeitgeberzuschuss), 2 = nur 2025: privat mit Zuschuss */
  PKV?: 0 | 1 | 2
  /** Zahl der Beitragsabschläge in der Pflegeversicherung (0 bis 4) */
  PVA?: 0 | 1 | 2 | 3 | 4
  /** 1 = Besonderheit Sachsen in der Pflegeversicherung */
  PVS?: 0 | 1
  /** 1 = Zuschlag für Kinderlose in der Pflegeversicherung */
  PVZ?: 0 | 1
  /** Religionsgemeinschaft, 0 = keine */
  R?: number
  /** Steuerpflichtiger Arbeitslohn für den Lohnzahlungszeitraum, Cent */
  RE4: number
  /** Sonstige Bezüge, Cent */
  SONSTB?: number
  /** In SONSTB enthaltene Entschädigungen nach § 24 Nr. 1 EStG, Cent */
  SONSTENT?: number
  /** Sterbegeld/Kapitalauszahlungen/Abfindungen bei Versorgungsbezügen (in SONSTB enthalten), Cent */
  STERBE?: number
  /** Steuerklasse 1 bis 6 */
  STKL: 1 | 2 | 3 | 4 | 5 | 6
  /** In RE4 enthaltene Versorgungsbezüge, Cent */
  VBEZ?: number
  /** Versorgungsbezug im Januar 2005 bzw. im ersten vollen Monat, Cent */
  VBEZM?: number
  /** Voraussichtliche Sonderzahlungen im Kalenderjahr des Versorgungsbeginns, Cent */
  VBEZS?: number
  /** In SONSTB enthaltene Versorgungsbezüge einschließlich Sterbegeld, Cent */
  VBS?: number
  /** Jahr des erstmaligen Versorgungsbezugs */
  VJAHR?: number
  /** Zahl der Kinderfreibeträge, eine Dezimalstelle, z. B. 1.5 */
  ZKF?: number
  /** Zahl der Monate mit Versorgungsbezügen (nur bei LZZ = 1) */
  ZMVB?: number
}

/** All amounts in cents. */
export interface PapOutput {
  /** Bemessungsgrundlage Kirchenlohnsteuer */
  BK: number
  /** Bemessungsgrundlage Kirchenlohnsteuer für sonstige Bezüge */
  BKS: number
  /** Lohnsteuer für den Lohnzahlungszeitraum */
  LSTLZZ: number
  /** Solidaritätszuschlag für den Lohnzahlungszeitraum */
  SOLZLZZ: number
  /** Solidaritätszuschlag für sonstige Bezüge */
  SOLZS: number
  /** Lohnsteuer für sonstige Bezüge */
  STS: number
  /** nur 2025: berücksichtigte PKV/PPV-Beiträge für den Lohnzahlungszeitraum */
  VKVLZZ?: number
  /** nur 2025: berücksichtigte PKV/PPV-Beiträge bei sonstigen Bezügen (kann negativ sein) */
  VKVSONST?: number
  /** Ausgangsparameter für den DBA-Programmablaufplan */
  VFRB: number
  VFRBS1: number
  VFRBS2: number
  WVFRB: number
  WVFRBM: number
  WVFRBO: number
}

/** n / d, cut off towards zero ("negative Zahlen werden nach ihrem Betrag gerundet"). */
export const abrunden = (n: bigint, d: bigint): bigint => n / d
/** n / d, rounded up in absolute value. */
export const aufrunden = (n: bigint, d: bigint): bigint => (n >= 0n ? n + d - 1n : n - d + 1n) / d
/** Cut n / d (result in cents) to whole euros. */
export const euroAb = (n: bigint, d = 1n): bigint => abrunden(n, d * 100n) * 100n
/** Round n / d (result in cents) up to whole euros. */
export const euroAuf = (n: bigint, d = 1n): bigint => aufrunden(n, d * 100n) * 100n

// Tabellen für die Freibeträge bei Versorgungsbezügen und den Altersentlastungsbetrag (PAP Seiten 18/19).
// Index J bzw. K = Jahr - 2004: 1 = bis 2005, 16 = 2020, 19 = 2023, 54 = ab 2058.
// The step per year is 1.6 points up to 2020, 0.8 until 2022 and 0.4 from 2023.
/** steps(x)[J] counts how many 0.4-point units are left in year index J (100 = 40 %). */
const REST: readonly bigint[] = [
  0n,
  ...Array.from({ length: 54 }, (_, i) => {
    const j = i + 1
    return BigInt(j <= 16 ? 100 - 4 * (j - 1) : j <= 18 ? 40 - 2 * (j - 16) : 54 - j)
  }),
]
/** Prozentsatz des Versorgungsfreibetrags, Promille */
export const TAB1: readonly bigint[] = REST.map((r) => r * 4n)
/** Höchstbetrag des Versorgungsfreibetrags, Cent */
export const TAB2: readonly bigint[] = REST.map((r) => r * 3000n)
/** Zuschlag zum Versorgungsfreibetrag, Cent */
export const TAB3: readonly bigint[] = REST.map((r) => r * 900n)
/** Prozentsatz des Altersentlastungsbetrags, Promille */
export const TAB4: readonly bigint[] = TAB1
/** Höchstbetrag des Altersentlastungsbetrags, Cent */
export const TAB5: readonly bigint[] = REST.map((r) => r * 1900n)

const cents = (name: string, v: number | undefined): bigint => {
  const n = v ?? 0
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`PAP: ${name} muss ein nicht negativer ganzer Centbetrag sein, ist ${n}`)
  return BigInt(n)
}

/** Fixed-point input, e.g. KVZ 2.45 with 2 places becomes 245n. More places than the PAP allows are an error. */
const fixed = (name: string, v: number, places: number): bigint => {
  const s = v * 10 ** places
  const r = Math.round(s)
  if (!Number.isFinite(v) || v < 0 || Math.abs(s - r) > 1e-6)
    throw new RangeError(`PAP: ${name} hat höchstens ${places} Nachkommastellen und ist nicht negativ, ist ${v}`)
  return BigInt(r)
}

const oneOf = (name: string, v: number, allowed: readonly number[]): number => {
  if (!allowed.includes(v)) throw new RangeError(`PAP: ${name} muss einer von ${allowed.join(', ')} sein, ist ${v}`)
  return v
}

/** Steps that are identical in the official documents of 2025, 2026 and 2027. */
export abstract class PapSteps {
  // Eingangsparameter
  protected readonly AJAHR: number
  protected readonly ALTER1: number
  protected readonly ALV: number
  protected readonly JFREIB: bigint
  protected readonly JHINZU: bigint
  protected readonly JRE4: bigint
  protected readonly JRE4ENT: bigint
  protected readonly JVBEZ: bigint
  protected readonly KRV: number
  /** hundredths of a percent */
  protected readonly KVZ: bigint
  protected LZZ: number
  protected readonly LZZFREIB: bigint
  protected readonly LZZHINZU: bigint
  protected readonly MBV: bigint
  protected readonly PKPV: bigint
  protected readonly PKPVAGZ: bigint
  protected readonly PKV: number
  protected readonly PVA: bigint
  protected readonly PVS: number
  protected readonly PVZ: number
  protected readonly R: number
  protected readonly RE4: bigint
  protected readonly SONSTB: bigint
  protected readonly SONSTENT: bigint
  protected readonly STERBE: bigint
  protected readonly STKL: number
  protected readonly VBEZ: bigint
  protected readonly VBEZM: bigint
  protected readonly VBEZS: bigint
  protected readonly VBS: bigint
  protected readonly VJAHR: number
  /** tenths */
  protected readonly ZKF: bigint
  protected ZMVB: bigint
  /** thousandths; 1000 when AF = 0 */
  protected readonly F: bigint

  // Ausgangsparameter
  protected BK = 0n
  protected BKS = 0n
  protected LSTLZZ = 0n
  protected SOLZLZZ = 0n
  protected SOLZS = 0n
  protected STS = 0n
  protected VFRB = 0n
  protected VFRBS1 = 0n
  protected VFRBS2 = 0n
  protected WVFRB = 0n
  protected WVFRBM = 0n
  protected WVFRBO = 0n

  // Interne Felder, Cent
  protected ALTE = 0n
  protected ANP = 0n
  protected ANTEIL1 = 0n
  protected EFA = 0n
  protected FVB = 0n
  protected FVBSO = 0n
  protected FVBZ = 0n
  protected FVBZSO = 0n
  protected GFB = 0n
  protected JBMG = 0n
  protected JLFREIB = 0n
  protected JLHINZU = 0n
  protected JW = 0n
  protected KFB = 0n
  protected KZTAB = 1n
  protected LSTJAHR = 0n
  protected LSTOSO = 0n
  protected LSTSO = 0n
  protected SAP = 0n
  protected SOLZFREI = 0n
  protected ST = 0n
  protected VBEZB = 0n
  protected VBEZBSO = 0n
  protected VSP = 0n
  protected W1STKL5 = 0n
  protected W2STKL5 = 0n
  protected W3STKL5 = 0n
  protected X = 0n
  protected ZRE4 = 0n
  protected ZRE4J = 0n
  protected ZRE4VP = 0n
  protected ZTABFB = 0n
  protected ZVBEZ = 0n
  protected ZVBEZJ = 0n
  protected ZVE = 0n

  /** Arbeitnehmer-Pauschbetrag, Cent */
  protected abstract readonly ANPMAX: bigint
  /** Kinderfreibetrag + BEA je Kind (Steuerklassen I bis III), Cent; Steuerklasse IV: die Hälfte */
  protected abstract readonly KFBVOLL: bigint

  protected abstract MPARA(): void
  /** Vorsorgepauschale */
  protected abstract UPEVP(): void
  /** Tarif § 32a EStG: reads X, writes ST */
  protected abstract UPTAB(): void
  protected abstract MST5_6(): void

  constructor(i: PapInput, pkvValues: readonly number[]) {
    this.LZZ = oneOf('LZZ', i.LZZ, [1, 2, 3, 4])
    this.STKL = oneOf('STKL', i.STKL, [1, 2, 3, 4, 5, 6])
    this.ALTER1 = oneOf('ALTER1', i.ALTER1 ?? 0, [0, 1])
    this.ALV = oneOf('ALV', i.ALV ?? 0, [0, 1])
    this.KRV = oneOf('KRV', i.KRV ?? 0, [0, 1])
    this.PKV = oneOf('PKV', i.PKV ?? 0, pkvValues)
    this.PVA = BigInt(oneOf('PVA', i.PVA ?? 0, [0, 1, 2, 3, 4]))
    this.PVS = oneOf('PVS', i.PVS ?? 0, [0, 1])
    this.PVZ = oneOf('PVZ', i.PVZ ?? 0, [0, 1])
    this.R = i.R ?? 0
    this.AJAHR = i.AJAHR ?? 0
    this.VJAHR = i.VJAHR ?? 0
    this.JFREIB = cents('JFREIB', i.JFREIB)
    this.JHINZU = cents('JHINZU', i.JHINZU)
    this.JRE4 = cents('JRE4', i.JRE4)
    this.JRE4ENT = cents('JRE4ENT', i.JRE4ENT)
    this.JVBEZ = cents('JVBEZ', i.JVBEZ)
    this.KVZ = fixed('KVZ', i.KVZ ?? 0, 2)
    this.LZZFREIB = cents('LZZFREIB', i.LZZFREIB)
    this.LZZHINZU = cents('LZZHINZU', i.LZZHINZU)
    this.MBV = cents('MBV', i.MBV)
    this.PKPV = cents('PKPV', i.PKPV)
    this.PKPVAGZ = cents('PKPVAGZ', i.PKPVAGZ)
    this.RE4 = cents('RE4', i.RE4)
    this.SONSTB = cents('SONSTB', i.SONSTB)
    this.SONSTENT = cents('SONSTENT', i.SONSTENT)
    this.STERBE = cents('STERBE', i.STERBE)
    this.VBEZ = cents('VBEZ', i.VBEZ)
    this.VBEZM = cents('VBEZM', i.VBEZM)
    this.VBEZS = cents('VBEZS', i.VBEZS)
    this.VBS = cents('VBS', i.VBS)
    this.ZKF = fixed('ZKF', i.ZKF ?? 0, 1)
    this.ZMVB = cents('ZMVB', i.ZMVB)
    this.F = oneOf('AF', i.AF ?? 0, [0, 1]) === 1 ? fixed('F', i.F ?? 1, 3) : 1000n

    // Plausibilität: the PAP leaves these checks (section 3.1) to the caller; wrong combinations give wrong wages.
    const fail = (m: string): never => {
      throw new RangeError(`PAP: ${m}`)
    }
    if (i.AF === 1 && (this.STKL !== 4 || this.F <= 0n || this.F > 1000n)) fail('das Faktorverfahren gilt nur in Steuerklasse IV mit 0 < F <= 1')
    if (i.AF === 1 && (this.LZZFREIB > 0n || this.JFREIB > 0n)) fail('neben dem Faktor darf kein Freibetrag eingetragen werden')
    if (this.STKL === 6 && (this.LZZHINZU > 0n || this.JHINZU > 0n)) fail('in Steuerklasse VI gibt es keinen Hinzurechnungsbetrag')
    if (this.VBEZ > this.RE4) fail('VBEZ darf nicht größer als RE4 sein')
    if (this.JVBEZ > this.JRE4) fail('JVBEZ darf nicht größer als JRE4 sein')
    if (this.VBS > this.SONSTB || this.SONSTENT > this.SONSTB) fail('VBS und SONSTENT müssen in SONSTB enthalten sein')
    if (this.ALTER1 === 1 && !Number.isInteger(i.AJAHR)) fail('AJAHR fehlt bei ALTER1 = 1')
    if (this.VBEZ + this.JVBEZ + this.VBS > 0n && !Number.isInteger(i.VJAHR)) fail('VJAHR fehlt bei Versorgungsbezügen')
    if (this.LZZ === 1 && this.VBEZ > 0n && (this.ZMVB < 1n || this.ZMVB > 12n)) fail('ZMVB (1 bis 12) fehlt bei Jahresberechnung mit Versorgungsbezügen')
  }

  /** Steuerung (LST2025, LST2026, LST2027) */
  run(): PapOutput {
    this.MPARA()
    this.MRE4JL()
    this.VBEZBSO = 0n
    this.MRE4()
    this.MRE4ABZ()
    this.MBERECH()
    this.MSONST()
    return this.output()
  }

  protected output(): PapOutput {
    const n = Number
    return {
      BK: n(this.BK),
      BKS: n(this.BKS),
      LSTLZZ: n(this.LSTLZZ),
      SOLZLZZ: n(this.SOLZLZZ),
      SOLZS: n(this.SOLZS),
      STS: n(this.STS),
      VFRB: n(this.VFRB),
      VFRBS1: n(this.VFRBS1),
      VFRBS2: n(this.VFRBS2),
      WVFRB: n(this.WVFRB),
      WVFRBM: n(this.WVFRBM),
      WVFRBO: n(this.WVFRBO),
    }
  }

  /** Ermittlung des Jahresarbeitslohns, § 39b Absatz 2 Satz 2 EStG */
  protected MRE4JL(): void {
    const jahr = (v: bigint): bigint => (this.LZZ === 1 ? v : this.LZZ === 2 ? v * 12n : this.LZZ === 3 ? abrunden(v * 360n, 7n) : v * 360n)
    this.ZRE4J = jahr(this.RE4)
    this.ZVBEZJ = jahr(this.VBEZ)
    this.JLFREIB = jahr(this.LZZFREIB)
    this.JLHINZU = jahr(this.LZZHINZU)
    // "AF = 0: F = 1" is done in the constructor.
  }

  /** Freibeträge für Versorgungsbezüge, Altersentlastungsbetrag, § 39b Absatz 2 Satz 3 EStG */
  protected MRE4(): void {
    if (this.ZVBEZJ === 0n) {
      this.FVBZ = this.FVB = this.FVBZSO = this.FVBSO = 0n
    } else {
      const J = this.VJAHR < 2006 ? 1 : this.VJAHR < 2058 ? this.VJAHR - 2004 : 54
      const [tab1, tab2, tab3] = [TAB1[J]!, TAB2[J]!, TAB3[J]!]
      let HFVB: bigint
      if (this.LZZ === 1) {
        this.VBEZB = this.VBEZM * this.ZMVB + this.VBEZS
        HFVB = euroAuf(tab2 * this.ZMVB, 12n)
        this.FVBZ = euroAuf(tab3 * this.ZMVB, 12n)
      } else {
        this.VBEZB = this.VBEZM * 12n + this.VBEZS
        HFVB = tab2
        this.FVBZ = tab3
      }
      this.FVB = aufrunden(this.VBEZB * tab1, 1000n)
      if (this.FVB > HFVB) this.FVB = HFVB
      if (this.FVB > this.ZVBEZJ) this.FVB = this.ZVBEZJ
      this.FVBSO = this.FVB + aufrunden(this.VBEZBSO * tab1, 1000n)
      if (this.FVBSO > tab2) this.FVBSO = tab2
      const HFVBZSO = this.VBEZB + this.VBEZBSO - this.FVBSO
      this.FVBZSO = euroAuf(this.FVBZ + this.VBEZBSO)
      if (this.FVBZSO > HFVBZSO) this.FVBZSO = euroAuf(HFVBZSO)
      if (this.FVBZSO > tab3) this.FVBZSO = tab3
      const HFVBZ = this.VBEZB - this.FVB
      if (this.FVBZ > HFVBZ) this.FVBZ = euroAuf(HFVBZ)
    }
    this.MRE4ALTE()
  }

  /** Altersentlastungsbetrag */
  protected MRE4ALTE(): void {
    if (this.ALTER1 === 0) {
      this.ALTE = 0n
      return
    }
    const K = this.AJAHR < 2006 ? 1 : this.AJAHR < 2058 ? this.AJAHR - 2004 : 54
    const BMG = this.ZRE4J - this.ZVBEZJ
    this.ALTE = euroAuf(BMG * TAB4[K]!, 1000n)
    const HBALTE = TAB5[K]!
    if (this.ALTE > HBALTE) this.ALTE = HBALTE
  }

  /** Jahresarbeitslohn nach Abzug der Freibeträge, § 39b Absatz 2 Satz 3 und 4 EStG */
  protected MRE4ABZ(): void {
    this.ZRE4 = this.ZRE4J - this.FVB - this.ALTE - this.JLFREIB + this.JLHINZU
    if (this.ZRE4 < 0n) this.ZRE4 = 0n
    this.ZRE4VP = this.ZRE4J
    this.ZVBEZ = this.ZVBEZJ - this.FVB
    if (this.ZVBEZ < 0n) this.ZVBEZ = 0n
  }

  /** Berechnung für laufende Lohnzahlungszeiträume */
  protected MBERECH(): void {
    this.MZTABFB()
    this.VFRB = this.ANP + this.FVB + this.FVBZ
    this.MLSTJAHR()
    this.WVFRB = this.ZVE > this.GFB ? this.ZVE - this.GFB : 0n
    this.LSTJAHR = euroAb(this.ST * this.F, 1000n)
    this.UPLSTLZZ()
    this.UPVKVLZZ()
    if (this.ZKF > 0n) {
      this.ZTABFB += this.KFB
      this.MRE4ABZ()
      this.MLSTJAHR()
      this.JBMG = euroAb(this.ST * this.F, 1000n)
    } else {
      this.JBMG = this.LSTJAHR
    }
    this.MSOLZ()
  }

  /** Only the 2025 flow chart has this step. */
  protected UPVKVLZZ(): void {}
  /** Only the 2025 flow chart has these steps inside MSONST. */
  protected VKVSONSTvor(): void {}
  protected VKVSONSTnach(): void {}

  /** Ermittlung der festen Tabellenfreibeträge (ohne Vorsorgepauschale) */
  protected MZTABFB(): void {
    this.ANP = 0n
    if (this.ZVBEZ >= 0n && this.ZVBEZ < this.FVBZ) this.FVBZ = euroAb(this.ZVBEZ)
    if (this.STKL < 6) {
      if (this.ZVBEZ > 0n) this.ANP = this.ZVBEZ - this.FVBZ < 10200n ? euroAuf(this.ZVBEZ - this.FVBZ) : 10200n
    } else {
      this.FVBZ = 0n
      this.FVBZSO = 0n
    }
    if (this.STKL < 6 && this.ZRE4 > this.ZVBEZ) {
      this.ANP = this.ZRE4 - this.ZVBEZ < this.ANPMAX ? euroAuf(this.ANP + this.ZRE4 - this.ZVBEZ) : this.ANP + this.ANPMAX
    }
    this.KZTAB = this.STKL === 3 ? 2n : 1n
    this.EFA = this.STKL === 2 ? 426000n : 0n
    this.SAP = this.STKL < 6 ? 3600n : 0n
    const jeKind = this.STKL <= 3 ? this.KFBVOLL : this.STKL === 4 ? this.KFBVOLL / 2n : 0n
    this.KFB = euroAb(this.ZKF * jeKind, 10n)
    this.ZTABFB = this.EFA + this.ANP + this.SAP + this.FVBZ
  }

  /** Ermittlung Jahreslohnsteuer */
  protected MLSTJAHR(): void {
    this.UPEVP()
    this.ZVE = this.ZRE4 - this.ZTABFB - this.VSP
    this.UPMLST()
  }

  protected UPLSTLZZ(): void {
    this.JW = this.LSTJAHR
    this.UPANTEIL()
    this.LSTLZZ = this.ANTEIL1
  }

  protected UPMLST(): void {
    if (this.ZVE < 100n) {
      this.ZVE = 0n
      this.X = 0n
    } else {
      this.X = euroAb(this.ZVE, this.KZTAB)
    }
    if (this.STKL < 5) this.UPTAB()
    else this.MST5_6()
  }

  /** Solidaritätszuschlag */
  protected MSOLZ(): void {
    this.SOLZFREI *= this.KZTAB
    if (this.JBMG > this.SOLZFREI) {
      let SOLZJ = abrunden(this.JBMG * 55n, 1000n)
      const SOLZMIN = abrunden((this.JBMG - this.SOLZFREI) * 119n, 1000n)
      if (SOLZMIN < SOLZJ) SOLZJ = SOLZMIN
      this.JW = SOLZJ
      this.UPANTEIL()
      this.SOLZLZZ = this.ANTEIL1
    } else {
      this.SOLZLZZ = 0n
    }
    if (this.R > 0) {
      this.JW = this.JBMG
      this.UPANTEIL()
      this.BK = this.ANTEIL1
    } else {
      this.BK = 0n
    }
  }

  /** Anteil von Jahresbeträgen für einen Lohnzahlungszeitraum, § 39b Absatz 2 Satz 9 EStG */
  protected UPANTEIL(): void {
    this.ANTEIL1 = this.LZZ === 1 ? this.JW : this.LZZ === 2 ? abrunden(this.JW, 12n) : this.LZZ === 3 ? abrunden(this.JW * 7n, 360n) : abrunden(this.JW, 360n)
  }

  /** Berechnung sonstiger Bezüge, § 39b Absatz 3 Satz 1 bis 8 EStG */
  protected MSONST(): void {
    this.LZZ = 1
    if (this.ZMVB === 0n) this.ZMVB = 12n
    if (this.SONSTB === 0n && this.MBV === 0n) {
      this.LSTSO = this.STS = this.SOLZS = this.BKS = 0n
      return
    }
    this.MOSONST()
    this.VKVSONSTvor()
    this.ZRE4J = this.JRE4 + this.SONSTB
    this.ZVBEZJ = this.JVBEZ + this.VBS
    this.VBEZBSO = this.STERBE
    this.MRE4SONST()
    this.MLSTJAHR()
    this.WVFRBM = this.ZVE > this.GFB ? this.ZVE - this.GFB : 0n
    this.VKVSONSTnach()
    this.LSTSO = this.ST
    this.STS = euroAb((this.LSTSO - this.LSTOSO) * this.F, 1000n)
    this.STSMIN()
  }

  protected STSMIN(): void {
    if (this.STS < 0n) {
      if (this.MBV !== 0n) {
        this.LSTLZZ += this.STS
        if (this.LSTLZZ < 0n) this.LSTLZZ = 0n
        this.SOLZLZZ = abrunden(this.SOLZLZZ * 1000n + this.STS * 55n, 1000n)
        if (this.SOLZLZZ < 0n) this.SOLZLZZ = 0n
        this.BK += this.STS
        if (this.BK < 0n) this.BK = 0n
      }
      this.STS = 0n
      this.SOLZS = 0n
    } else {
      this.MSOLZSTS()
    }
    this.BKS = this.R > 0 ? this.STS : 0n
  }

  /** Berechnung des Solidaritätszuschlags auf sonstige Bezüge */
  protected MSOLZSTS(): void {
    const SOLZSZVE = this.ZKF > 0n ? this.ZVE - this.KFB : this.ZVE
    this.X = SOLZSZVE < 100n ? 0n : euroAb(SOLZSZVE, this.KZTAB)
    if (this.STKL < 5) this.UPTAB()
    else this.MST5_6()
    const SOLZSBMG = euroAb(this.ST * this.F, 1000n)
    this.SOLZS = SOLZSBMG > this.SOLZFREI ? abrunden(this.STS * 55n, 1000n) : 0n
  }

  /** Sonderberechnung ohne sonstige Bezüge */
  protected MOSONST(): void {
    this.ZRE4J = this.JRE4
    this.ZVBEZJ = this.JVBEZ
    this.JLFREIB = this.JFREIB
    this.JLHINZU = this.JHINZU
    this.MRE4()
    this.MRE4ABZ()
    this.ZRE4VP -= this.JRE4ENT
    this.MZTABFB()
    this.VFRBS1 = this.ANP + this.FVB + this.FVBZ
    this.MLSTJAHR()
    this.WVFRBO = this.ZVE > this.GFB ? this.ZVE - this.GFB : 0n
    this.LSTOSO = this.ST
  }

  /** Sonderberechnung mit sonstigen Bezügen */
  protected MRE4SONST(): void {
    this.MRE4()
    this.FVB = this.FVBSO
    this.MRE4ABZ()
    this.ZRE4VP += this.MBV - this.JRE4ENT - this.SONSTENT
    this.FVBZ = this.FVBZSO
    this.MZTABFB()
    this.VFRBS2 = this.ANP + this.FVB + this.FVBZ - this.VFRBS1
  }

  /**
   * The two lower progression zones of § 32a EStG. y is (X - start) / 10000 with 6 places, which equals the
   * difference in cents. a in hundredths, c in cents: ST = (a * y + b) * y + c, cut to whole euros.
   */
  protected zone(start: bigint, a: bigint, b: bigint, c: bigint): bigint {
    const Y = this.X - start
    const RW = Y * a + b * 100_000_000n
    return euroAb(RW * Y + c * 1_000_000_000_000n, 1_000_000_000_000n)
  }

  /** Proportional zone: X * percent - subtract, cut to whole euros. */
  protected proportional(percent: bigint, subtract: bigint): bigint {
    return euroAb(this.X * percent - subtract * 100n, 100n)
  }
}

/** Lohnsteuer für die Steuerklassen V und VI as in the 2025 and 2026 documents (one top bracket). */
export abstract class PapSteps5_6 extends PapSteps {
  /** 2025 keeps X with cents here, from 2026 on it is cut to whole euros. */
  protected abstract xRunden(cents100: bigint): bigint

  protected UP5_6(ZX: bigint): bigint {
    this.X = this.xRunden(ZX * 125n)
    this.UPTAB()
    const ST1 = this.ST
    this.X = this.xRunden(ZX * 75n)
    this.UPTAB()
    const ST2 = this.ST
    const DIFF = (ST1 - ST2) * 2n
    const MIST = euroAb(ZX * 14n, 100n)
    return MIST > DIFF ? MIST : DIFF
  }

  /** The branch above W2STKL5. */
  protected oberhalbW2(ST: bigint, ZZX: bigint): bigint {
    if (ZZX > this.W3STKL5) {
      const st = euroAb(ST * 100n + (this.W3STKL5 - this.W2STKL5) * 42n, 100n)
      return euroAb(st * 100n + (ZZX - this.W3STKL5) * 45n, 100n)
    }
    return euroAb(ST * 100n + (ZZX - this.W2STKL5) * 42n, 100n)
  }

  protected MST5_6(): void {
    const ZZX = this.X
    if (ZZX > this.W2STKL5) {
      this.ST = this.oberhalbW2(this.UP5_6(this.W2STKL5), ZZX)
      return
    }
    const ST = this.UP5_6(ZZX)
    if (ZZX > this.W1STKL5) {
      const VERGL = ST
      const HOCH = euroAb(this.UP5_6(this.W1STKL5) * 100n + (ZZX - this.W1STKL5) * 42n, 100n)
      this.ST = HOCH < VERGL ? HOCH : VERGL
    } else {
      this.ST = ST
    }
  }
}

class Pap2025 extends PapSteps5_6 {
  protected readonly ANPMAX = 123000n
  protected readonly KFBVOLL = 960000n
  private BBGRV = 0n
  private BBGKVPV = 0n
  /** thousandths */
  private RVSATZAN = 0n
  /** hundred-thousandths */
  private KVSATZAN = 0n
  private KVSATZAG = 0n
  private PVSATZAN = 0n
  private PVSATZAG = 0n
  private VSP2 = 0n
  private VSP3 = 0n
  private VKV = 0n
  private VKVLZZ = 0n
  private VKVSONST = 0n

  protected MPARA(): void {
    if (this.KRV < 1) {
      this.BBGRV = 9660000n
      this.RVSATZAN = 93n
    }
    this.BBGKVPV = 6615000n
    this.KVSATZAN = this.KVZ * 5n + 7000n
    this.KVSATZAG = 1250n + 7000n
    this.PVSATZAN = this.PVS === 1 ? 2300n : 1800n
    this.PVSATZAG = this.PVS === 1 ? 1300n : 1800n
    this.PVSATZAN += this.PVZ === 1 ? 600n : -this.PVA * 250n
    this.W1STKL5 = 1378500n
    this.W2STKL5 = 3424000n
    this.W3STKL5 = 22226000n
    this.GFB = 1209600n
    this.SOLZFREI = 1995000n
  }

  protected UPEVP(): void {
    let VSP1 = 0n
    if (this.KRV !== 1) {
      if (this.ZRE4VP > this.BBGRV) this.ZRE4VP = this.BBGRV
      VSP1 = abrunden(this.ZRE4VP * this.RVSATZAN, 1000n)
    }
    this.VSP2 = abrunden(this.ZRE4VP * 12n, 100n)
    const VHB = this.STKL === 3 ? 300000n : 190000n
    if (this.VSP2 > VHB) this.VSP2 = VHB
    const VSPN = euroAuf(VSP1 + this.VSP2)
    this.MVSP(VSP1)
    if (VSPN > this.VSP) this.VSP = VSPN
  }

  /** Vergleichsberechnung zur Mindestvorsorgepauschale */
  private MVSP(VSP1: bigint): void {
    if (this.ZRE4VP > this.BBGKVPV) this.ZRE4VP = this.BBGKVPV
    if (this.PKV > 0) {
      if (this.STKL === 6) {
        this.VSP3 = 0n
      } else {
        this.VSP3 = this.PKPV * 12n
        if (this.PKV === 2) this.VSP3 = abrunden(this.VSP3 * 100_000n - this.ZRE4VP * (this.KVSATZAG + this.PVSATZAG), 100_000n)
      }
    } else {
      this.VSP3 = abrunden(this.ZRE4VP * (this.KVSATZAN + this.PVSATZAN), 100_000n)
    }
    this.VSP = euroAuf(this.VSP3 + VSP1)
  }

  private UPVKV(): void {
    this.VKV = this.PKV > 0 ? (this.VSP2 > this.VSP3 ? this.VSP2 : this.VSP3) : 0n
  }

  protected override UPVKVLZZ(): void {
    this.UPVKV()
    this.JW = this.VKV
    this.UPANTEIL()
    this.VKVLZZ = this.ANTEIL1
  }

  protected override VKVSONSTvor(): void {
    this.UPVKV()
    this.VKVSONST = this.VKV
  }

  protected override VKVSONSTnach(): void {
    this.UPVKV()
    this.VKVSONST = this.VKV - this.VKVSONST
  }

  protected xRunden(cents100: bigint): bigint {
    return abrunden(cents100, 100n)
  }

  /** UPTAB25 */
  protected UPTAB(): void {
    if (this.X < this.GFB + 100n) this.ST = 0n
    else if (this.X < 1744400n) this.ST = this.zone(this.GFB, 93230n, 1400n, 0n)
    else if (this.X < 6848100n) this.ST = this.zone(1744300n, 17664n, 2397n, 101513n)
    else if (this.X < 27782600n) this.ST = this.proportional(42n, 1091192n)
    else this.ST = this.proportional(45n, 1924667n)
    this.ST *= this.KZTAB
  }

  protected override output(): PapOutput {
    return { ...super.output(), VKVLZZ: Number(this.VKVLZZ), VKVSONST: Number(this.VKVSONST) }
  }
}

/** Lohnsteuer 2025. PKV: 0 = gesetzlich, 1 = privat ohne, 2 = privat mit Arbeitgeberzuschuss. */
export const pap2025 = (input: PapInput): PapOutput => new Pap2025(input, [0, 1, 2]).run()
