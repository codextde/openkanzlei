/**
 * Social security contributions against published examples:
 * - RS: joint circular "Beschäftigungen im Übergangsbereich ab 01.01.2023" of 20.12.2022 (values of 2023)
 *   https://www.deutsche-rentenversicherung.de/SharedDocs/Downloads/DE/Fachliteratur_Kommentare_Gesetzestexte/summa_summarum/rundschreiben/2022/beschaeftigungen_im_uebergangsbereich_20_12_2022.pdf
 * - PV: GKV-Spitzenverband, Grundsätzliche Hinweise, 31.03.2025
 *   https://www.gkv-spitzenverband.de/media/dokumente/pflegeversicherung/grundprinzipien/2025-03-31_GH_Beitragssatzdifferenzierung_sPV.pdf
 * - GR: Geringfügigkeits-Richtlinien of 05.01.2026
 *   https://www.aok.de/fk/fileadmin/user_upload/jahreswechsel/2026/2026-geringfuegigkeits-richtlinien.pdf
 * - TK: Techniker Krankenkasse, Beratungsblatt "Beiträge aus Einmalzahlungen", 06/2026
 *   https://www.tk.de/resource/blob/2031414/3e20d9ac70fb912d416b0e4ff02232c9/beratungsblatt-einmalzahlungen-data.pdf
 */
import { describe, expect, test } from 'bun:test'
import { anteiligeBbg, einmalzahlung, midijobArbeitnehmer, midijobGesamt, pvMerkmale, svBeitraege, svParams, svTage, type SvBranch, type SvInput, type SvParams } from '../../src/core/payroll/sv.ts'
import data from '../../src/data/lohn/params.json' with { type: 'json' }

/** Values of 2023 as printed in the circular. */
const P2023: SvParams = {
  ...svParams(2025), geringfuegigkeitsgrenze: 520_00, faktorF: 0.6922, pv: 3.05, pvKinderlos: 0.35, pvAbschlagJeKind: 0,
  bbgKvJahr: 59_850_00, bbgPvJahr: 59_850_00, bbgRvAlvJahr: 87_600_00, insolvenzgeldumlage: 0.06,
}
const P2025 = svParams(2025)
const P2026 = svParams(2026)
const P2027 = svParams(2027)

const calc = (input: Partial<SvInput> & Pick<SvInput, 'params' | 'laufend'>) =>
  svBeitraege({ personengruppe: '101', beitragsgruppe: '1111', svTage: 30, zusatzbeitrag: 2.9, ...input })
const line = (result: ReturnType<typeof calc>, branch: SvBranch) => {
  const found = result.zeilen.find((l) => l.branch === branch)
  if (!found) throw new Error(`no line ${branch}`)
  return found
}
/** [whole contribution, employee, employer] */
const shares = (result: ReturnType<typeof calc>, branch: SvBranch) => {
  const { gesamt, arbeitnehmer, arbeitgeber } = line(result, branch)
  return [gesamt, arbeitnehmer, arbeitgeber]
}

