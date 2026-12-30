/**
 * Programmablaufplan für die maschinelle Berechnung der Lohnsteuer 2027, ENTWURF, Stand 08.10.2026,
 * and the year dispatcher pap().
 *
 * Status on 2026-12-28: no final 2027 plan exists. The Einkommensteuerreformgesetz 2027 behind the draft has not
 * been passed, and the BMF took the draft off its site. By BMF letter of 04.12.2026 (IV C 5 - S 2361/00025/017/034)
 * employers HAVE TO calculate with the 2026 plan until a date the BMF will name. pap(2027, …) does exactly that.
 * The draft is only used when asked for by name (pap2027Entwurf), e.g. for a preview.
 *
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2026-12-04-berechnung-ermittlung-LSt-ab-Januar-2027.pdf
 * Draft (archived copy of the BMF file):
 * https://web.archive.org/web/20261126160948/https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2026-10-08-PAP-2027-anlage-1-Entwurf.pdf?__blob=publicationFile&v=3
 */
import { PapSteps5_6, abrunden, euroAb, euroAuf, pap2025, type PapInput, type PapOutput } from './pap2025.ts'
import { pap2026 } from './pap2026.ts'

export type { PapInput, PapOutput } from './pap2025.ts'

class Pap2027Entwurf extends PapSteps5_6 {
  protected readonly ANPMAX = 143000n
  protected readonly KFBVOLL = 1005600n
  private readonly BBGRVALV = 10620000n
  private readonly BBGKV = 7650000n
  private readonly BBGPV = 7650000n
  /** thousandths */
  private readonly AVSATZAN = 13n
  private readonly RVSATZAN = 93n
  /** hundred-thousandths */
  private KVSATZAN = 0n
  private PVSATZAN = 0n
  private W4STKL5 = 0n
  private VSPKVPV = 0n
  private VSPR = 0n

  protected MPARA(): void {
    this.KVSATZAN = this.KVZ * 5n + 7000n
    this.PVSATZAN = this.PVS === 1 ? 2300n : 1800n
    this.PVSATZAN += this.PVZ === 1 ? 900n : -this.PVA * 250n
    this.W1STKL5 = 1425100n
    this.W2STKL5 = 3529900n
    this.W3STKL5 = 20000000n
    this.W4STKL5 = 22400000n
    this.GFB = 1256400n
    this.SOLZFREI = 2035000n
  }

  protected UPEVP(): void {
    if (this.KRV === 1) {
      this.VSPR = 0n
    } else {
      const ZRE4VPR = this.ZRE4VP > this.BBGRVALV ? this.BBGRVALV : this.ZRE4VP
      this.VSPR = abrunden(ZRE4VPR * this.RVSATZAN, 1000n)
    }
    this.MVSPKVPV()
    if (this.ALV !== 1 && this.STKL !== 6) this.MVSPHB()
  }

  /** From 2027 on health and care insurance have their own ceilings, so each part is cut to cents on its own. */
  private MVSPKVPV(): void {
    if (this.PKV > 0) {
      this.MPRIVAT()
    } else {
      const VSPKV = abrunden((this.ZRE4VP > this.BBGKV ? this.BBGKV : this.ZRE4VP) * this.KVSATZAN, 100_000n)
      const VSPPV = abrunden((this.ZRE4VP > this.BBGPV ? this.BBGPV : this.ZRE4VP) * this.PVSATZAN, 100_000n)
      this.VSPKVPV = VSPKV + VSPPV
    }
    this.VSP = euroAuf(this.VSPKVPV + this.VSPR)
  }

  private MPRIVAT(): void {
    if (this.STKL === 6) {
      this.VSPKVPV = 0n
      return
    }
    const PKPVAGZJ = this.PKPVAGZ * 12n
    this.VSPKVPV = this.PKPV * 12n - PKPVAGZJ
    if (this.VSPKVPV < 0n) this.VSPKVPV = 0n
  }

  /** Höchstbetragsberechnung zur Arbeitslosenversicherung */
  private MVSPHB(): void {
    const ZRE4VPR = this.ZRE4VP > this.BBGRVALV ? this.BBGRVALV : this.ZRE4VP
    const VSPALV = abrunden(this.AVSATZAN * ZRE4VPR, 1000n)
    let VSPHB = VSPALV + this.VSPKVPV
    if (VSPHB > 190000n) VSPHB = 190000n
    const VSPN = euroAuf(this.VSPR + VSPHB)
    if (VSPN > this.VSP) this.VSP = VSPN
  }

  protected xRunden(cents100: bigint): bigint {
    return euroAb(cents100, 100n)
  }

  /** 2027 adds the 47 % bracket above W4STKL5. */
  protected override oberhalbW2(ST: bigint, ZZX: bigint): bigint {
    if (ZZX <= this.W3STKL5) return euroAb(ST * 100n + (ZZX - this.W2STKL5) * 42n, 100n)
    const st = euroAb(ST * 100n + (this.W3STKL5 - this.W2STKL5) * 42n, 100n)
    if (ZZX <= this.W4STKL5) return euroAb(st * 100n + (ZZX - this.W3STKL5) * 45n, 100n)
    const st4 = euroAb(st * 100n + (this.W4STKL5 - this.W3STKL5) * 45n, 100n)
    return euroAb(st4 * 100n + (ZZX - this.W4STKL5) * 47n, 100n)
  }

  /** UPTAB27 */
  protected UPTAB(): void {
    if (this.X < this.GFB + 100n) this.ST = 0n
    else if (this.X < 1780000n) this.ST = this.zone(this.GFB, 95224n, 1400n, 0n)
    else if (this.X < 7060100n) this.ST = this.zone(1779900n, 17074n, 2397n, 99386n)
    else if (this.X < 25000000n) this.ST = this.proportional(42n, 1124173n)
    else if (this.X < 28000000n) this.ST = this.proportional(45n, 1874170n)
    else this.ST = this.proportional(47n, 2434168n)
    this.ST *= this.KZTAB
  }
}

/** DRAFT of the 2027 plan. Not allowed for real payroll while PAP_JAHRE[2027].anzuwenden is 2026. */
export const pap2027Entwurf = (input: PapInput): PapOutput => new Pap2027Entwurf(input, [0, 1]).run()

/** Which plan has to be used for a calendar year, and its status. */
export const PAP_JAHRE = {
  2025: { anzuwenden: 2025, status: 'final', stand: '2025-01-22' },
  2026: { anzuwenden: 2026, status: 'final', stand: '2025-11-12' },
  2027: { anzuwenden: 2026, status: 'transition', stand: '2026-12-04' },
} as const

export type PapYear = keyof typeof PAP_JAHRE

/**
 * Lohnsteuer, Solidaritätszuschlag and Kirchensteuer base for the given calendar year, with the plan that is
 * legally in force for it. For 2027 that is the 2026 plan (see the file header).
 */
export function pap(year: PapYear, input: PapInput): PapOutput {
  const entry = PAP_JAHRE[year]
  if (!entry) throw new RangeError(`PAP: kein Programmablaufplan für ${String(year)}`)
  return entry.anzuwenden === 2025 ? pap2025(input) : pap2026(input)
}
