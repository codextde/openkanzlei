import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { creditTransfers, directDebits, giroCode, type SepaFile, sepaId, sepaText, splitStreet } from '../../src/core/bank/sepa.ts'

const owner = { name: 'Beispiel Handel GmbH', iban: 'DE59999999990000001001', bic: null }
const file: SepaFile = {
  messageId: 'OK-20261113-1', createdAt: '2026-11-13T10:00:00+01:00', owner, creditorId: 'DE98ZZZ09999999999',
  groups: [
    { id: 'OK-20261113-1-1', date: '2026-11-16', collective: true, scheme: 'CORE', sequence: 'RCUR', payments: [
      { name: 'Großhandel Übungsgut KG', iban: 'DE41999999990000070001', amount: 230_860, text: 'W-88120 abzgl. 3 % Skonto – danke', endToEndId: 'W-88120', address: { street: 'Straße der Muster 9 a', zip: '00003', city: 'Übungsdorf', country: 'DE' }, mandate: { ref: 'MANDAT-1', date: '2026-01-15' } },
      { name: 'Erika „E.“ Mustermann & Söhne', iban: 'DE17999999990000010002', bic: 'TESTDEFFXXX', amount: 5, text: '', endToEndId: 'ÄB/2026//7/', mandate: { ref: 'MANDAT-2', date: '2026-02-01' } },
    ] },
    { id: 'OK-20261113-1-2', date: '2026-11-30', collective: true, category: 'SALA', scheme: 'CORE', sequence: 'OOFF', payments: [{ name: 'Jan Novák', iban: 'DE17999999990000010002', amount: 100_000_01, text: 'Lohn 11/2026', endToEndId: 'L-1', mandate: { ref: 'MANDAT-3', date: '2026-02-01' } }] },
  ],
}

const parser = new XMLParser({ parseTagValue: false, isArray: (n) => ['PmtInf', 'CdtTrfTxInf', 'DrctDbtTxInf'].includes(n) })

describe('pain.001.001.09', () => {
  const doc = parser.parse(creditTransfers(file)).Document.CstmrCdtTrfInitn
  test('Anzahl und Kontrollsumme in der Datei und je Sammler', () => {
    expect([doc.GrpHdr.NbOfTxs, doc.GrpHdr.CtrlSum]).toEqual(['3', '102308.66'])
    expect(doc.PmtInf.map((p: any) => [p.NbOfTxs, p.CtrlSum])).toEqual([['2', '2308.65'], ['1', '100000.01']])
  })
  test('Lohn mit SALA, sonst keine Zahlungsart', () => {
    expect(doc.PmtInf[0].PmtTpInf).toEqual({ SvcLvl: { Cd: 'SEPA' } })
    expect(doc.PmtInf[1].PmtTpInf.CtgyPurp).toEqual({ Cd: 'SALA' })
  })
  test('Strukturierte Adresse, Zeichensatz, Kennungen, fehlende BIC', () => {
    const [first, second] = doc.PmtInf[0].CdtTrfTxInf
    expect(first.Cdtr.PstlAdr).toEqual({ StrtNm: 'Straße der Muster', BldgNb: '9a', PstCd: '00003', TwnNm: 'Übungsdorf', Ctry: 'DE' })
    expect(first.RmtInf.Ustrd).toBe('W-88120 abzgl. 3 % Skonto - danke')
    expect(first.CdtrAgt).toBeUndefined()
    expect(second.Cdtr.Nm).toBe("Erika 'E.' Mustermann & Söhne")
    expect(second.PmtId.EndToEndId).toBe('AeB/2026/7')
    expect(second.Amt.InstdAmt).toBe('0.05')
    expect(second.RmtInf).toBeUndefined()
    expect(doc.PmtInf[0].DbtrAgt.FinInstnId.Othr.Id).toBe('NOTPROVIDED')
  })
})

test('pain.008.001.08: Gläubiger-ID, Mandat, Art und Folge', () => {
  const doc = parser.parse(directDebits(file)).Document.CstmrDrctDbtInitn
  expect(doc.PmtInf[0].PmtTpInf).toEqual({ SvcLvl: { Cd: 'SEPA' }, LclInstrm: { Cd: 'CORE' }, SeqTp: 'RCUR' })
  expect(doc.PmtInf[1].PmtTpInf.SeqTp).toBe('OOFF')
  expect(doc.PmtInf[0].CdtrSchmeId.Id.PrvtId.Othr).toEqual({ Id: 'DE98ZZZ09999999999', SchmeNm: { Prtry: 'SEPA' } })
  expect(doc.PmtInf[0].DrctDbtTxInf[0].DrctDbtTx.MndtRltdInf).toEqual({ MndtId: 'MANDAT-1', DtOfSgntr: '2026-01-15' })
  expect(doc.PmtInf[0].DrctDbtTxInf[0].InstdAmt).toBe('2308.60')
})

test('Texte und Kennungen', () => {
  expect(sepaText('Čapek\nRe. 1_2; 5 €', 140)).toBe('Capek Re. 1,2, 5 EUR')
  expect(sepaId('///')).toBe('NOTPROVIDED')
  expect(sepaId('x'.repeat(50))).toHaveLength(35)
  expect(splitStreet('Straße des 17. Juni 135')).toEqual({ street: 'Straße des 17. Juni', number: '135' })
  expect(splitStreet('Am Markt')).toEqual({ street: 'Am Markt', number: null })
})

test('GiroCode nach EPC069-12', () => {
  expect(giroCode({ name: 'Rotes Kreuz', iban: 'DE17999999990000010002', bic: 'TESTDEFFXXX', amount: 100, text: 'Spende' })).toBe('BCD\n002\n1\nSCT\nTESTDEFFXXX\nRotes Kreuz\nDE17999999990000010002\nEUR1.00\n\n\nSpende')
})

/** The schemas of the Deutsche Kreditwirtschaft may not be passed on. SEPA_XSD names a folder with DK-TVS_SEPA_GBIC_5 from ebics.de. */
const schemas = process.env.SEPA_XSD
describe.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen die Schemas der DK (GBIC_5)', () => {
  test.each([['pain.001.001.09', creditTransfers], ['pain.008.001.08', directDebits]] as const)('%s', (message, build) => {
    const path = join(mkdtempSync(join(tmpdir(), 'sepa-')), 'file.xml')
    writeFileSync(path, build(file))
    const run = Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, `${message}_GBIC_5.xsd`), path])
    expect(run.stderr.toString()).toContain('validates')
  })
})