describe('Übergangsbereich: contributable income', () => {
  test.each([
    ['RS 5', 1150_00, 1058_08, 851_35],
    ['RS 6', 650_00, 504_00, 175_68],
    ['RS 7a', 1000_00, 891_85, 648_65],
    ['RS 7b', 900_00, 781_04, 513_51],
    ['RS 8', 950_00, 836_45, 581_08],
    ['RS 9', 1100_00, 1002_67, 783_78],
    ['RS 11', 933_33, 817_97, 558_55],
    ['RS 12', 1280_00, 1202_13, 1027_03],
    ['RS 14', 875_00, 753_34, 479_73],
    ['RS 21', 1050_00, 947_26, 716_22],
    ['RS 21, up to the Geringfügigkeitsgrenze', 265_00, 183_43, 0],
    ['RS 25', 1270_00, 1191_05, 1013_51],
  ])('%s', (_, ae, gesamt, arbeitnehmer) => {
    expect([midijobGesamt(ae, P2023), midijobArbeitnehmer(ae, P2023)]).toEqual([gesamt, arbeitnehmer])
  })

  test('PV, example 2025: 950 EUR', () => {
    expect([midijobGesamt(950_00, P2025), midijobArbeitnehmer(950_00, P2025)]).toEqual([815_90, 545_71])
  })

  // https://lohn-info.de/sozialversicherungsbeitraege2027.html (factor 0.7683)
  test.each([
    [633_01, 486_34, 1], [800_00, 671_25, 244_33], [1000_00, 892_71, 536_94], [1200_00, 1114_17, 829_55],
    [1400_00, 1335_63, 1122_17], [1600_00, 1557_08, 1414_78], [1800_00, 1778_54, 1707_39], [2000_00, 2000_00, 2000_00],
  ])('2027: %i cents', (ae, gesamt, arbeitnehmer) => {
    expect([midijobGesamt(ae, P2027), midijobArbeitnehmer(ae, P2027)]).toEqual([gesamt, arbeitnehmer])
  })

  test('factor F follows from the rates of params.json', () => {
    for (const year of ['2025', '2026', '2027'] as const) {
      const { sv, minijob, midijob } = data.jahre[year]
      const whole = sv.kv.allgemein + sv.kv.zusatzbeitragDurchschnitt + sv.pv.satz + sv.rv.allgemein + sv.alv
      const flat = year === '2027' ? minijob.gewerblich.kv + minijob.gewerblich.rv : 28
      expect(midijob.faktorF).toBe(Math.round((flat / whole) * 1e4) / 1e4)
    }
  })
})

