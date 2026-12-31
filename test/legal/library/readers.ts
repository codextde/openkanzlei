/** The readers of strangers' files outside the library, for patterns.ts: each gets the text at the place where its patterns look. */
import { zipSync } from 'fflate'
import { createMasker } from '../../../src/core/assistant/mask.ts'
import { parseCamt } from '../../../src/core/bank/camt.ts'
import * as bankCsv from '../../../src/core/bank/csv.ts'
import { parseMt940 } from '../../../src/core/bank/mt940.ts'
import { parseStatusReport } from '../../../src/core/bank/statusReport.ts'
import { openDfka } from '../../../src/core/cash/dfka.ts'
import * as till from '../../../src/core/cash/table.ts'
import { readTse } from '../../../src/core/cash/tse/archive.ts'
import { readCertificates as readTseCertificates } from '../../../src/core/cash/tse/certificate.ts'
import { itemsOf, readProcessData } from '../../../src/core/cash/tse/check.ts'
import { readLog } from '../../../src/core/cash/tse/log.ts'
import { readRevocations } from '../../../src/core/cash/tse/revocation.ts'
import { writeTar } from '../../../src/core/cash/tse/write.ts'
import { parseEInvoice } from '../../../src/core/einvoice/parse.ts'
import { validate } from '../../../src/core/einvoice/validate.ts'
import { readResult, readServerAnswer } from '../../../src/core/elster/answer.ts'
import { mentions, readNotice } from '../../../src/core/elster/notice.ts'
import { readNoticeLines } from '../../../src/core/elster/noticeLines.ts'
import { amountFields, readable } from '../../../src/core/elster/readable.ts'
import { csvAccounts, csvDocuments, csvPartners, fileFinder } from '../../../src/core/exchange/csvMaster.ts'
import { csvBalances, csvBookings, readSheet } from '../../../src/core/exchange/csvTable.ts'
import { readBooking } from '../../../src/core/exchange/datevBookings.ts'
import { readDatev } from '../../../src/core/exchange/datevFile.ts'
import { readIndex, readTable } from '../../../src/core/exchange/gdpduRead.ts'
import { guessBalances, guessBookings, guessPartners } from '../../../src/core/exchange/tableWords.ts'
import { guessSeparator, readCsv } from '../../../src/core/exchange/text.ts'
import { readMembers } from '../../../src/core/industry/nonprofit/memberFile.ts'
import { readSettlements } from '../../../src/core/industry/retail/read.ts'
import { readChart } from '../../../src/core/ledger/chartTable.ts'
import { readMovements, readPeople } from '../../../src/core/payroll/imports.ts'
import { readGrid } from '../../../src/core/payroll/tariffPaste.ts'
import { readAnswer as readCourtAnswer } from '../../../src/core/public/centralCourt.ts'
import { readRequests } from '../../../src/core/public/enforcement.ts'
import { readFrame } from '../../../src/core/public/frameTables.ts'
import { findReferences } from '../../../src/core/public/reference.ts'
import { parseComparison } from '../../../src/core/reports/comparison.ts'
import { readCertificates } from '../../../src/core/tax/certificates.ts'
import { readAccount } from '../../../src/core/tax/notices/account.ts'
import { paperOf } from '../../../src/core/tax/notices/paper.ts'
import { periodIn, rowsOf, taxIn } from '../../../src/core/tax/notices/rows.ts'
import { readTrade } from '../../../src/core/tax/notices/trade.ts'
import { readTradeData, tradeDataIn } from '../../../src/core/tax/notices/tradeData.ts'
import { readMunicipalRates } from '../../../src/core/tax/property/municipal.ts'
import { readSellers } from '../../../src/core/tax/reliefs/platform.ts'
import { readWorkbook } from '../../../src/core/xlsxRead.ts'
import { readLifeTable } from '../../../src/server/modules/assets/lifeTables.ts'
import { readAnswer as readBankAnswer, readBankKeys } from '../../../src/server/modules/bank/ebics/protocol.ts'
import { addressesIn, mailHead, parseMail, typeOf } from '../../../src/server/modules/documents/mime.ts'
import { parseMsg } from '../../../src/server/modules/documents/msg.ts'
import { readText } from '../../../src/server/modules/documents/read/heuristics.ts'
import { lookThrough } from '../../../src/server/modules/exchange/look.ts'
import { parseCsv, readImport } from '../../../src/server/modules/invoicing/import.ts'
import { places } from '../../../src/server/modules/ledger/accounts.ts'
import { standardChart } from '../../../src/server/modules/ledger/chart.ts'
import { readAssessmentText } from '../../../src/server/modules/taxes/readAssessment.ts'

