import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseCamt } from '../../src/core/bank/camt.ts'
import { guessMapping, parseCsv, readCsv } from '../../src/core/bank/csv.ts'
import { bankOf, germanIban, ibanProblem } from '../../src/core/bank/iban.ts'
import { parseMt940 } from '../../src/core/bank/mt940.ts'
import { lineSum } from '../../src/core/bank/statement.ts'
import { addBankDays, bankDay, isBankDay } from '../../src/core/bank/target.ts'

const sample = (name: string) => readFileSync(`${import.meta.dir}/../../src/data/formats/samples/${name}`, 'utf8')

describe('CAMT.053 und MT940 mit denselben Umsätzen', () => {
  const [camt] = parseCamt(sample('camt.053.001.08.xml'))
  const [mt] = parseMt940(sample('mt940.sta'))

  test('Salden, Nummer und Summe', () => {
    for (const s of [camt!, mt!]) {
      expect([s.number, s.opening, s.closing, s.currency, s.lines.length]).toEqual(['219', 1_000_000, 680_970, 'EUR', 5])
      expect(s.opening! + lineSum(s.lines)).toBe(s.closing!)
    }
    expect(camt!.iban).toBe('DE59999999990000001001')
    expect(mt!.iban).toBe('DE59999999990000001001')
  })

  test('Zahler, IBAN, Referenzen und Verwendungszweck', () => {
    for (const s of [camt!, mt!]) {
      expect(s.lines[0]).toMatchObject({ date: '2026-11-16', valueDate: '2026-11-16', amount: 116_620, name: 'Musterbau Nordlicht GmbH', iban: 'DE44999999990000010001', endToEndId: 'NL-2026-0815', code: '166', text: 'RE-2026-1101 abzgl. 2 % Skonto', bankRef: '2026111600000001' })
      expect(s.lines[2]).toMatchObject({ amount: -150_000, name: 'Muster Immobilien KG', mandateRef: 'M-0042', creditorId: 'DE14ZZZ00000009999', text: 'Miete November 2026 Halle 3' })
    }
  })

  test('Sammler und Rücklastschrift mit Entgelt', () => {
    expect(camt!.lines[1]).toMatchObject({ amount: -230_860, batchId: 'OK-20261113-1-1' })
    expect(mt!.lines[1]).toMatchObject({ amount: -230_860, batchId: 'OK-20261113-1' })
    for (const s of [camt!, mt!]) expect(s.lines[3]).toMatchObject({ amount: -53_800, fee: 300, returned: true, name: 'Erika Mustermann', endToEndId: 'RE-2026-1102' })
  })
})

test('CAMT Version 02: Namen ohne Pty, BIC statt BICFI, vorgemerkte Umsätze bleiben draußen', () => {
  const entry = (status: string, amount: string) => `<Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>${status}</Sts><BookgDt><Dt>2026-03-02</Dt></BookgDt><ValDt><Dt>2026-03-03</Dt></ValDt>
    <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Meier &amp; Söhne</Nm></Dbtr><DbtrAcct><Id><IBAN>DE44999999990000010001</IBAN></Id></DbtrAcct></RltdPties><RltdAgts><DbtrAgt><FinInstnId><BIC>TESTDEFFXXX</BIC></FinInstnId></DbtrAgt></RltdAgts><RmtInf><Ustrd>Rechnung 17</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`
  const [s] = parseCamt(`<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02"><BkToCstmrAcctRpt><Rpt><Acct><Id><IBAN>DE59999999990000001001</IBAN></Id></Acct>${entry('BOOK', '12.50')}${entry('PDNG', '99.00')}</Rpt></BkToCstmrAcctRpt></Document>`)
  expect(s).toMatchObject({ format: 'camt.052', pending: 1, opening: null })
  expect(s!.lines).toHaveLength(1)
  expect(s!.lines[0]).toMatchObject({ amount: 1250, valueDate: '2026-03-03', name: 'Meier & Söhne', bic: 'TESTDEFFXXX', text: 'Rechnung 17' })
})

test('MT940: Buchungstag im alten Jahr, Seiten werden zusammengefügt, Konto als BLZ/Nummer', () => {
  const page = (n: string, open: string, move: string, close: string) => `:20:X\n:25:62250030/5550330\n:28C:1/${n}\n:60F:C260102EUR${open}\n${move}\n:62F:C260102EUR${close}\n-\n`
  const list = parseMt940(page('1', '100,00', ':61:2601021231D25,00NMSCNONREF\n:86:Kartenzahlung', '75,00') + page('2', '75,00', ':61:2601020102RD5,NMSCNONREF', '80,00'))
  expect(list).toHaveLength(1)
  expect(list[0]!.iban).toBe(germanIban('62250030', '5550330'))
  expect(list[0]!.lines.map((l) => [l.date, l.amount])).toEqual([['2025-12-31', -2500], ['2026-01-02', 500]])
  expect(list[0]).toMatchObject({ opening: 10_000, closing: 8_000 })
})