describe('Übergangsbereich: contributions', () => {
  test('RS 8: 950 EUR, childless, Zusatzbeitrag 1.5', () => {
    const r = calc({ params: P2023, laufend: 950_00, uebergangsbereich: true, zusatzbeitrag: 1.5, kinderlos: true })
    expect(r.uebergangsbereich).toBe(true)
    expect(line(r, 'kv').gesamt).toBe(122_12)
    expect(line(r, 'kvZusatz').gesamt).toBe(12_54)
    expect([line(r, 'kv').arbeitnehmer, line(r, 'kvZusatz').arbeitnehmer]).toEqual([42_42, 4_36])
    expect(line(r, 'kv').arbeitgeber + line(r, 'kvZusatz').arbeitgeber).toBe(87_88)
    // 25.52 and 8.86 plus the surcharge of 2.93 (0.35 % of 836.45)
    expect(shares(r, 'pv')).toEqual([25_52 + 2_93, 8_86 + 2_93, 16_66])
    expect(shares(r, 'rv')).toEqual([155_58, 54_04, 101_54])
    expect(shares(r, 'alv')).toEqual([21_74, 7_55, 14_19])
  })

  test('RS 9: Saxony, 1,100 EUR, childless', () => {
    const r = calc({ params: P2023, laufend: 1100_00, uebergangsbereich: true, sachsen: true, kinderlos: true })
    expect(shares(r, 'pv')).toEqual([30_58 + 3_51, 15_87 + 3_51, 14_71])
  })

  test('RS 12: professional pension scheme instead of pension insurance, 1,280 EUR', () => {
    const r = calc({ params: P2023, laufend: 1280_00, beitragsgruppe: '1011', uebergangsbereich: true, zusatzbeitrag: 0.9, kinderlos: true, versorgungswerk: 500_00 })
    expect(line(r, 'kv').gesamt).toBe(175_52)
    expect(line(r, 'kvZusatz').gesamt).toBe(10_82)
    expect([line(r, 'kv').arbeitnehmer, line(r, 'kvZusatz').arbeitnehmer]).toEqual([74_97, 4_62])
    expect(line(r, 'kv').arbeitgeber + line(r, 'kvZusatz').arbeitgeber).toBe(106_75)
    expect(shares(r, 'pv')).toEqual([36_66 + 4_21, 15_66 + 4_21, 21_00])
    expect(shares(r, 'alv')).toEqual([31_26, 13_35, 17_91])
    expect(r.zuschuss.versorgungswerk).toBe(111_80)
  })

  test('PV 2025: 950 EUR with two children', () => {
    const r = calc({ params: P2025, laufend: 950_00, uebergangsbereich: true, kinder: 2 })
    expect(shares(r, 'pv')).toEqual([29_38 - 1_36, 8_46, 19_56])
  })

  test.each([
    ['RS 6: 12 days', { laufend: 260_00, svTage: 12 }, 201_60, 70_27],
    ['RS 7a: 12 days with one-time pay', { laufend: 320_00, svTage: 12, einmal: 200_00 }, 356_74, 259_46],
    ['RS 7b: 6 of 19 working days', { laufend: 284_21, svTage: 9, teilmonat: { monatsentgelt: 900_00, zaehler: 6, nenner: 19 } }, 246_64, 162_16],
    ['RS 21: 2 days', { laufend: 70_00, svTage: 2 }, 63_15, 47_75],
    ['RS 21: 28 days up to the limit', { laufend: 247_33, svTage: 28 }, 171_20, 0],
    ['RS 25: 1 day with one-time pay', { laufend: 29_00, svTage: 1, einmal: 400_00 }, 39_70, 33_78],
  ])('partial month, %s', (_, input, gesamt, arbeitnehmer) => {
    const rv = line(calc({ params: P2023, uebergangsbereich: true, ...input }), 'rv')
    expect([rv.basis, rv.basisArbeitnehmer]).toEqual([gesamt, arbeitnehmer])
  })

  test('RS 26: U1 and U2 without, Insolvenzgeldumlage with one-time pay', () => {
    const r = calc({ params: P2023, laufend: 900_00, einmal: 300_00, uebergangsbereich: true, u1: 2, u2: 0.5 })
    expect([line(r, 'u1').basis, line(r, 'u2').basis]).toEqual([781_04, 781_04])
    expect(line(r, 'insolvenzgeld').basis).toBe(midijobGesamt(1200_00, P2023))
  })

  test('RS 27: above 2,000 EUR because of one-time pay the general rules apply', () => {
    const r = calc({ params: P2023, laufend: 1900_00, einmal: 300_00, uebergangsbereich: true, u1: 2 })
    expect(r.uebergangsbereich).toBe(false)
    expect(line(r, 'rv').basis).toBe(2200_00)
    expect(line(r, 'insolvenzgeld').basis).toBe(2200_00)
    expect(line(r, 'u1').basis).toBe(1900_00)
  })

  test('pay up to the Geringfügigkeitsgrenze: the employer bears everything but the childless surcharge', () => {
    const r = calc({ params: P2026, laufend: 500_00, uebergangsbereich: true, kinderlos: true })
    expect(r.arbeitnehmer).toBe(Math.round(midijobGesamt(500_00, P2026) * 0.006))
  })

  test('trainees never use it', () => {
    expect(calc({ params: P2026, laufend: 900_00, personengruppe: '102', uebergangsbereich: true }).uebergangsbereich).toBe(false)
  })
})