type Reader = (s: string) => unknown
const bytes = (s: string) => new TextEncoder().encode(s)
const chart = standardChart('skr04')
/** A text as the pages of a PDF have it, 90 characters to a line. */
const page = (s: string) => ({ pages: [{ width: 595, height: 842, items: (s.match(/[^\n]{1,90}/g) ?? []).map((text, i) => ({ text, x: 40, y: 10 + i * 12, w: 500, h: 10, sure: 1 })) }], count: 1, attachments: [], ocr: false })
const self = { name: 'Muster GmbH', vatId: 'DE136695976', taxNumber: null, iban: null } as unknown as Parameters<typeof readText>[1]['self']
/** A table under this heading: the text as one cell of each column, as lines of its own, and as the heading. */
const table = (name: string, head: string, read: Reader, between = ';'): Record<string, Reader> => ({
  [name]: read,
  [`${name}, cell`]: (s) => read(`${head}\n${head.split(between).map(() => s.replaceAll('\n', ' ').replaceAll('"', "'").replaceAll(between, ' ').slice(0, 200_000 / head.split(between).length)).join(between)}\n`),
  [`${name}, lines`]: (s) => read(`${head}\n${s.replace(/(.{40})/g, '$1\n')}`),
  [`${name}, heading`]: (s) => read(`${head}${between}${s}\n${'1;2;3\n'.repeat(1000)}`),
})
const xml = (name: string, read: Reader, around: (s: string) => string): Record<string, Reader> => ({ [name]: read, [`${name}, inside`]: (s) => read(around(s)) })
const sheet = (s: string) => ({ 'xl/workbook.xml': bytes(`<workbook><sheets><sheet name="a" r:id="r1"/></sheets></workbook>`), 'xl/_rels/workbook.xml.rels': bytes('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'), 'xl/worksheets/sheet1.xml': bytes(s) })
const rows = (s: string) => readCsv(s, guessSeparator(s))
const gdpdu = (columns: string) => `<DataSet><Media><Name>a</Name><Table><URL>a.csv</URL><Name>a</Name>${columns}</Table></Media></DataSet>`
const column = '<VariableLength><VariableColumn><Name>Konto</Name><Numeric/></VariableColumn><VariableColumn><Name>Datum</Name><Date><Format>DD.MM.YYYY</Format></Date></VariableColumn></VariableLength>'
const described = readIndex(bytes(gdpdu(column))).tables[0]!
const extf = `"EXTF";700;21;"Buchungsstapel";13;20260101120000000;;"";"";"";1;1;20260101;4;20260101;20261231;"";"";1;0;0;"EUR";;"";;;"04";;;"";""\n${'Feld;'.repeat(20)}\n`

