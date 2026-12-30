/**
 * Programmablaufplan für die maschinelle Berechnung der Lohnsteuer 2026 (Stand 12.11.2025, endgültig),
 * BMF-Schreiben vom 12.11.2025, IV C 5 - S 2361/00025/016/028, BStBl I 2025 S. 1948.
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2025-11-12-PAP-2026-anlage-1.pdf
 *
 * By the BMF letter of 04.12.2026 this plan also has to be used for wages from January 2027 on, until the
 * BMF has published the final 2027 plan and named the changeover date (see pap2027.ts).
 */
import { PapSteps5_6, abrunden, euroAb, euroAuf, type PapInput, type PapOutput } from './pap2025.ts'

class Pap2026 extends PapSteps5_6 {
  protected readonly ANPMAX = 123000n
  protected readonly KFBVOLL = 975600n
  private readonly BBGRVALV = 10140000n
  private readonly BBGKVPV = 6975000n
  /** thousandths */
  private readonly AVSATZAN = 13n
  private readonly RVSATZAN = 93n
  /** hundred-thousandths */
  private KVSATZAN = 0n
  private PVSATZAN = 0n
  private VSPKVPV = 0n
  private VSPR = 0n

  protected MPARA(): void {
    this.KVSATZAN = this.KVZ * 5n + 7000n
    this.PVSATZAN = this.PVS === 1 ? 2300n : 1800n
    this.PVSATZAN += this.PVZ === 1 ? 600n : -this.PVA * 250n
    this.W1STKL5 = 1407100n
    this.W2STKL5 = 3493900n
    this.W3STKL5 = 22226000n
    this.GFB = 1234800n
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

  private MVSPKVPV(): void {
    const ZRE4VPR = this.ZRE4VP > this.BBGKVPV ? this.BBGKVPV : this.ZRE4VP
    if (this.PKV > 0) {
      if (this.STKL === 6) {
        this.VSPKVPV = 0n
      } else {
        const PKPVAGZJ = this.PKPVAGZ * 12n
        this.VSPKVPV = this.PKPV * 12n - PKPVAGZJ
        if (this.VSPKVPV < 0n) this.VSPKVPV = 0n
      }
    } else {
      this.VSPKVPV = abrunden(ZRE4VPR * (this.KVSATZAN + this.PVSATZAN), 100_000n)
    }
    this.VSP = euroAuf(this.VSPKVPV + this.VSPR)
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

  /** UPTAB26 */
  protected UPTAB(): void {
    if (this.X < this.GFB + 100n) this.ST = 0n
    else if (this.X < 1780000n) this.ST = this.zone(this.GFB, 91451n, 1400n, 0n)
    else if (this.X < 6987900n) this.ST = this.zone(1779900n, 17310n, 2397n, 103487n)
    else if (this.X < 27782600n) this.ST = this.proportional(42n, 1113563n)
    else this.ST = this.proportional(45n, 1947038n)
    this.ST *= this.KZTAB
  }
}

/** Lohnsteuer 2026. PKV: 0 = gesetzlich, 1 = privat; the employer subsidy goes into PKPVAGZ. */
export const pap2026 = (input: PapInput): PapOutput => new Pap2026(input, [0, 1]).run()