describe('Minijob', () => {
  const minijob = (input: Partial<SvInput> & { laufend: number }) =>
    svBeitraege({ params: P2026, personengruppe: '109', beitragsgruppe: '0100', svTage: 30, ...input })

  test('GR 28: 600 EUR, privately insured', () => {
    expect(shares(minijob({ laufend: 600_00 }), 'rv')).toEqual([111_60, 21_60, 90_00])
  })
  test('GR 29: household, 20 days, minimum base 116.67', () => {
    const r = minijob({ laufend: 100_00, svTage: 20, personengruppe: '209', privathaushalt: true })
    expect(line(r, 'rv').basis).toBe(116_67)
    expect(shares(r, 'rv')).toEqual([21_70, 16_70, 5_00])
    expect(r.zeilen.some((l) => l.branch === 'insolvenzgeld')).toBe(false)
  })
  test('GR 30: minimum contribution, July', () => {
    expect(shares(minijob({ laufend: 100_00 }), 'rv')).toEqual([32_55, 17_55, 15_00])
  })
  test('GR 30: August, 27 days', () => {
    // 18.6 % of 157.50 is 29.295, half up 29.30. The guideline prints 29.31 (employee 21.81), which no rounding rule gives.
    const r = minijob({ laufend: 50_00, svTage: 27 })
    expect(line(r, 'rv').basis).toBe(157_50)
    expect(shares(r, 'rv')).toEqual([29_30, 21_80, 7_50])
  })
  test('no minimum base when another compulsory pension insurance exists', () => {
    expect(shares(minijob({ laufend: 100_00, mindestbeitragRv: false }), 'rv')).toEqual([18_60, 3_60, 15_00])
  })
  // https://www.minijob-zentrale.de/DE/fuer-gewerbetreibende/abgaben-und-steuern: 31.17 % in 2026 including the 2 % tax
  test('flat contributions 2026: 31.17 % for the employer', () => {
    const r = minijob({ laufend: 100_00, beitragsgruppe: '6500', u1: 0.8, u2: 0.22, pauschsteuer: true })
    expect(r.arbeitnehmer).toBe(0)
    expect(r.einzugsstelle).toBe(31_17)
    expect([r.arbeitgeber, r.umlagen, r.pauschsteuer]).toEqual([28_00, 1_17, 2_00])
  })
  test('flat health contribution 2027: 17.5 %', () => {
    expect(line(minijob({ params: P2027, laufend: 633_00, beitragsgruppe: '6500' }), 'kv').gesamt).toBe(110_78)
    expect(line(minijob({ params: P2027, laufend: 400_00, beitragsgruppe: '6500', privathaushalt: true }), 'kv').gesamt).toBe(20_00)
  })
  test('impossible groups are refused', () => {
    expect(() => minijob({ laufend: 100_00, beitragsgruppe: '6510' })).toThrow(RangeError)
  })
})