export const readers: Record<string, Reader> = {
  // Letters of the tax office and of courts, out of PDFs
  rowsOf, taxIn, periodIn, readAccount, paperOf, readTrade, readNotice, 'mentions, a month': (s) => mentions(s, '2026-01'), readCertificates, readAssessmentText,
  ...Object.fromEntries((['UStVA', 'USt', 'LStA'] as const).map((type) => [`readNoticeLines, ${type}`, (s: string) => readNoticeLines(s, type, amountFields(type, type === 'USt' ? '2025' : '2026'))])),
  'tradeDataIn': (s) => tradeDataIn([{ name: 'a.xml', bytes: bytes(s) }]), readTradeData, ...xml('readCourtAnswer', readCourtAnswer, (s) => `<nachricht><nachrichtenkopf>${s}</nachrichtenkopf></nachricht>`),
  readResult, readServerAnswer, 'readable': (s) => readable('UStVA', '2026', s),
  'readText': (s) => readText(page(`Rechnung Nr. 1\n${s}\nGesamtbetrag 119,00`), { self, partners: [] }),
  // Tills
  'TSE, certificates': (s) => readTseCertificates(bytes(s)), 'TSE, revocations': (s) => readRevocations(bytes(s)), 'TSE, log': (s) => readLog(bytes(s)), 'TSE, items': (s) => itemsOf('Bestellung-V1', s), 'TSE, positions': (s) => itemsOf('Positionen-V2', s), 'TSE, process data': (s) => readProcessData(s, 'Kassenbeleg-V1'), 'TSE, sale': (s) => readProcessData(`Beleg^${s}`, 'Kassenbeleg-V1'),
  'readTse, info': (s) => readTse(writeTar([{ name: 'info.csv', bytes: bytes(s) }])), 'readTse, names': (s) => readTse(writeTar([{ name: `Unixt_1_Sig-1_${s.slice(0, 80)}.log`, bytes: bytes(s) }])),
  ...xml('DSFinV-K, description', till.readIndex, (s) => `<Table><URL>${s}</URL><Name>${s}</Name></Table>`), 'DSFinV-K, table': (s) => [...till.readTable(bytes(s), undefined, ['Z_NR'])], 'DSFinV-K, rows': (s) => [...till.readTable(bytes(`Z_NR;A\n${s}`), undefined, ['Z_NR'])], 'openDfka': (s) => openDfka([() => bytes(s)]), 'openDfka, text': (s) => openDfka([() => bytes(JSON.stringify({ cash_point_closing: s }))]),
  // Banks
  ...xml('parseCamt', parseCamt, (s) => `<Document><BkToCstmrStmt><Stmt><Ntry>${s}</Ntry></Stmt></BkToCstmrStmt></Document>`), parseMt940, 'parseMt940, text': (s) => parseMt940(`:20:1\n:25:10020030/1234\n:28C:1/1\n:60F:C260101EUR0,00\n:61:2601010101C1,00NTRF\n:86:${s}\n:62F:C260101EUR1,00\n-`),
  ...table('bank CSV', 'Buchungstag;Valuta;Betrag;Verwendungszweck;IBAN;Name', (s) => { const t = bankCsv.readCsv(s); const { mapping } = bankCsv.guessMapping(t); return mapping && bankCsv.parseCsv(t, mapping) }), findReferences,
  ...xml('parseStatusReport', parseStatusReport, (s) => `<Document><CstmrPmtStsRpt><OrgnlPmtInfAndSts><TxInfAndSts>${s}</TxInfAndSts></OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`),
  'EBICS, answer': (s) => readBankAnswer(s, null), 'EBICS, answer, inside': (s) => readBankAnswer(`<ebicsResponse><header>${s}</header></ebicsResponse>`, null), 'EBICS, keys': readBankKeys,
  // Lists and tables
  'xlsx, sheet': (s) => readWorkbook(zipSync(sheet(s))), 'xlsx, rows': (s) => readWorkbook(zipSync(sheet(`<sheetData><row>${s}</row></sheetData>`))), 'xlsx, cell': (s) => readWorkbook(zipSync(sheet(`<row><c r="A1" t="inlineStr"><is>${s}</is></c></row>`))), 'xlsx, many cells': (s) => readWorkbook(zipSync(sheet(`<row>${`<c r="A1"><v>${s.slice(0, 20)}</v></c>`.repeat(5000)}</row>`))),
  'xlsx, strings': (s) => readWorkbook(zipSync({ ...sheet('<row><c t="s"><v>0</v></c></row>'), 'xl/sharedStrings.xml': bytes(`<si>${s}</si>${s}`) })), 'xlsx, workbook': (s) => readWorkbook(zipSync({ ...sheet('<row></row>'), 'xl/workbook.xml': bytes(`<sheets>${s}`), 'xl/_rels/workbook.xml.rels': bytes(s) })),
  guessSeparator, 'splitCsv': (s) => bankCsv.splitCsv(s, ';'), parseCsv, 'readImport': (s) => readImport('customers', bytes(`Name;Ort\n${s}`)),
  ...table('municipal rates', 'AGS;Gemeinde;Hebesatz Grundsteuer A;Hebesatz Grundsteuer B', (s) => readMunicipalRates(rows(s))), 'municipal rates, headings': (s) => readMunicipalRates(rows(`Hebesatz Grundsteuer B;${s}\n05111000;Ort;400;500\n`)), 'municipal rates, lines': (s) => readMunicipalRates(rows(`Hebesatz Grundsteuer B${';'.repeat(9000)}\n${'x\n'.repeat(9000)}05111000;Ort;400\n${s}`)),
  ...table('sellers', 'Anbieternummer;Name;Tätigkeit;Land;Geburtsdatum;Vergütung 1. Quartal', (s) => readSellers(rows(s))), ...table('frame', 'Konto;Bezeichnung;Merkmal', (s) => readFrame([{ name: '', rows: rows(s) }])), ...table('frame, keys', 'Schlüssel;Bedeutung;Wert', (s) => readFrame([{ name: '', rows: rows(s) }])),
  ...table('chart', 'Konto;Bezeichnung;Wie Konto;Steuer;Art', (s) => readChart(rows(s), chart, places)), ...table('requests', 'Gläubiger;Aktenzeichen;Schuldner;Straße;PLZ;Ort;Betrag', readRequests), ...table('members', 'Mitgliedsnummer;Name;Vorname;Eintritt;Beitrag', readMembers), ...table('people', 'Personalnummer;Nachname;Vorname;Eintritt;IBAN;Wochenstunden;Geburtsdatum;KV-Brutto 2025', (s) => readPeople(s, [{ id: '1', name: 'AOK' }])),
  ...table('movements', 'Personalnummer;Lohnart;Menge;Betrag', (s) => readMovements(s, '2026-01')), 'movements, LODAS': (s) => readMovements(`[Allgemein]\n[Satzbeschreibung]\n1;u_lod_bwd_buchung_standard;pnr#bwd;la_eigene#bwd\n[Bewegungsdaten]\n${s}`, '2026-01'), 'movements, times': (s) => readMovements(`1;1;01/2026\n${s}`, '2026-01'),
  ...table('Amazon', 'settlement-id\tsettlement-start-date\tsettlement-end-date\tdeposit-date\ttotal-amount\tcurrency\ttransaction-type\torder-id\tmarketplace-name\tamount-type\tamount-description\tamount\tposted-date', readSettlements, '\t'), ...table('PayPal', 'Datum,Uhrzeit,Zeitzone,Name,Typ,Status,Währung,Brutto,Gebühr,Netto,Transaktionscode', readSettlements, ','),
  'PayPal, kind': (s) => readSettlements(`Datum,Uhrzeit,Zeitzone,Name,Typ,Status,Währung,Brutto,Gebühr,Netto,Transaktionscode\n01.01.2026,,,,"${s.replaceAll('"', '')}",Abgeschlossen,EUR,"1,00",0,"1,00",A`), 'eBay, kind': (s) => readSettlements(`Payout ID;Net amount;Gross transaction amount;Type;Description;Transaction creation date;Payout date\n1;1.00;1.00;"${s.replaceAll('"', '')}";"${s.replaceAll('"', '')}";1 Jan 2026;2 Jan 2026`),
  'Amazon, kind': (s) => readSettlements(`settlement-id\tsettlement-start-date\tsettlement-end-date\tdeposit-date\ttotal-amount\tcurrency\ttransaction-type\torder-id\tmarketplace-name\tamount-type\tamount-description\tamount\tposted-date\n1\t2026-01-01\t2026-01-14\t2026-01-16\t1.00\tEUR\n1\t\t\t\t\t\tOrder\t1\tAmazon.de\tx\tFBA${s.replace(/["\t\n]/g, ' ')}\t1.00\t2026-01-02`),
  readGrid, readLifeTable, parseComparison,
  // The books of another program
  ...table('sheet', 'Datum;Betrag;Konto;Gegenkonto;Buchungstext;Saldo;Name', (s) => { const t = readSheet(s); return t && [csvBookings(t, guessBookings(t.header), { keys: {}, own: false }), csvBalances(t, guessBalances(t.header)), csvPartners(t, guessPartners(t.header)), csvAccounts(t, { account: 0, name: 1 }), csvDocuments(t, { file: 0, amount: 1, date: 2 })] }),
  'readDatev': (s) => readDatev(bytes(s)), 'readDatev, rows': (s) => { const { header, rows } = readDatev(bytes(extf + s)); rows((cells, line) => void readBooking(cells, line, header)) }, 'readDatev, names': (s) => readDatev(bytes(`${extf.split('\n')[0]}\n${s}`)),
  ...xml('index.xml', (s) => readIndex(bytes(s)), (s) => gdpdu(`<Description>${s}</Description>${column}`)), 'index.xml, column': (s) => readIndex(bytes(gdpdu(`<VariableLength><VariableColumn><Name>${s}</Name></VariableColumn></VariableLength>`))), 'GDPdU table': (s) => readTable(described, bytes(s)), 'GDPdU, number': (s) => readTable(described, bytes(`${s.replace(/[;"\n]/g, '')};${s.replace(/[;"\n]/g, '')}`)),
  'fileFinder': (s) => fileFinder([s.slice(0, 65_000), 'a'])(s), 'lookThrough': (s) => lookThrough([{ name: 'a.csv', bytes: bytes(s) }]),
  // E-invoices, mail and files
  ...xml('parseEInvoice', parseEInvoice, (s) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>${s}</ID>${s}</Invoice>`), ...xml('validate', validate, (s) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>${s}</ID>${s}</Invoice>`),
  'parseMail': (s) => parseMail(bytes(s)), 'parseMail, subject': (s) => parseMail(bytes(`Subject: ${s}\nFrom: ${s}\n\nx`)), 'parseMail, type': (s) => parseMail(bytes(`Content-Type: multipart/mixed; ${s}\n\nx`)), 'parseMail, name': (s) => parseMail(bytes(`Content-Type: application/pdf; name="${s}"\nContent-Disposition: attachment; filename*0="${s}"\nContent-Transfer-Encoding: base64\n\n${s}`)), 'parseMail, quoted': (s) => parseMail(bytes(`Content-Type: text/html\nContent-Transfer-Encoding: quoted-printable\n\n${s}`)),
  'parseMail, parts': (s) => parseMail(bytes(`Content-Type: multipart/mixed; boundary="x"\n\n--x\n${s}\n--x--`)), 'parseMail, boundary': (s) => parseMail(bytes(`Content-Type: multipart/mixed; boundary="${s.slice(0, 5)}"\n\n${s}`)),
  'mailHead, addresses': (s) => mailHead(bytes(`From: ${s}\nTo: ${s}\nCc: "${s}\n\n`)), 'mailHead, the rest': (s) => mailHead(bytes(`Message-ID: ${s}\nSubject: ${s}\nDate: ${s}\nSensitivity: ${s}\n\n`)), addressesIn, 'hide, before a text goes to the assistant': (s) => createMasker([]).hide(s),
  'parseMsg': (s) => parseMsg(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...bytes(s)])), 'typeOf': (s) => typeOf('a.txt', bytes(s)), 'typeOf, name': (s) => typeOf(s, bytes('x')),
}