describe('CSV', () => {
  test('Sparkasse', () => {
    const table = readCsv('"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"\n"DE1";"30.11.26";"30.11.26";"LASTSCHRIFT";"Miete ""Halle"" 3";"DE14ZZZ1";"M-1";"NOTPROVIDED";"Muster KG";"DE84999999990000070003";"X";"-1.500,00";"EUR";"Umsatz gebucht"\n')
    const { mapping, preset } = guessMapping(table)
    expect(preset).toBe('Sparkasse (CSV-CAMT)')
    expect(parseCsv(table, mapping!).lines[0]).toMatchObject({ date: '2026-11-30', amount: -150_000, name: 'Muster KG', text: 'Miete "Halle" 3', endToEndId: null, mandateRef: 'M-1', type: 'LASTSCHRIFT' })
  })

  test('DKB mit Vorspann, Zahler und Empfänger getrennt, Vorgemerktes bleibt draußen', () => {
    const table = readCsv('"Girokonto";"DE02"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)"\n"02.12.26";"";"Vorgemerkt";"Ich";"Laden";"x";"Ausgang";"DE1";"-1,00"\n"01.12.26";"01.12.26";"Gebucht";"Ich";"Laden";"Einkauf";"Ausgang";"DE84999999990000070003";"-12,34"\n"01.12.26";"01.12.26";"Gebucht";"Kundin";"Ich";"Danke";"Eingang";"DE1";"1.000"\n')
    const s = parseCsv(table, guessMapping(table).mapping!)
    expect(s.pending).toBe(1)
    expect(s.lines.map((l) => [l.name, l.amount])).toEqual([['Laden', -1234], ['Kundin', 100_000]])
  })

  test('ING: Saldospalte ergibt Anfangs- und Endbestand, neueste Zeile oben', () => {
    const table = readCsv('Umsatzanzeige;Datei erstellt am\n\nBuchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung\n03.12.2026;03.12.2026;A;Lastschrift;z;70,00;EUR;-30,00;EUR\n02.12.2026;02.12.2026;B;Gutschrift;y;100,00;EUR;50,00;EUR\n')
    const { mapping, preset } = guessMapping(table)
    expect(preset).toBe('ING')
    expect(parseCsv(table, mapping!)).toMatchObject({ opening: 5000, closing: 7000, from: '2026-12-02', to: '2026-12-03' })
  })

  test('PayPal: Netto mit Gebühr, Memozeilen bleiben draußen', () => {
    const table = readCsv('"Datum","Uhrzeit","Zeitzone","Name","Typ","Status","Währung","Brutto","Gebühr","Netto","Transaktionscode","Betreff","Rechnungsnummer","Auswirkung auf Guthaben","Guthaben"\n"05.12.2026","10:00:00","CET","Eva Kunz","Zahlung","Abgeschlossen","EUR","119,00","-3,31","115,69","8XY","","2026-77","Haben","115,69"\n"05.12.2026","10:00:01","CET","Eva Kunz","Bestellung","Abgeschlossen","EUR","119,00","0,00","119,00","9XY","","","Memo","115,69"\n')
    const { mapping, preset } = guessMapping(table)
    expect(preset).toBe('PayPal')
    const s = parseCsv(table, mapping!)
    expect(s.lines).toHaveLength(1)
    expect(s.lines[0]).toMatchObject({ amount: 11_569, fee: 331, name: 'Eva Kunz', bankRef: '8XY', text: '2026-77' })
  })

  test('Stripe: Punkt als Dezimalzeichen, Datum mit Uhrzeit', () => {
    const table = readCsv('id,Type,Source,Amount,Fee,Net,Currency,Created (UTC),Available On (UTC),Description\ntxn_1,charge,ch_1,"1,190.00",17.50,"1,172.50",eur,2026-12-01 09:12,2026-12-04 00:00,Rechnung 2026-9\n')
    expect(parseCsv(table, guessMapping(table).mapping!).lines[0]).toMatchObject({ date: '2026-12-01', valueDate: '2026-12-04', amount: 117_250, fee: 1750, text: 'Rechnung 2026-9' })
  })

  test('Unbekannte Spalten: keine Zuordnung, aber die Tabelle', () => {
    const table = readCsv('Tag|x\nWann;Wieviel;Wozu\n1.1.26;5,00;Test\n')
    expect(table.header).toEqual(['Wann', 'Wieviel', 'Wozu'])
    expect(guessMapping(table).mapping).toBeNull()
    expect(parseCsv(table, { date: 'Wann', amount: 'Wieviel', text: ['Wozu'], dateFormat: 'dmy', decimal: ',' }).lines[0]).toMatchObject({ date: '2026-01-01', amount: 500 })
  })
})

test('IBAN: Prüfziffer, Bank aus der Bankleitzahl', () => {
  expect(ibanProblem('DE89 3704 0044 0532 0130 00')).toBeNull()
  expect(bankOf('DE89370400440532013000')?.bic).toStartWith('COBADE')
  expect(ibanProblem('DE88370400440532013000')).toContain('stimmt nicht')
  expect(ibanProblem('SA0380000000608010167519')).toContain('SEPA')
  expect(germanIban('37040044', '532013000')).toBe('DE89370400440532013000')
})

test('TARGET-Tage der EZB: Karfreitag, Ostermontag, 1. Mai, 25. und 26. Dezember, 1. Januar', () => {
  for (const day of ['2026-04-03', '2026-04-06', '2026-05-01', '2026-12-25', '2026-12-26', '2027-01-01', '2026-12-27']) expect(isBankDay(day)).toBeFalse()
  for (const day of ['2026-12-24', '2026-12-31', '2026-05-14', '2026-10-05']) expect(isBankDay(day)).toBeTrue()
  expect(bankDay('2026-04-03')).toBe('2026-04-07')
  expect(addBankDays('2026-12-24', 1)).toBe('2026-12-28')
})