describe('Einmalzahlung (§ 23a SGB IV)', () => {
  test('pro-rata ceilings', () => {
    expect([anteiligeBbg(P2026.bbgKvJahr, 120), anteiligeBbg(P2026.bbgRvAlvJahr, 120)]).toEqual([23_250_00, 33_800_00]) // TK 4
    expect([anteiligeBbg(P2026.bbgKvJahr, 106), anteiligeBbg(P2026.bbgRvAlvJahr, 106)]).toEqual([20_537_50, 29_856_67]) // TK 5
    expect([anteiligeBbg(P2026.bbgKvJahr, 316), anteiligeBbg(P2026.bbgRvAlvJahr, 316)]).toEqual([61_225_00, 89_006_67])
  })
  test('TK 5: fully contributable in April and November despite sick pay', () => {
    for (const [monat, svDays, pay] of [[4, 106, 12_366_67], [11, 316, 45_266_67]] as const) {
      const r = einmalzahlung({ betrag: 4200_00, monat, kvPflichtig: true, jahr: { params: P2026, svTage: svDays, entgelt: { kv: pay, rvAlv: pay } } })
      expect(r.beitragspflichtig).toEqual({ kv: 4200_00, pv: 4200_00, rvAlv: 4200_00 })
      expect(r.maerzklausel).toBe(false)
    }
  })
  test('TK 6: Märzklausel, employed since 01.09.2025', () => {
    const r = einmalzahlung({
      betrag: 4600_00, monat: 3, kvPflichtig: true,
      jahr: { params: P2026, svTage: 90, entgelt: { kv: 15_000_00, rvAlv: 15_000_00 } },
      vorjahr: { params: P2025, svTage: 120, entgelt: { kv: 20_000_00, rvAlv: 20_000_00 } },
    })
    expect(r.maerzklausel).toBe(true)
    // the sheet prints 33,200 for the pension ceiling; 96,600 × 120 / 360 is 32,200. The result is the same.
    expect(r.bbg).toEqual({ kv: 22_050_00, pv: 22_050_00, rvAlv: 32_200_00 })
    expect(r.beitragspflichtig).toEqual({ kv: 2050_00, pv: 2050_00, rvAlv: 4600_00 })
  })
  test('TK: 4,500 a month and 4,000 in March 2026 belong to 2025', () => {
    const r = einmalzahlung({
      betrag: 4000_00, monat: 3, kvPflichtig: true,
      jahr: { params: P2026, svTage: 90, entgelt: { kv: 13_500_00, rvAlv: 13_500_00 } },
      vorjahr: { params: P2025, svTage: 360, entgelt: { kv: 46_800_00, rvAlv: 46_800_00 } },
    })
    expect(r).toMatchObject({ maerzklausel: true, beitragspflichtig: { kv: 4000_00, rvAlv: 4000_00 } })
    expect(r.bbg.kv - 46_800_00).toBe(19_350_00)
  })
  // https://www.mobil-krankenkasse.de and https://www.dak.de, employer pages on the Märzklausel
  test('Mobil: 5,700 in July 2026 with 5,000 a month', () => {
    const r = einmalzahlung({ betrag: 5700_00, monat: 7, kvPflichtig: true, jahr: { params: P2026, svTage: 210, entgelt: { kv: 35_000_00, rvAlv: 35_000_00 } } })
    expect(r.beitragspflichtig).toEqual({ kv: 5687_50, pv: 5687_50, rvAlv: 5700_00 })
  })
  test('the Märzklausel needs more than the free room, not exactly the free room', () => {
    const jahr = { params: P2026, svTage: 30, entgelt: { kv: 5000_00, rvAlv: 5000_00 } }
    const vorjahr = { params: P2025, svTage: 360, entgelt: { kv: 60_000_00, rvAlv: 60_000_00 } }
    expect(einmalzahlung({ betrag: 812_50, monat: 1, kvPflichtig: true, jahr, vorjahr }).maerzklausel).toBe(false)
    expect(einmalzahlung({ betrag: 812_51, monat: 1, kvPflichtig: true, jahr, vorjahr }).maerzklausel).toBe(true)
  })
  test('without employment in the previous year there is no Märzklausel', () => {
    const r = einmalzahlung({ betrag: 6000_00, monat: 3, kvPflichtig: true, jahr: { params: P2026, svTage: 90, entgelt: { kv: 12_000_00, rvAlv: 12_000_00 } } })
    expect(r).toMatchObject({ maerzklausel: false, beitragspflichtig: { kv: 5437_50, rvAlv: 6000_00 } })
  })
  test('for employees outside the compulsory GKV the pension ceiling decides', () => {
    const jahr = { params: P2026, svTage: 90, entgelt: { kv: 17_437_50, rvAlv: 21_000_00 } }
    const vorjahr = { params: P2025, svTage: 360, entgelt: { kv: 66_150_00, rvAlv: 84_000_00 } }
    expect(einmalzahlung({ betrag: 4000_00, monat: 2, kvPflichtig: false, jahr, vorjahr }).maerzklausel).toBe(false)
    expect(einmalzahlung({ betrag: 5000_00, monat: 2, kvPflichtig: false, jahr, vorjahr }).maerzklausel).toBe(true)
    expect(einmalzahlung({ betrag: 5000_00, monat: 4, kvPflichtig: false, jahr, vorjahr }).maerzklausel).toBe(false)
  })
})

