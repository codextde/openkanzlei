import { describe, expect, test } from 'bun:test'
import { createMasker, type Known } from '../../src/core/assistant/mask.ts'

const known: Known[] = [
  { type: 'company', name: 'Tischlerei Brandt GmbH' }, { type: 'person', name: 'Jonas Brandt' }, { type: 'person', name: 'Dr. Anke Weber' }, { type: 'company', name: 'Café Linde, Inh. Marta Linde' }, { type: 'company', name: 'Kern, Thomas und Lena' },
  { type: 'company', name: 'Architekturbüro Lenz + Krämer' }, { type: 'company', name: 'Sabine Vogt' }, { type: 'person', name: 'Jörg Müller' }, { type: 'street', text: 'Industriestraße 8' }, { type: 'birthDate', date: '1974-05-11' }, { type: 'taxNumber', text: '9198011310010' }, { type: 'phone', text: '0791 5550210' },
]
const hidden = (text: string, list = known) => createMasker(list).hide(text)

describe('names from the master data', () => {
  test('full names, parts of them and other spellings share one number', () => {
    const m = createMasker(known)
    expect(m.hide('Jonas Brandt schreibt. Herr Brandt zahlt, BRANDT, JONAS auch.')).toBe('NAME_1 schreibt. Herr NAME_1B zahlt, NAME_1C auch.')
    expect(m.show('NAME_1 und NAME_1B, NAME_1C')).toBe('Jonas Brandt und Brandt, BRANDT, JONAS')
  })
  test('companies with and without their legal form', () => {
    expect(hidden('Rechnung an Tischlerei Brandt GmbH und an die Tischlerei Brandt')).toBe('Rechnung an NAME_1 und an die NAME_1B')
    expect(hidden('Architekturbuero Lenz & Kraemer')).toBe('NAME_1')
  })
  test('owner, couple, titles, umlauts and the genitive', () => {
    for (const text of ['Marta Linde', 'Café Linde', 'Thomas Kern', 'Lena Kern', 'Anke Weber', 'Mueller', 'Vogt', 'Lena']) expect(hidden(text)).toBe('NAME_1')
    expect(hidden('Dr. Weber und Webers Praxis')).toBe('Dr. NAME_1 und NAME_1s Praxis')
    expect(createMasker(known).show('')).toBe('')
  })
  test('a line break inside a name does not hide it, a new paragraph separates', () => {
    expect(hidden('Anke\nWeber')).toBe('NAME_1')
    expect(hidden('Rechnung Anke\n\nWeber Straße')).toBe('Rechnung NAME_1\n\nNAME_1B Straße')
  })
  test('words of everyday life stay, also when somebody is called like that', () => {
    expect(hidden('Im August zahlt die Bank. Der kern der Sache.', [{ type: 'person', name: 'Ernst August' }, { type: 'person', name: 'Eva Bank' }, ...known])).toBe('Im August zahlt die Bank. Der kern der Sache.')
  })
})