describe('general rules', () => {
  test('3,500 EUR in 2026, childless, Zusatzbeitrag 2.69', () => {
    const r = calc({ params: P2026, laufend: 3500_00, zusatzbeitrag: 2.69, kinderlos: true, u1: 2.1, u2: 0.44 })
    expect(shares(r, 'kv')).toEqual([511_00, 255_50, 255_50])
    expect(shares(r, 'kvZusatz')).toEqual([94_16, 47_08, 47_08])
    expect(shares(r, 'pv')).toEqual([147_00, 84_00, 63_00])
    expect(shares(r, 'rv')).toEqual([651_00, 325_50, 325_50])
    expect(shares(r, 'alv')).toEqual([91_00, 45_50, 45_50])
    expect([r.arbeitnehmer, r.arbeitgeber, r.umlagen]).toEqual([757_58, 736_58, 94_15])
    expect(r.einzugsstelle).toBe(757_58 + 736_58 + 94_15)
  })
  test('ceilings, also for partial months', () => {
    const r = calc({ params: P2026, laufend: 10_000_00 })
    expect([line(r, 'kv').basis, line(r, 'pv').basis, line(r, 'rv').basis, line(r, 'insolvenzgeld').basis]).toEqual([5812_50, 5812_50, 8450_00, 8450_00])
    const half = calc({ params: P2026, laufend: 10_000_00, svTage: 15 })
    expect([line(half, 'kv').basis, line(half, 'rv').basis]).toEqual([2906_25, 4225_00])
  })
  test('long-term care: rates by children and Saxony', () => {
    const an = (input: Partial<SvInput>, params = P2026) => shares(calc({ params, laufend: 1000_00, ...input }), 'pv').slice(1)
    expect(an({})).toEqual([18_00, 18_00])
    expect(an({ kinder: 1 })).toEqual([18_00, 18_00])
    expect(an({ kinder: 2 })).toEqual([15_50, 18_00])
    expect(an({ kinder: 5 })).toEqual([8_00, 18_00])
    expect(an({ kinder: 7 })).toEqual([8_00, 18_00])
    expect(an({ kinderlos: true })).toEqual([24_00, 18_00])
    expect(an({ kinderlos: true }, P2027)).toEqual([27_00, 18_00])
    expect(an({ kinderlos: true }, svParams(2027, { pvVorherigesRecht: true }))).toEqual([24_00, 18_00])
    expect(an({ sachsen: true })).toEqual([23_00, 13_00])
    expect(an({ sachsen: true, kinderlos: true })).toEqual([29_00, 13_00])
    expect(an({ beitragsgruppe: '1112' })).toEqual([9_00, 9_00])
    expect(an({ beitragsgruppe: '1112', sachsen: true })).toEqual([11_50, 6_50])
    expect(() => an({ kinderlos: true, kinder: 2 })).toThrow(RangeError)
  })
  test('pensioner after the Regelaltersgrenze: reduced health rate, employer shares only for pension and unemployment', () => {
    const r = calc({ params: P2026, laufend: 2500_00, personengruppe: '119', beitragsgruppe: '3321', zusatzbeitrag: 2.9 })
    expect(shares(r, 'kv')).toEqual([350_00, 175_00, 175_00])
    expect(shares(r, 'rv')).toEqual([232_50, 0, 232_50])
    expect(shares(r, 'alv')).toEqual([32_50, 0, 32_50])
  })
  test('voluntary members have their own positions in the Beitragsnachweis', () => {
    const r = calc({ params: P2026, laufend: 7000_00, beitragsgruppe: '9111', zusatzbeitrag: 2.9 })
    expect(r.zeilen.map((l) => l.gruppe)).toEqual(['9000', 'ZBF', '0100', '0010', 'PVF', '0050'])
    expect(line(r, 'kv').arbeitgeber + line(r, 'kvZusatz').arbeitgeber).toBe(508_59)
    // the half care rate (0002) is reported together with 0001 (common rules for the Beitragsnachweis, no. 8)
    expect(line(calc({ params: P2026, laufend: 1000_00, beitragsgruppe: '1112' }), 'pv').gruppe).toBe('0001')
    // Beihilfe: half rate, borne by the member alone (§ 61 Abs. 7 SGB XI); the base is the ceiling (§ 240 SGB V)
    expect(shares(calc({ params: P2026, laufend: 1000_00, beitragsgruppe: '9112' }), 'pv')).toEqual([104_63, 104_63, 0])
  })
  test('Geringverdiener: the employer bears everything, one-time pay above 325 EUR is shared', () => {
    const r = calc({ params: P2026, personengruppe: '121', laufend: 300_00, zusatzbeitrag: 4.3, kinderlos: true })
    expect(r).toMatchObject({ geringverdiener: true, arbeitnehmer: 0 })
    expect(line(r, 'kvZusatz').gesamt).toBe(8_70) // average rate 2.9 % instead of 4.3 %
    expect(shares(r, 'pv')).toEqual([12_60, 0, 12_60])
    const bonus = calc({ params: P2026, personengruppe: '121', laufend: 300_00, einmal: 125_00 })
    expect(shares(bonus, 'rv')).toEqual([79_06, 9_30, 69_76]) // 325 × 18.6 % (2 × 30.23) alone, 100 × 9.3 % each
    expect(calc({ params: P2026, personengruppe: '102', laufend: 326_00 }).geringverdiener).toBe(false)
  })
  test('subsidy for private insurance: maximum amounts of the years', () => {
    const max = (params: SvParams, krankengeld = true, sachsen = false) =>
      calc({ params, laufend: 9000_00, beitragsgruppe: '0110', sachsen, pkv: { kv: 2000_00, pv: 500_00, krankengeld } }).zuschuss
    expect(max(P2025)).toMatchObject({ kv: 471_32, pv: 99_23 })
    expect(max(P2026)).toMatchObject({ kv: 508_59, pv: 104_63 })
    expect(max(P2027)).toMatchObject({ kv: 557_81, pv: 114_75 })
    expect(max(P2027, false).kv).toBe(538_69)
    expect(max(P2027, true, true).pv).toBe(82_88)
    const low = calc({ params: P2026, laufend: 9000_00, beitragsgruppe: '0110', pkv: { kv: 600_01, pv: 80_00, krankengeld: true } })
    expect(low.zuschuss).toMatchObject({ kv: 300_00, pv: 40_00 })
  })
  test('SV days', () => {
    expect([svTage(2026, 2), svTage(2026, 3), svTage(2026, 3, 1, 30), svTage(2026, 3, 17), svTage(2026, 2, 15)]).toEqual([30, 30, 30, 15, 14])
  })
  test('unknown keys are refused', () => {
    expect(() => calc({ params: P2026, laufend: 1000_00, beitragsgruppe: '7111' })).toThrow(RangeError)
    expect(() => calc({ params: P2026, laufend: 1000_00, personengruppe: '122' })).toThrow(RangeError)
    expect(() => calc({ params: P2026, laufend: 1000_00, zusatzbeitrag: undefined })).toThrow(RangeError)
    expect(() => calc({ params: P2026, laufend: -1 })).toThrow(RangeError)
    expect(() => calc({ params: P2026, laufend: 1.5 })).toThrow(RangeError)
  })
})

describe('childless surcharge and discounts by birth dates', () => {
  // PV, section 2.2
  test.each([['2002-01-15', '2025-02'], ['2002-01-31', '2025-02'], ['2002-02-01', '2025-02']])('born %s: surcharge from %s', (geburt, from) => {
    expect(pvMerkmale(from, geburt, false).kinderlos).toBe(true)
    expect(pvMerkmale('2025-01', geburt, false).kinderlos).toBe(false)
  })
  test('born before 1940 or parent: never', () => {
    expect(pvMerkmale('2026-01', '1939-12-31', false).kinderlos).toBe(false)
    expect(pvMerkmale('2026-01', '1980-05-05', true).kinderlos).toBe(false)
  })
  test('PV, section 3.1: only children under 25 count', () => {
    const born = (...ages: number[]) => ages.map((a) => `${2026 - a}-01-10`)
    expect(pvMerkmale('2026-06', '1970-01-01', true, born(13, 11, 7, 5)).kinder).toBe(4)
    expect(pvMerkmale('2026-06', '1970-01-01', true, born(27, 25, 19, 18)).kinder).toBe(2)
    expect(pvMerkmale('2026-06', '1970-01-01', true, ['2001-06-30']).kinder).toBe(1)
    expect(pvMerkmale('2026-07', '1970-01-01', true, ['2001-06-30', '2001-07-01']).kinder).toBe(0)
    expect(pvMerkmale('2026-06', '1970-01-01', true, ['2001-07-01', '2026-06-20']).kinder).toBe(2)
  })
})