describe('numbers by their form', () => {
  // Example IBAN of the Bundesbank, VAT number of the BZSt leaflet, tax number formats of the Länder (§ 139b AO: check digit after ISO 7064).
  test('IBAN with and without spaces is one number', () => {
    const m = createMasker([])
    expect(m.hide('Bitte auf DE02 1203 0000 0000 2020 51 BIC BYLADEM1001, IBAN: DE02120300000000202051.')).toBe('Bitte auf IBAN_1 BIC BYLADEM1001, IBAN: IBAN_1.')
    expect(m.show('IBAN_1')).toBe('DE02 1203 0000 0000 2020 51')
    expect(hidden('AT61 1904 3002 3457 3201')).toBe('IBAN_1')
    expect(hidden('DE99 1203 0000 0000 2020 51')).toBe('IBAN_1')
  })
  test('tax numbers of all Länder, ELSTER format, tax id, VAT id, social security number', () => {
    for (const n of ['93815/08152', '181/815/08155', '21/815/08150', '048/815/08155', '75 815 08152', '1121081508150', '133/8150/8159']) expect(hidden(`Steuernummer: ${n}`)).toBe('Steuernummer: STEUERNUMMER_1')
    expect(hidden('St.-Nr. 21/815/08150, unser Zeichen 4711')).toBe('St.-Nr. STEUERNUMMER_1, unser Zeichen 4711')
    expect(hidden('IdNr. 86 095 742 719')).toBe('IdNr. STEUERID_1')
    expect(hidden('86095742719')).toBe('STEUERID_1')
    expect(hidden('USt-IdNr. DE 811 128 135 und ATU12345675')).toBe('USt-IdNr. USTID_1 und USTID_2')
    expect(hidden('SV-Nummer 15 070649 C 103')).toBe('SV-Nummer SVNUMMER_1')
  })
  test('the check digit decides about eleven plain digits', () => {
    expect(['86095742719', '65929970489', '86095742710'].map((n) => hidden(n))).toEqual(['STEUERID_1', 'STEUERID_1', '86095742710'])
  })
  test('birth dates: known ones everywhere, others behind the word for it', () => {
    expect(hidden('Vertrag vom 11.05.1974, geb. 3.2.1980, bezahlt 03.02.2026')).toBe('Vertrag vom GEBURTSTAG_1, geb. GEBURTSTAG_2, bezahlt 03.02.2026')
    expect(hidden('birthDate 1974-05-11, 11.5.74')).toBe('birthDate GEBURTSTAG_1, GEBURTSTAG_1')
  })
  test('mail, phone and address', () => {
    expect(hidden('jonas@tischlerei-brandt.example, 0791/5550210, Tel. 07941 123456, Industriestr. 8, Industriestraße 8')).toBe('EMAIL_1, TELEFON_1, Tel. TELEFON_2, Industriestr. 8, STRASSE_1')
  })
  test('amounts, dates, accounts and invoice numbers stay readable', () => {
    const text = 'Konto 4930 | 2026-03-05 | 1.234.567,89 | RE-2026-0047 | 11900 | 05.03.2026 bis 31.12.2026 | 70001 | 10001 | HRB 700123 | § 233a AO | 01/2026 | 2026/27'
    expect(hidden(text)).toBe(text)
  })
})

describe('back and forth', () => {
  test('the answer reads as if nothing had been replaced, links included', () => {
    const m = createMasker(known)
    m.hide('Sabine Vogt | 10006\nIndustriestraße 8')
    expect(m.show('[NAME_1](konto:10006) schuldet NAME_1s Anteil, STRASSE_1. NAME_9')).toBe('[Sabine Vogt](konto:10006) schuldet Sabine Vogts Anteil, Industriestraße 8. NAME_9')
    expect(m.showIn({ suche: 'NAME_1', n: 1, list: ['STRASSE_1'] })).toEqual({ suche: 'Sabine Vogt', n: 1, list: ['Industriestraße 8'] })
  })
  test('hiding twice changes nothing, and a saved list goes on counting', () => {
    const m = createMasker(known)
    const once = m.hide('Sabine Vogt und Jonas Brandt')
    expect(m.hide(once)).toBe(once)
    const next = createMasker(known, JSON.parse(JSON.stringify(m.replacements)))
    expect(next.hide('Anke Weber, Jonas Brandt, Brandt')).toBe('NAME_3, NAME_2, NAME_2B')
  })
  test('fast with many partners and long texts', () => {
    const many: Known[] = Array.from({ length: 20_000 }, (_, i) => ({ type: 'company', name: `Firma Nummer${i} Handels GmbH` }))
    const start = performance.now()
    const out = createMasker(many).hide('Zahlung Firma Nummer77 Handels GmbH über 100,00 Euro. '.repeat(1000))
    expect(out).toStartWith('Zahlung NAME_1 über')
    expect(performance.now() - start).toBeLessThan(1500)
  })
})
