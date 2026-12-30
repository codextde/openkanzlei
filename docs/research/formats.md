# File formats: DATEV, payroll, GDPdU, DSFinV-K, banks

How to read and write the exchange formats OpenKanzlei needs. As of 28 December 2026.

Read this first:

- **Nothing here was tested against a real DATEV program, a payroll program or a bank.** Files were checked against schemas, official sample files and other people's parsers. Section [What was checked](#what-was-checked) says which.
- Marks: **[2]** two independent sources agree. **[1]** one source. **[own]** our reading or suggestion. **[open]** not confirmed. A mark at a heading covers the section unless a line says otherwise.
- Field lists live in JSON, not here: [`datev.json`](../../src/data/formats/datev.json), [`lohn-ascii.json`](../../src/data/formats/lohn-ascii.json). Their notes are in German.
- Samples: [`src/data/formats/samples/`](../../src/data/formats/samples/). All companies, IBANs and tax numbers are invented. The bank code 99999999 does not exist; the check digits are valid.

| Section | Direction | Data |
|---|---|---|
| [1 DATEV-Format (EXTF)](#1-datev-format-extf) | read and write | `datev.json`, two samples |
| [2 Payroll movement data](#2-payroll-movement-data) | write | `lohn-ascii.json` |
| [3 DATEV XML-Schnittstelle online](#3-datev-xml-schnittstelle-online) | write | `samples/xml-online/` |
| [4 GoBD/GDPdU index.xml](#4-gobdgdpdu-indexxml) | read and write | `gdpdu-01-09-2004.dtd` |
| [5 DSFinV-K](#5-dsfinv-k) | read | `samples/dsfinvk/` |
| [6 CAMT](#6-camt-account-statements) | read | `samples/camt.053.001.08.xml` |
| [7 MT940](#7-mt940) | read | `samples/mt940.sta` |
| [8 SEPA payments](#8-sepa-payments-pain) | write | examples below |
| [9 EBICS](#9-ebics-30) | both | – |

## Where common assumptions are wrong

| Often assumed | What we found |
|---|---|
| Format category 66 is fixed assets | 66 is **Natural-Stapel** (quantities in farming, SKR14). No category number for fixed assets is published. |
| Structured addresses are mandatory in SEPA files since November 2026 | The deadline was **suspended in September 2026**, no new date is known. The current schema already refuses fully unstructured addresses, though. See [8.2](#82-addresses). |
| MT940 is a standard of the German banks | The Deutsche Kreditwirtschaft (DK) dropped it on 23 November 2025. Some banks still deliver it. |
| A reversal (Generalumkehr) repeats the original debit/credit flag | The flag is **swapped**, the amount stays positive. |
| UTF-8 is always fine for EXTF | Only with BOM, and not for DATEV's command line import. Write Windows-1252. |

## 1 DATEV-Format (EXTF)

Sources: DATEV developer portal, field tables of DATEV's own check program 2.2.3.0, the official sample files, `ledermann/datev` (MIT), `hupe1980/datev` (MIT or Apache-2.0). Column counts and order **[2]**. Where sources disagree, the field has a `conflict` text in `datev.json`.

### 1.1 Categories

| No. | Name | Version | Columns | Key fields |
|---|---|---|---|---|
| 16 | Debitoren/Kreditoren | 5 | 254 | 1 |
| 20 | Kontenbeschriftungen | 3 | 4 | 1 |
| 21 | Buchungsstapel | 13 | 125 | 1, 2, 7, 8, 10 |
| 44 | Textschlüssel | 2 | 6 | 1, 3 |
| 46 | Zahlungsbedingungen | 2 | 31 | 1 |
| 48 | Diverse Adressen | 2 | 191 | – |
| 65 | Wiederkehrende Buchungen | 4 | 101 | – |
| 66 | Natural-Stapel | 2 | 15 | – |

44 appears in the check program and an appendix only, so read it but do not write it. `versions` in the JSON gives the column count of older versions; for 21 these are 9 → 120, 10 → 121, 11 → 122, 12 → 124, 13 → 125. Take the count from header fields 3 and 5, never from the length of a line.

### 1.2 File rules

1. Line 1 is the header with 31 fields, line 2 the column names, data starts in line 3.
2. Separator `;`, line end CRLF, also after the last line.
3. Text fields are always quoted, even when empty. Numbers, amounts, accounts and dates never are. A quote inside text is doubled.
4. Decimal comma, no thousands separator. Two exceptions when reading: category 16 fields 108 and 127.
5. Write Windows-1252. Read in this order: UTF-8 with BOM, UTF-16 with BOM, UTF-8 if the whole file is valid, otherwise Windows-1252. Two official samples are UTF-8 without BOM.
6. No control characters or line breaks inside text.
7. At most 99,999 data rows for category 21. Split by month before you split by count.
8. File name `EXTF_*.csv`. The prefix matters for DATEV's batch import. When reading, trust the header, not the name.
9. Map columns by position. The column names in official samples differ between versions and are sometimes shifted.

`EXTF` in header field 1 marks files made by third parties, `DTVF` files made by DATEV. Write `EXTF`, read both.

### 1.3 Header

```
"EXTF";700;21;"Buchungsstapel";13;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;20261101;20261130;"Beispielstapel 11/2026";"";1;0;0;"EUR";;"";;;"03";;;"";""
```

| Field | Rule |
|---|---|
| 1–5 | `"EXTF"`, 700, category, name, version. Name and version must fit the category. |
| 6 | Time of creation as `JJJJMMTThhmmssfff`, 17 digits |
| 11, 12 | Beraternummer, Mandantennummer |
| 13 | First day of the fiscal year, `JJJJMMTT` |
| 14 | Length of general ledger accounts, 4 to 8. Customer and supplier accounts have **one digit more**. |
| 15, 16 | From and to date. Mandatory for 21, empty for master data. Both in the same fiscal year. |
| 21 | Festschreibung: 1 locked, 0 open. Always write it. |
| 22 | Currency, normally EUR |
| 27 | Chart of accounts, for example `"03"`. Older files write 3 without quotes. |

### 1.4 Dates

- Header: `JJJJMMTT`. Data: `TTMMJJJJ`. Belegdatum in category 21 (field 10): **`TTMM` without a year**.
- Choose the year so that the date lies between header fields 15 and 16. The portal derives it from field 13; for a fiscal year that differs from the calendar year this would be wrong **[own]**.
- Spreadsheets drop the leading zero. Read `211` as 02.11.
- Category 66 also uses `TTMM`, but the official sample has no period in the header. Use the fiscal year from field 13 **[own]**.

### 1.5 Buchungsstapel (21): traps

- **Umsatz (1)** is always positive and never 0. **S/H (2)** refers to Konto (7), not to Gegenkonto (8).
- **BU key (9)** is text with 1 to 4 digits. The portal's pattern demands 4, the official sample does not follow it. Never pad with zeros. Leave it empty on accounts with automatic tax **[own]**. Keys are in `src/data/taxkeys.json`.
- **Belegfeld 1 (11)** is what DATEV matches open items by. Write only letters, digits and `$ & % * + - /`, no spaces, umlauts, dots or commas. Use the identical value on invoice and payment.
- **Belegfeld 2 (12)**: write at most 12 characters, read up to 36. It may hold a due date as `TTMMJJ`. If field 117 (Fälligkeit) is set, field 12 must not carry one.
- **Skonto (13)** is a gross amount. Umsatz is what was paid. 1,166.20 paid plus 23.80 discount settle 1,190.00.
- **Foreign currency (3–6)**: Umsatz in foreign currency, rate as foreign units per euro, base amount in euro. Fill all or none. Rates below 1 are valid although the portal's pattern refuses them.
- **Beleglink (20)** holds a program code and a GUID in quotes. In the file that becomes `"BEDI ""7b0c7f2e-1111-4a6b-9c1d-000000000001"""`. The GUID can come from [section 3](#3-datev-xml-schnittstelle-online).
- **Pairs**: 17 (bank) and 105 (mandate) belong together, as do 115 (Leistungsdatum) and 116 (tax period).
- **Festschreibung (114)**: empty counts as **locked**. One row with 1 locks the whole batch. Write 0 or 1 in every row, matching header field 21.
- **Generalumkehr (118)**: write `"1"`, keep the amount positive, swap S and H against the original **[2]**. DATEV then posts a negative amount on the original side, so turnover figures stay clean. Files from before 2018 put a 2 in front of the BU key instead (23 for key 3).
- In optional number fields `0` and `0,00` mean empty. DATEV exports are full of them.
- Leave 102 and 103 empty; DATEV fills them.

How a dated correction must look is decided by the ledger, not by this format: a locked batch can only be reversed, never replaced.

### 1.6 Example rows

Two rows per category. Full files with 12 and 6 rows are in the samples folder.

**21 Buchungsstapel**: purchase with BU key 9, incoming payment with discount.

```
119,00;"H";"";;;"";70002;4930;"9";0511;"2026/3307";"";;"Büromaterial";;"";;;;"BEDI ""7b0c7f2e-1111-4a6b-9c1d-000000000004""";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"900";"";;"";;"";;;;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;;;"";;;;"";"";;"";;;;"";"";;"";;"";;"";"";;"";;0;;;;"";;"";"";;"";;
1166,20;"S";"";;;"";1200;10001;"";1611;"RE-2026-1101";"";23,80;"Zahlung abzüglich 2 % Skonto";;"";;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;"";;"";;;;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;;;"";;;;"";"";;"";;;;"";"";;"";;"";;"";"";;"";;0;;;;"";;"";"";;"";;
```

**16 Debitoren/Kreditoren**: customer 10001, supplier 70001.

```
10001;"Musterbau Nordlicht GmbH";"";"";"";"";"2";"Nordlicht";"DE";"999999999";"";"";"";"";"STR";"Beispielweg 1";"";"00001";"Musterstadt";"DE";"";"";"";"";"";;;;"";"";"";"";"buchhaltung@nordlicht.example";"";"";"";"";"";"";"";"";"";"";"DE";"DE44999999990000010001";"";"TESTDEFFXXX";"";"1";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"K-10001";"";1;"";"";"";;;"";;10;30;;;;;;;;;;;7;9;;;;;;;;;;;"";"";;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";;"MANDAT-10001";"";"";"";"";"";"";"";"";"";;;;;;;;;;;;;"";;;"";;"";;;;;
70001;"Großhandel Übungsgut KG";"";"";"";"";"2";"Übungsgut";"DE";"888888888";"";"";"";"";"STR";"Straße der Muster 9";"";"00003";"Übungsdorf";"DE";"";"";"";"";"";;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"DE";"DE41999999990000070001";"";"TESTDEFFXXX";"";"1";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"KD 4711";"";;"";"";"";;;"";;;;;14;3,00;;;30;;;;;;;;;;;;;;;;;"";"";;"8";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";;"";"";"";"";"";"";"";"";"";"";;;;;;;;;;;;;"";;;"";;"";;;;;
```

**20 Kontenbeschriftungen**: field 2 holds 40 characters, field 4 up to 300.

```
"EXTF";700;20;"Kontenbeschriftungen";3;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"03";;;"";""
8400;"Erlöse 19 % USt Handelswaren";"de-DE";""
4210;"Miete Lagerhalle 3";"de-DE";"Miete Lagerhalle 3, Übungsdorf, Vertrag M-0042"
```

**46 Zahlungsbedingungen**: discount rates have two implied decimals, `200` means 2.00 %. The official sample itself has a row that says 2.0 % but contains 2200. Type 1 counts days, type 2 uses days of the month.

```
"EXTF";700;46;"Zahlungsbedingungen";2;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"03";;;"";""
10;"14 Tage 2 %, 30 Tage netto";1;200;14;;;30;;;;;;;;;;;;;;;;;;;;;;"";
15;"10. des Folgemonats";2;;;;;;31;;;;;10;1;;;;;;;;;;;;;;;"";
```

**48 Diverse Adressen**: a company and a person.

```
"EXTF";700;48;"Diverse Adressen";2;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"03";;;"";""
"900001";19999;"";"Laufkunde Beispiel GbR";"";"Laufkunde";"";"";"";"2";"";"";"";"";"STR";"Beispielweg 7";"";"00001";"Musterstadt";"DE";"";"";"";"";;;;"";"";"";"";"";"";"";"";"";"";"";;;"";"";"";"";"post@laufkunde.example";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";""
"900002";79999;"Frau";"";"";"Mustermann";"Mustermann";"Erika";"";"1";"";"";"";"";"STR";"Probeallee 22";"";"00002";"Beispielhausen";"DE";"";"";"";"";;;;"";"";"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"DE";"DE17999999990000010002";"";"TESTDEFFXXX";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";;;"";"";"";"";"";"";;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";""
```

**65 Wiederkehrende Buchungen**: monthly without end, quarterly until a date. S/H refers to field 13. Field 1 says how the document number behaves: 1 stays the same, 2 gets two digits appended, 3 is counted by DATEV. For end type 2 (after a number of runs) no column for that number is published.

```
"EXTF";700;65;"Wiederkehrende Buchungen";4;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"03";;;"";""
2;"";1500,00;"S";;;"";"";1200;"MIETE";"";01012027;4210;;;"900";"";;;"Miete Lagerhalle 3";;"";;;;"";"";;"";;;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;"";;;;;;"MON";1;;;1;;1;"";;"";"";"";;;"";;"";;"";"";
1;"";119,00;"S";;;"";"9";70002;"WARTUNG-2027";"";15012027;4805;;;"";"";;;"Wartung vierteljährlich";;"";;;;"";"";;"";;;;;"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";"";;"";;;;;31122027;"MON";3;;;15;;3;"";;"";"";"";;;"";;"";;"";"";
```

**66 Natural-Stapel**: feed used for pigs, animals lost. The keys are invented, not the official SKR14 keys.

```
"EXTF";700;66;"Natural-Stapel";2;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"14";;;"";""
100;25;;450,00;"N-17";0311;310;"Futterweizen an Mastschweine";;"";;"";"";"";
310;27;2;;"N-18";0511;;"Verendet, Stall 2";;"";;"";"";"";
```

**44 Textschlüssel**, for reading. Keys and accounts invented.

```
"EXTF";700;44;"Textschlüssel";2;20261201090000000;;"OK";"OpenKanzlei";"";1001;1;20260101;4;;;"";"";;;;"";;"";;;"14";;;"";""
100;"Winterweizen";100;8000;3900;"de-DE"
310;"Mastschweine";310;;;"de-DE"
```

Master data notes: customers have account numbers starting with 1 to 6, suppliers 7 to 9. Category 16 field 7 decides which name fields count: `"1"` person (4, 5), `"2"` or empty company (2, 3), `"0"` not stated (6). Field 109 refers to a payment term from category 46.

## 2 Payroll movement data

Sources: LODAS interface manual, 95th edition, December 2026; description of the time-tracking interface of Lohn und Gehalt, 13 July 2022; both from the [DATEV help center](https://apps.datev.de/help-center/documents/1080789). Structure cross-checked with several open source exporters **[2]**; single fields **[1]**.

The two programs need different files. Ask for the program first.

### 2.1 LODAS

An INI-like text file, Windows-1252, CRLF. `[Allgemein]` names consultant and client, `[Satzbeschreibung]` declares which columns follow, `[Bewegungsdaten]` holds the rows.

```
[Allgemein]
Ziel=LODAS
Version_SST=1.0
BeraterNr=1001
MandantenNr=1

[Satzbeschreibung]
1;u_lod_bwd_buchung_standard;abrechnung_zeitraum#bwd;pnr#bwd;la_eigene#bwd;bs_nr#bwd;bs_wert_butab#bwd;kostenstelle#bwd;

[Bewegungsdaten]
1;01.01.2027;11;1000;1;151,50;"100";
1;01.01.2027;12;1300;2;250,00;"200";
```

- One client and one payroll month per file.
- `[Satzbeschreibung]` lines read: record number, table, fields. They end with the separator. Tables and fields are in the JSON (14 tables, 55 processing keys).
- **Import adds, it never replaces.** Importing twice doubles the pay. Offer an `[Entfernen]` section for corrections.
- Lengths such as "5.2" in the manual mean 5 digits **in total**, 2 of them decimals: at most 999,99. The JSON already gives digits before and after the comma.
- Text that is too long is cut on the right, numbers on the **left**. Check before writing and stop with an error.
- The month is a date with day 01.
- The manual names the comment setting in two ways. Do not write it; `*` is the default.

### 2.2 Lohn und Gehalt

A header line and rows with 12 fields, no quotes, no trailing separator.

```
1001;1;01/2027
11;4;U;1600;7,50;1,00;;;;100;;
11;5;1;1000;8,00;1,00;;;;100;;
12;;;1300;;;250,00;;;200;;Prämie
```

- Field 3 (Ausfallschlüssel) decides the mode. Filled: one row per calendar day with fields 1, 2, 3, value in 5 or 6, field 7 empty. Empty: monthly values with fields 1, 4, 7; fields 2, 5, 6 empty.
- Hours are decimal: 7,50 is 7 hours 30 minutes.
- Sick pay needs a row for every calendar day, weekends included.
- Corrections: monthly values as a difference, calendar months completely new.
- Rows with formal errors are dropped one by one and only show up in DATEV's log. Validate before writing.
- The user can change the layout in DATEV's import wizard. The layout above is DATEV's own pattern. Its INI template says 11 fields but lists 12.
- **[open]** The full list of Ausfallschlüssel (help document 9222265) and the standard pay types (9226266) were not read. The JSON has only the seven keys seen in the official sample.

## 3 DATEV XML-Schnittstelle online

Import of documents plus booking data into DATEV Unternehmen online. Sources: [developer portal](https://developer.datev.de/de/file-format/details/datev-xml-interface-online/), schemas as published in an open source repository (`ameax/datev-xml`). Structure **[2]**, size limits **[1]**.

### 3.1 The ZIP

- Exactly one `document.xml`, plus one XML per booking proposal, plus the PDFs or images. No folders, no nested ZIP.
- At most 465 MB, 100 MB recommended, 20 MB per file. File names in ASCII.
- UTF-8. Element order is strict. **Empty elements are rejected**, so leave them out.
- Amounts with a decimal **point** and dates in ISO form, unlike EXTF.
- Upload by DATEV Belegtransfer or through the online API. There is no export in this format.

| File | Namespace | Schema |
|---|---|---|
| `document.xml` | `http://xml.datev.de/bedi/tps/document/v06.0` | `Document_v060.xsd` |
| booking XML | `http://xml.datev.de/bedi/tps/ledger/v060` | `Belegverwaltung_online_ledger_import_v060.xsd` |

Both carry `version="6.0"`. Note the two spellings, `v06.0` and `v060`. The schemas belong to DATEV and are not in this repository.

### 3.2 Minimal valid example

`document.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<archive xmlns="http://xml.datev.de/bedi/tps/document/v06.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xml.datev.de/bedi/tps/document/v06.0 Document_v060.xsd" version="6.0" generatingSystem="OpenKanzlei">
  <header>
    <date>2026-12-01T09:00:00</date>
  </header>
  <content>
    <document guid="7b0c7f2e-1111-4a6b-9c1d-000000000001">
      <extension xsi:type="accountsReceivableLedger" datafile="RE-2026-1101.xml">
        <property value="2026-11" key="1"/>
        <property value="Rechnungsausgang" key="3"/>
      </extension>
      <extension xsi:type="File" name="RE-2026-1101.pdf"/>
    </document>
    <document guid="7b0c7f2e-1111-4a6b-9c1d-000000000003">
      <extension xsi:type="accountsPayableLedger" datafile="W-88120.xml">
        <property value="2026-11" key="1"/>
        <property value="Rechnungseingang" key="3"/>
      </extension>
      <extension xsi:type="File" name="W-88120.pdf"/>
    </document>
  </content>
</archive>
```

`RE-2026-1101.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<LedgerImport xmlns="http://xml.datev.de/bedi/tps/ledger/v060" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xml.datev.de/bedi/tps/ledger/v060 Belegverwaltung_online_ledger_import_v060.xsd" version="6.0" generator_info="OpenKanzlei" generating_system="OpenKanzlei" xml_data="Kopie nur zur Verbuchung berechtigt nicht zum Vorsteuerabzug">
  <consolidate consolidatedAmount="1190.00" consolidatedDate="2026-11-02" consolidatedInvoiceId="RE-2026-1101" consolidatedCurrencyCode="EUR">
    <accountsReceivableLedger>
      <date>2026-11-02</date>
      <amount>1190.00</amount>
      <accountNo>8400</accountNo>
      <tax>19.00</tax>
      <information>Warenlieferung Oktober</information>
      <currencyCode>EUR</currencyCode>
      <invoiceId>RE-2026-1101</invoiceId>
      <bookingText>Warenlieferung Oktober</bookingText>
      <dueDate>2026-12-02</dueDate>
      <bpAccountNo>10001</bpAccountNo>
      <deliveryDate>2026-10-30</deliveryDate>
      <customerName>Musterbau Nordlicht GmbH</customerName>
      <customerCity>Musterstadt</customerCity>
    </accountsReceivableLedger>
  </consolidate>
</LedgerImport>
```

### 3.3 Rules

- 1 to 5,000 `<document>` per ZIP, 1 to 50 `<extension>` per document. Exactly one extension should carry the booking data, the others are files **[own]**.
- Types: `accountsPayableLedger`, `accountsReceivableLedger`, `cashLedger` with `datafile`; `File` with `name`.
- `property key="1"` is the month `JJJJ-MM`, `key="3"` the folder or cash book name, `key="2"` a cash account. For `cashLedger` only 2 and 3 are allowed, not 1.
- `guid` on `<document>` is optional. Set it: the same GUID goes into Beleglink (`BEDI`) of the EXTF batch and ties booking and document together.
- `<consolidate>` groups the lines of one invoice. Its amount must equal the sum of the lines. One line per tax rate and account.
- The attribute `xml_data` has a fixed legal text. Copy it exactly from the example.
- Order in a payable or receivable line: `date`, `amount`, `discountAmount`, `accountNo`, `buCode`, `costAmount`, `costCategoryId`, `costCategoryId2`, `tax`, `information`, `currencyCode`, `invoiceId`, `bookingText`, `typeOfReceivable`, `ownVatId`, `shipFromCountry`, `partyId`, `paidAt`, `internalInvoiceId`, `vatId`, `shipToCountry`, `exchangeRate`, `bankCode`, `bankAccount`, `bankCountry`, `iban`, `swiftCode`, `accountName`, `paymentConditionsId`, `paymentOrder`, `discountPercentage`, `discountPaymentDate`, `discountAmount2`, `discountPercentage2`, `discountPaymentDate2`, `dueDate`, `bpAccountNo`, `deliveryDate`, `orderId`, then `supplierName` and `supplierCity`, or `customerName` and `customerCity`.
- `bookingText` holds 30 characters, half of EXTF.
- The older detailed format of type `Invoice` still works but is no longer documented. Do not build on it.

## 4 GoBD/GDPdU index.xml

The description standard for data handed to a tax auditor (Z3 access). A folder with CSV files, one `index.xml` and the DTD. Source: the DTD itself **[1]**, cross-checked with the official DSFinV-K package, which ships the same DTD **[2]**. Our copy is byte-identical (SHA-256 `af3d4c5a19e991f2d8c53995bc708680bbd7ff9326fde539c55b7e2c63f848a2`).

### 4.1 Minimal valid example

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">
<DataSet>
  <Version>1.0</Version>
  <DataSupplier>
    <Name>Beispiel Handel GmbH</Name>
    <Location>Musterstadt</Location>
    <Comment>Datenträgerüberlassung nach § 147 Abs. 6 AO</Comment>
  </DataSupplier>
  <Media>
    <Name>Export 2026</Name>
    <Table>
      <URL>buchungen.csv</URL>
      <Name>Buchungsjournal</Name>
      <Description>Alle Buchungen des Wirtschaftsjahres 2026</Description>
      <Validity>
        <Range><From>01.01.2026</From><To>31.12.2026</To></Range>
        <Format>DD.MM.YYYY</Format>
      </Validity>
      <UTF8/>
      <DecimalSymbol>,</DecimalSymbol>
      <DigitGroupingSymbol>.</DigitGroupingSymbol>
      <Range><From>2</From></Range>
      <VariableLength>
        <ColumnDelimiter>;</ColumnDelimiter>
        <RecordDelimiter>&#13;&#10;</RecordDelimiter>
        <TextEncapsulator>"</TextEncapsulator>
        <VariablePrimaryKey><Name>Journalnummer</Name><Numeric/></VariablePrimaryKey>
        <VariableColumn><Name>Belegdatum</Name><Date><Format>DD.MM.YYYY</Format></Date></VariableColumn>
        <VariableColumn><Name>Belegnummer</Name><AlphaNumeric/><MaxLength>36</MaxLength></VariableColumn>
        <VariableColumn><Name>Konto</Name><AlphaNumeric/><MaxLength>9</MaxLength></VariableColumn>
        <VariableColumn><Name>Betrag</Name><Numeric><Accuracy>2</Accuracy></Numeric></VariableColumn>
        <VariableColumn>
          <Name>SH</Name><Description>Soll oder Haben</Description><AlphaNumeric/><MaxLength>1</MaxLength>
          <Map><From>S</From><To>Soll</To></Map>
          <Map><From>H</From><To>Haben</To></Map>
        </VariableColumn>
        <ForeignKey><Name>Konto</Name><References>Konten</References></ForeignKey>
      </VariableLength>
    </Table>
    <Table>
      <URL>konten.csv</URL>
      <Name>Konten</Name>
      <UTF8/>
      <DecimalSymbol>,</DecimalSymbol>
      <DigitGroupingSymbol>.</DigitGroupingSymbol>
      <Range><From>2</From></Range>
      <VariableLength>
        <VariablePrimaryKey><Name>Konto</Name><AlphaNumeric/><MaxLength>9</MaxLength></VariablePrimaryKey>
        <VariableColumn><Name>Bezeichnung</Name><AlphaNumeric/><MaxLength>300</MaxLength></VariableColumn>
      </VariableLength>
    </Table>
  </Media>
</DataSet>
```

Two rows of `buchungen.csv` that fit:

```
Journalnummer;Belegdatum;Belegnummer;Konto;Betrag;SH
1;02.11.2026;"RE-2026-1101";"10001";1190,00;"S"
2;05.11.2026;"2026/3307";"70002";119,00;"H"
```

### 4.2 Rules and traps

- Order inside `<Table>`: `URL`, `Name`, `Description`, `Validity`, code page, `DecimalSymbol` with `DigitGroupingSymbol`, `SkipNumBytes`, `Range`, `Epoch`, then `VariableLength` or `FixedLength`.
- Code page is an empty element: `ANSI`, `Macintosh`, `OEM`, `UTF16`, `UTF7`, `UTF8`.
- Defaults when missing: ANSI, decimal comma, grouping point, `;`, CRLF, `"`, `DD.MM.YYYY`, epoch 30. Write them all; read with defaults.
- `<Range><From>2</From></Range>` skips a heading line. Forgetting it makes the audit software import the headings as data.
- **Primary key columns come first** in the description, so they must also come first in the CSV.
- Columns are matched by position. `Numeric` takes `Accuracy` or `ImpliedAccuracy`, only `AlphaNumeric` takes `MaxLength`, `Date` takes `Format`.
- `ForeignKey` names the columns and the `Name` of the target table, not its file.
- Account numbers, postcodes and document numbers are `AlphaNumeric`. As numbers they lose leading zeros.
- `DataSupplier` needs all three children, empty ones included.
- Keep the DTD next to `index.xml`, but do not let your parser load DTDs from the network, and switch off external entities when reading foreign files.
- `xmllint --valid` reports that the content model of `Media` is not deterministic. That is a flaw in the official DTD and also appears with official files.

**Outlook [1]:** a mandatory interface for bookkeeping data (DSFinVBV, § 147b AO) exists only as a discussion draft of the finance ministry dated 20 April 2026. Not in force; secondary source: [Kleeberg, 8 December 2026](https://www.kleeberg.de/en/2026/12/08/dsfinvbv-neue-anforderungen-an-den-digitalen-export-von-buchfuehrungsdaten/).

## 5 DSFinV-K

Export of a cash register for the tax office. We read it to book the daily closing (Kassenabschluss). Source: DSFinV-K 2.4 and 3.0.1 with annexes, [Bundeszentralamt für Steuern](https://www.bzst.de/) **[1]**, the only authority for this format.

### 5.1 Versions

| Version | Use |
|---|---|
| 2.4 | current |
| 3.0 / 3.0.1 | may be used for records after 31 December 2027, must be used for records after 31 December 2028. 3.0.1 only corrects the text. |

Read by **column name**, never by position. 3.0 adds columns in the middle (`W_IDNR`, `ABRECHNUNGSKREIS`), drops `Z_START_ID` and `Z_ENDE_ID`, and drops the file `allocation_groups.csv`. Treat `Z_NR` as text; 3.0 allows letters. The version is in `TAXONOMIE_VERSION`.

With 3.0 every group of items is signed in a transaction of its own (`Positionen-V2`), the receipt in the last one (`Kassenbeleg-V2`, `Transfer-V2` and so on). The process data then begin with `BON_ID` and table instead of the type (annex I). `transactions_tse.csv` holds several rows for one receipt.

The Ministry publishes worked examples with the package (`03_Beispiele`, an Excel file with one sheet per table). They are not part of this repository; `test/cash/dsfinvk3.test.ts` checks the reader with them when `DSFINVK_EXAMPLES` names the folder of the unpacked package. Slips in the examples: `keine` instead of `Keine`, a blank after one `BON_ID`, a sixth tax rate in three rows of process data, two rows without `Z_KASSE_ID`.

### 5.2 Files and columns for the booking

`index.xml` (section 4) describes separators and decimals. Read it instead of assuming them. Every file starts with `Z_KASSE_ID`, `Z_ERSTELLUNG`, `Z_NR`. Together they identify one closing.

| File | Columns | Purpose |
|---|---|---|
| `cashpointclosing.csv` | `Z_BUCHUNGSTAG`, `TAXONOMIE_VERSION`, `NAME`, `STNR`, `USTID`, `Z_SE_ZAHLUNGEN`, `Z_SE_BARZAHLUNGEN` | Booking date (if empty, the date in `Z_ERSTELLUNG`), owner check, totals |
| `businesscases.csv` | `GV_TYP`, `GV_NAME`, `AGENTUR_ID`, `UST_SCHLUESSEL`, `Z_UMS_BRUTTO`, `Z_UMS_NETTO`, `Z_UST` | **The booking lines** |
| `payment.csv` | `ZAHLART_TYP`, `ZAHLART_NAME`, `Z_ZAHLART_BETRAG` | **The counter side**: cash, card, other |
| `vat.csv` | `UST_SCHLUESSEL`, `UST_SATZ`, `UST_BESCHR` | Rate for each key |
| `cash_per_currency.csv` | `ZAHLART_WAEH`, `ZAHLART_BETRAG_WAEH` | Foreign cash |
| `cashregister.csv` | `KASSE_BASISWAEH_CODE`, `KEINE_UST_ZUORDNUNG` | Base currency; whether the register cannot split tax |
| `location.csv` | `LOC_NAME`, `LOC_USTID` | Branch, cost centre |
| `pa.csv` | `AGENTUR_ID`, `AGENTUR_NAME`, `AGENTUR_USTID` | Sales for others, optional |

Only for checks and drill-down: `transactions.csv`, `transactions_vat.csv`, `datapayment.csv`, `lines.csv`, `lines_vat.csv`. Not needed for booking: `slaves.csv`, `tse.csv`, `transactions_tse.csv`, `itemamounts.csv`, `subitems.csv`, `allocation_groups.csv`, `references.csv`. Keep the whole export as a document anyway.

Two rows from `businesscases.csv` of the sample:

```
"Z_KASSE_ID";"Z_ERSTELLUNG";"Z_NR";"GV_TYP";"GV_NAME";"AGENTUR_ID";"UST_SCHLUESSEL";"Z_UMS_BRUTTO";"Z_UMS_NETTO";"Z_UST"
"KASSE-01";"2026-11-20T18:05:00+01:00";17;"Umsatz";"";0;1;17,85000;15,00000;2,85000
"KASSE-01";"2026-11-20T18:05:00+01:00";17;"Umsatz";"";0;2;10,70000;10,00000;0,70000
```

### 5.3 Checks before booking

1. Σ `Z_UMS_BRUTTO` = Σ `Z_ZAHLART_BETRAG` = `Z_SE_ZAHLUNGEN`. In the sample 130.05.
2. Payments of type `Bar` = `Z_SE_BARZAHLUNGEN`. In the sample 111.40.
3. Gross = net + tax per row; tax fits the rate in `vat.csv` within rounding. A till fills either gross or net (section 3.1.1 of 3.0.1); the other column is then empty or 0.
4. `Z_NR` has no gaps against the last import. The same key of register, time and number is imported once.
5. The tax number or VAT ID belongs to the client.

`businesscases.csv` has up to 5 decimals. Round when booking and put the difference on the largest line **[own]**.

### 5.4 GV_TYP and what to do with it

The accounts are a suggestion **[own]**; the meaning of the types comes from annex C.

| GV_TYP | Sign | Booking |
|---|---|---|
| `Umsatz`, `Aufschlag`, `Pfand` | + | Revenue by tax key |
| `Rabatt`, `PfandRueckzahlung` | − | Reduce revenue, same tax key |
| `ZuschussEcht`, `ZuschussUnecht` | + | Revenue from a third party; ask the user |
| `ZuzahlungSachbezug` (3.0) | + | What staff pay on top of a benefit in kind: revenue by tax key; ask the user |
| `TrinkgeldAG` | + | Taxable revenue |
| `TrinkgeldAN` | + | Not revenue, key 5; clearing account for employees |
| `EinzweckgutscheinKauf` / `…Einloesung` | + / − | Taxed when sold; redemption reverses it, the sale of goods follows as `Umsatz` |
| `MehrzweckgutscheinKauf` / `…Einloesung` | + / − | Not taxed, key 5; liability account |
| `Forderungsentstehung` / `Forderungsaufloesung` | − / + | Receivable. Key 7 means that the register could not determine the tax |
| `Anzahlungseinstellung` / `Anzahlungsaufloesung` | + / − | Advance payment with tax |
| `Anfangsbestand` | + | **Do not book.** It repeats the cash that is already there |
| `Geldtransit` | ± | Money in transit. Opening cash comes in this way if the drawer was emptied the evening before |
| `Privateinlage` / `Privatentnahme` | + / − | Private accounts; not allowed for corporations, ask |
| `Lohnzahlung` | − | Wage clearing account |
| `Einzahlung` / `Auszahlung` | + / − | Needs an explanation from the user |
| `DifferenzSollIst` | ± | Cash difference |

`ZAHLART_TYP`: `Bar`, `Unbar`, `Keine`, `ECKarte`, `Kreditkarte`, `ElZahlungsdienstleister`, `Guthabenkarte`. Card payments go to one clearing account per provider until the bank pays out.

`UST_SCHLUESSEL`: 1 = standard rate, 2 = reduced rate, 3 and 4 = average rates of § 24 UStG, 5 = not taxable, 6 = exempt, 7 = cannot be determined, 8 = zero rate of § 12 (3) UStG. Keys 11 and up are historic rates, 1000 and up are free for the manufacturer. Take the percentage from `vat.csv`, since keys 1 to 4 follow the law of the day.

Only `BON_TYP` `Beleg` moves money. Types starting with `AV` (orders, training, aborted) must not be booked.

## 6 CAMT account statements

Sources: Anlage 3 of the DFÜ-Abkommen, version 26.11, valid since 15 November 2026, from [ebics.de](https://www.ebics.de/de/datenformate); ISO 20022 schemas version 2019 **[2]** for structure, **[1]** for the German rules.

### 6.1 Which message

| Message | Content | EBICS |
|---|---|---|
| camt.053 | Statement of booked items per day | C53 |
| camt.052 | Movements during the day, also expected ones | C52 |
| camt.054 | Details of a batch, or a credit notification. No balances | C54 |

Since 23 November 2025 version `.001.08` is the only DK standard. Banks no longer have to deliver `.001.02`, but archives are full of it, so read both. Files come zipped, often one XML per account.

### 6.2 Fields we need

Paths below `Document/BkToCstmrStmt/Stmt` (052: `BkToCstmrAcctRpt/Rpt`, 054: `BkToCstmrDbtCdtNtfctn/Ntfctn`).

| Path | Meaning |
|---|---|
| `Id`, `ElctrncSeqNb`, `StmtPgntn/PgNb`, `LastPgInd` | Identity, number, pages. Large statements are split into several files with the same `Id` and `ElctrncSeqNb` |
| `Acct/Id/IBAN`, `Acct/Ccy` | Account |
| `Bal` with `Tp/CdOrPrtry/Cd` | `OPBD` opening, `CLBD` closing, `CLAV` available, `FWAV` future. `SubTp` `INTM` marks interim balances of split statements |
| `Ntry/Amt`, `CdtDbtInd` | Amount without sign, and direction |
| `Ntry/RvslInd` | True for a bank reversal. **Does not flip the direction** |
| `Ntry/Sts/Cd` | `BOOK`; 052 and 054 also `PDNG`, `INFO`. Book only `BOOK` |
| `Ntry/BookgDt`, `ValDt` | Booking and value date |
| `Ntry/AcctSvcrRef` | Bank reference, good for finding duplicates |
| `Ntry/BkTxCd` | ISO code (`Domn/Cd`, `Fmly/Cd`, `SubFmlyCd`) and `Prtry/Cd` as `NTRF+166+<Primanota>+<key>` |
| `Ntry/AddtlInfInd/MsgId` | Points to the camt.054 that holds the details |
| `NtryDtls/Btch` | `MsgId`, `PmtInfId`, `NbOfTxs` of our own payment file |
| `TxDtls/Refs` | `EndToEndId`, `MndtId`, `PmtInfId`, `TxId` |
| `TxDtls/Amt`, `AmtDtls` | Amount per payment; original amount in `InstdAmt`, foreign currency in `CntrValAmt` |
| `TxDtls/Chrgs` | Fees |
| `RltdPties` | `Dbtr/Pty/Nm`, `DbtrAcct`, `Cdtr/Pty/Nm`, `CdtrAcct`, `UltmtDbtr`, `UltmtCdtr`; creditor ID in `Cdtr/Pty/Id/PrvtId/Othr/Id` |
| `RltdAgts` | BIC of the other bank in `BICFI` |
| `RmtInf` | `Ustrd` (may repeat) or `Strd/CdtrRefInf/Ref` |
| `Purp/Cd` | For example `SALA` |
| `RtrInf/Rsn/Cd` | Return reason. `AddtlInf` has `REJECT` or `RETURN/REFUND` |

Checks: opening + Σ entries = closing; Σ `TxDtls/Amt` = `Ntry/Amt`; opening = closing of the previous statement.

### 6.3 Two entries

Incoming transfer, and a returned direct debit with a 3.00 fee:

```xml
<Ntry>
  <NtryRef>1</NtryRef>
  <Amt Ccy="EUR">1166.20</Amt>
  <CdtDbtInd>CRDT</CdtDbtInd>
  <Sts><Cd>BOOK</Cd></Sts>
  <BookgDt><Dt>2026-11-16</Dt></BookgDt>
  <ValDt><Dt>2026-11-16</Dt></ValDt>
  <AcctSvcrRef>2026111600000001</AcctSvcrRef>
  <BkTxCd>
    <Domn>
      <Cd>PMNT</Cd>
      <Fmly>
        <Cd>RCDT</Cd>
        <SubFmlyCd>ESCT</SubFmlyCd>
      </Fmly>
    </Domn>
    <Prtry>
      <Cd>NTRF+166</Cd>
      <Issr>DK</Issr>
    </Prtry>
  </BkTxCd>
  <NtryDtls>
    <TxDtls>
      <Refs><EndToEndId>NL-2026-0815</EndToEndId></Refs>
      <Amt Ccy="EUR">1166.20</Amt>
      <CdtDbtInd>CRDT</CdtDbtInd>
      <BkTxCd>
        <Domn>
          <Cd>PMNT</Cd>
          <Fmly>
            <Cd>RCDT</Cd>
            <SubFmlyCd>ESCT</SubFmlyCd>
          </Fmly>
        </Domn>
        <Prtry>
          <Cd>NTRF+166</Cd>
          <Issr>DK</Issr>
        </Prtry>
      </BkTxCd>
      <RltdPties>
        <Dbtr>
          <Pty><Nm>Musterbau Nordlicht GmbH</Nm></Pty>
        </Dbtr>
        <DbtrAcct>
          <Id><IBAN>DE44999999990000010001</IBAN></Id>
        </DbtrAcct>
        <Cdtr>
          <Pty><Nm>Beispiel Handel GmbH</Nm></Pty>
        </Cdtr>
        <CdtrAcct>
          <Id><IBAN>DE59999999990000001001</IBAN></Id>
        </CdtrAcct>
      </RltdPties>
      <RltdAgts>
        <DbtrAgt>
          <FinInstnId><BICFI>TESTDEFFXXX</BICFI></FinInstnId>
        </DbtrAgt>
      </RltdAgts>
      <RmtInf><Ustrd>RE-2026-1101 abzgl. 2 % Skonto</Ustrd></RmtInf>
    </TxDtls>
  </NtryDtls>
  <AddtlNtryInf>SEPA-Überweisungsgutschrift</AddtlNtryInf>
</Ntry>
<Ntry>
  <NtryRef>4</NtryRef>
  <Amt Ccy="EUR">538.00</Amt>
  <CdtDbtInd>DBIT</CdtDbtInd>
  <Sts><Cd>BOOK</Cd></Sts>
  <BookgDt><Dt>2026-11-16</Dt></BookgDt>
  <ValDt><Dt>2026-11-16</Dt></ValDt>
  <AcctSvcrRef>2026111600000004</AcctSvcrRef>
  <BkTxCd>
    <Domn>
      <Cd>PMNT</Cd>
      <Fmly>
        <Cd>IDDT</Cd>
        <SubFmlyCd>UPDD</SubFmlyCd>
      </Fmly>
    </Domn>
    <Prtry>
      <Cd>NRTI+109++906</Cd>
      <Issr>DK</Issr>
    </Prtry>
  </BkTxCd>
  <NtryDtls>
    <TxDtls>
      <Refs>
        <EndToEndId>RE-2026-1102</EndToEndId>
        <MndtId>MANDAT-10002</MndtId>
      </Refs>
      <Amt Ccy="EUR">538.00</Amt>
      <CdtDbtInd>DBIT</CdtDbtInd>
      <AmtDtls>
        <InstdAmt><Amt Ccy="EUR">535.00</Amt></InstdAmt>
        <TxAmt><Amt Ccy="EUR">535.00</Amt></TxAmt>
      </AmtDtls>
      <BkTxCd>
        <Domn>
          <Cd>PMNT</Cd>
          <Fmly>
            <Cd>IDDT</Cd>
            <SubFmlyCd>UPDD</SubFmlyCd>
          </Fmly>
        </Domn>
        <Prtry>
          <Cd>NRTI+109++906</Cd>
          <Issr>DK</Issr>
        </Prtry>
      </BkTxCd>
      <RltdPties>
        <Dbtr>
          <Pty><Nm>Erika Mustermann</Nm></Pty>
        </Dbtr>
        <DbtrAcct>
          <Id><IBAN>DE17999999990000010002</IBAN></Id>
        </DbtrAcct>
        <Cdtr>
          <Pty><Nm>Beispiel Handel GmbH</Nm></Pty>
        </Cdtr>
        <CdtrAcct>
          <Id><IBAN>DE59999999990000001001</IBAN></Id>
        </CdtrAcct>
      </RltdPties>
      <RltdAgts>
        <DbtrAgt>
          <FinInstnId><BICFI>TESTDEFFXXX</BICFI></FinInstnId>
        </DbtrAgt>
      </RltdAgts>
      <RmtInf><Ustrd>RE-2026-1102 Rueckgabe, Entgelt 3,00 EUR</Ustrd></RmtInf>
      <RtrInf>
        <Rsn><Cd>AM04</Cd></Rsn>
        <AddtlInf>RETURN/REFUND</AddtlInf>
      </RtrInf>
    </TxDtls>
  </NtryDtls>
  <AddtlNtryInf>SEPA-Lastschriftrückgabe</AddtlNtryInf>
</Ntry>
```

### 6.4 Traps

- **Batches** come in three forms: details inside the entry, details in a separate camt.054 (`AddtlInfInd`), or only a reference to our own pain file (`Btch`). For the last one, look up the file we sent.
- **Returns keep the original roles.** If a customer's direct debit bounces, the customer is still `Dbtr` although our account is debited. Do not pick the other party from the direction alone; compare the IBANs with our own.
- `Ntry/Amt` of a return may include fees. The original amount is in `AmtDtls/InstdAmt`.
- `TxDtls` can be missing completely, for example for fees. Then use `AddtlNtryInf`.
- Never rely on a namespace prefix. Match on the namespace URI.

| Version .02 | Version .08 |
|---|---|
| `<Sts>BOOK</Sts>` | `<Sts><Cd>BOOK</Cd></Sts>` |
| `BIC` | `BICFI` |
| `Dbtr/Nm` | `Dbtr/Pty/Nm` |
| opening balance `PRCD` | `OPBD` |
| no paging | `StmtPgntn` |

Return codes to show in plain words: `AC01` wrong IBAN, `AC04` account closed, `AC06` blocked, `AG01` direct debit not allowed on this account, `AM04` not enough money, `MD01` no valid mandate, `MD06` payer objected, `MS02` and `MS03` no reason given, `RC01` wrong BIC.

## 7 MT940

Not a DK standard since 23 November 2025, still offered by some banks under the EBICS name STA. Last official German text: Anlage 3 version 3.8, chapter 8. Checked with the parser `mt-940` from PyPI **[2]**.

### 7.1 Grammar

```
file       = { statement } ;
statement  = ":20:" ref16 NL
             [ ":21:" ref16 NL ]
             ":25:" account NL                      (* BLZ/account, BIC/account or IBAN, up to 35 *)
             ":28C:" number [ "/" page ] NL
             ( ":60F:" | ":60M:" ) balance NL       (* F = first, M = interim *)
             { ":61:" entry NL [ ":86:" info NL ] }
             ( ":62F:" | ":62M:" ) balance NL
             [ ":64:" balance NL ] { ":65:" balance NL }
             [ ":86:" info NL ]                     (* on the whole statement *)
             "-" NL ;
balance    = ( "C" | "D" ) YYMMDD currency amount ;
entry      = YYMMDD [ MMDD ] ( "C" | "D" | "RC" | "RD" ) [ letter ] amount
             "N" code3 reference [ "//" bankref ] [ NL extra34 ] ;
amount     = digits "," [ digits ] ;                (* the comma is always there *)
info       = gvc3 { "?" digit digit text } | freetext ;
NL         = CR LF ;
```

Entry: value date, booking date without year, direction, third letter of the currency (optional), amount, type code, customer reference, bank reference. `RC` is a reversed credit, so money goes **out**; `RD` comes in.

Line 2 of `:61:` can hold `/OCMT/EUR535,00/` (original amount) and `/CHGS/EUR3,00/` (fees).

### 7.2 Field 86 in Germany

| Subfield | Content | Length |
|---|---|---|
| first 3 digits | Geschäftsvorfallcode (GVC) | 3 |
| `?00` | Booking text | 27 |
| `?10` | Primanota | 10 |
| `?20` to `?29` | Remittance text | 10 × 27 |
| `?30` | BIC or bank code of the other party | 12 |
| `?31` | IBAN or account | 34 |
| `?32`, `?33` | Name | 2 × 27 |
| `?34` | Extra key, for example the return reason | 3 |
| `?60` to `?63` | More remittance text | 4 × 27 |

Inside the remittance text, SEPA data is marked with `EREF+` (end-to-end ID), `KREF+` (customer reference), `MREF+` (mandate), `CRED+` (creditor ID), `DEBT+`, `COAM+` (fees), `OAMT+` (original amount), `SVWZ+` (text), `ABWA+` (different payer), `ABWE+` (different payee). Each starts a new subfield and continues in the next ones without being repeated.

Common GVCs: 104/105 direct debit paid (B2B/Core), 108/109 returned direct debit, 116 transfer sent, 117 standing order sent, 118 and 168 instant sent and received, 152 standing order received, 153 salary, 159 returned transfer, 166 transfer received, 177 online transfer, 191 batch of transfers, 192 batch of direct debits collected, 194 batch received, 201/202 foreign, 805 closing, 808 fees, 814 interest, 820 own transfer, 899 cancellation, 999 unstructured. The complete table is an [annex to Anlage 3](https://www.ebics.de/de/datenformate).

### 7.3 Two entries

```
:61:2611161116C1166,20NTRFNONREF//2026111600000001
:86:166?00SEPA-UEBERWEISUNG?109201?20EREF+NL-2026-0815?21SVWZ+RE-202
6-1101 abzgl. 2 ?22% Skonto?30TESTDEFFXXX?31DE4499999999000001000
1?32Musterbau Nordlicht GmbH
:61:2611161116D538,00NRTINONREF//2026111600000004
/OCMT/EUR535,00//CHGS/EUR3,00/
:86:109?00SEPA-LS-RUECKGABE?109204?20EREF+RE-2026-1102?21MREF+MANDAT-
10002?22OAMT+535,00?23COAM+3,00?24SVWZ+RETURN/REFUND?30TESTDEFFXX
X?31DE17999999990000010002?32Erika Mustermann?34906
```

### 7.4 Traps

- `:86:` is cut every 65 characters, **anywhere**, even inside an IBAN. Join the lines first, split at `?nn` afterwards.
- A trailing blank counts. Do not trim lines before joining; the `mt-940` package lost one in our sample.
- Join `?20` to `?29` and `?60` to `?63` without adding blanks. Banks differ here, so match invoice numbers with and without blanks **[own]**.
- `:` at the start of a line opens a new field, but only as `:nn:` or `:nnX:`.
- If the customer reference is `KREF+`, the real one is in `:86:`.
- `NONREF` is not a reference.
- Year: values above 79 mean 19xx. The booking date can fall into the year before or after the value date.
- GVC 999 means free text without subfields.
- There is no reliable encoding. Try UTF-8, then Windows-1252 **[own]**.

## 8 SEPA payments (pain)

Sources: Anlage 3 version 26.11, chapters 2 to 4, and the DK schemas GBIC_5 from [ebics.de](https://www.ebics.de/de/datenformate) **[1]**; Deutsche Bundesbank for deadlines and creditor IDs; HypoVereinsbank customer information for direct debit rules. Both examples validate against the GBIC_5 schemas. The November 2026 edition did not change the payment schemas.

### 8.1 Rules for both files

- UTF-8 without BOM, no namespace prefix, no empty or blank fields.
- Characters: `A–Z a–z 0–9`, `' : ? , - ( + . ) /` and blank. Also `Ä Ö Ü ä ö ü ß & * $ %`, which a bank may convert.
- IDs (`MsgId`, `PmtInfId`, `EndToEndId`): up to 35 characters from the basic set, no umlauts, no `/` at start or end, no `//`. `MsgId` must be new for every file; banks use it to refuse duplicates.
- `NbOfTxs` and `CtrlSum` are mandatory in the header and in every `PmtInf`.
- Amounts in EUR, decimal point, two decimals, 0.01 to 999,999,999.99.
- `EndToEndId` is mandatory; without one write `NOTPROVIDED`. Better: use the invoice number, it comes back in the statement.
- BIC unknown: `<Othr><Id>NOTPROVIDED</Id></Othr>`. `ChrgBr` is `SLEV`.
- Text: `Ustrd` once with up to 140 characters, or `Strd` with an ISO 11649 reference (`RF…`). Never both.
- Names up to 70 characters.

### 8.2 Addresses

Structured addresses were planned to become mandatory in November 2026. State on 28 December 2026:

- The European Payments Council decided on 9 September 2026 to postpone the end of unstructured addresses. DK suspended the end of the old formats. No new date is known. Source: DK format lifecycle, September 2026, and Bundesbank **[2]**. The EPC's own page refused our request, and we do not know what was decided later in the autumn **[open]**.
- `PstlAdr` is optional inside the EU and EEA, for transfers and direct debits. Leaving it out is allowed.
- If given in GBIC_5, `TwnNm` and `Ctry` are mandatory. At most two `AdrLine` of 70 characters may be added (hybrid).
- For direct debits, the payer's address is required when the payer's bank is outside the EU and EEA. Check the same for transfers to such countries (Switzerland, United Kingdom) with the bank **[open]**.

Store street, number, postcode, town and country in separate fields and write the structured form. That satisfies every variant **[own]**.

### 8.3 Credit transfer, pain.001.001.09

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>OK-20261113-1</MsgId>
      <CreDtTm>2026-11-13T10:00:00+01:00</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>2308.60</CtrlSum>
      <InitgPty><Nm>Beispiel Handel GmbH</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>OK-20261113-1-1</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>2308.60</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>
      <ReqdExctnDt><Dt>2026-11-16</Dt></ReqdExctnDt>
      <Dbtr><Nm>Beispiel Handel GmbH</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>DE59999999990000001001</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtTrfTxInf>
        <PmtId><EndToEndId>W-88120</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">2308.60</InstdAmt></Amt>
        <Cdtr>
          <Nm>Großhandel Übungsgut KG</Nm>
          <PstlAdr><StrtNm>Straße der Muster</StrtNm><BldgNb>9</BldgNb><PstCd>00003</PstCd><TwnNm>Übungsdorf</TwnNm><Ctry>DE</Ctry></PstlAdr>
        </Cdtr>
        <CdtrAcct><Id><IBAN>DE41999999990000070001</IBAN></Id></CdtrAcct>
        <RmtInf><Ustrd>W-88120 abzgl. 3 % Skonto</Ustrd></RmtInf>
      </CdtTrfTxInf>
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
```

- `PmtMtd` is `TRF`. `SvcLvl` `SEPA` stands once, at `PmtInf`. No `LclInstrm` for normal transfers; `INST` marks instant payments.
- `ReqdExctnDt` contains `Dt`. `DtTm` is only for instant payments. Banks guarantee at most 15 calendar days ahead.
- One `PmtInf` per debit account, date and type.
- `BtchBookg` true asks for one total on the statement, false for single entries. Banks may need an agreement for that.
- Salary: `CtgyPurp` or `Purp` `SALA`. Employee savings (VWL): purpose `CBFF`, text `XXJ/contract number`, where XX is `00` or the rate of the savings allowance and J the last digit of the year.
- Payments abroad use another profile of the same message. DK's old DTAZV format should no longer be used.

### 8.4 Direct debit, pain.008.001.08

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>OK-20261110-1</MsgId>
      <CreDtTm>2026-11-10T10:00:00+01:00</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>535.00</CtrlSum>
      <InitgPty><Nm>Beispiel Handel GmbH</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>OK-20261110-1-1</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>535.00</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf>
      <ReqdColltnDt>2026-11-12</ReqdColltnDt>
      <Cdtr><Nm>Beispiel Handel GmbH</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>DE59999999990000001001</IBAN></Id></CdtrAcct>
      <CdtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>DE14ZZZ00000009999</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>
      <DrctDbtTxInf>
        <PmtId><EndToEndId>RE-2026-1102</EndToEndId></PmtId>
        <InstdAmt Ccy="EUR">535.00</InstdAmt>
        <DrctDbtTx><MndtRltdInf><MndtId>MANDAT-10002</MndtId><DtOfSgntr>2026-01-15</DtOfSgntr></MndtRltdInf></DrctDbtTx>
        <DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>
        <Dbtr><Nm>Erika Mustermann</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>DE17999999990000010002</IBAN></Id></DbtrAcct>
        <RmtInf><Ustrd>RE-2026-1102</Ustrd></RmtInf>
      </DrctDbtTxInf>
    </PmtInf>
  </CstmrDrctDbtInitn>
</Document>
```

- `LclInstrm` is `CORE` or `B2B`. Never mix them in one file.
- `SeqTp`: `FRST`, `RCUR`, `OOFF`, `FNAL`. A first collection may use `RCUR`, so `RCUR` for repeated and `OOFF` for single mandates is enough.
- The file must reach the bank one TARGET business day before the due date, for CORE and B2B alike. Banks set earlier cut-off times.
- Mandate: reference up to 35 characters, date of signature. If it changed, set `AmdmntInd` true and send the old values in `AmdmntInfDtls`. For a new account of the payer use the old IBAN or `SMNDA`.
- Tell the payer amount and date at least 14 calendar days ahead, or shorter if agreed. The invoice can do this if it names creditor ID and mandate reference.
- A mandate lapses 36 months after the last collection.
- CORE can be returned for 8 weeks, without a valid mandate for 13 months. B2B cannot be returned by the payer; it needs a business as payer and a mandate confirmed to the payer's bank.

| | CORE | B2B |
|---|---|---|
| Payer | anyone | businesses only |
| Refund | 8 weeks | none |
| Payer's bank checks the mandate | no | yes |

### 8.5 Check digits

**IBAN**: move the first four characters to the end, turn letters into numbers (A = 10 … Z = 35), the number modulo 97 must be 1. Germany: 22 characters, digits only after `DE`. Use BigInt or work in chunks; the number does not fit into a JavaScript number.

**Creditor ID (Gläubiger-ID)**: `DE`, two check digits, three characters business code (default `ZZZ`), eleven digits. 18 characters in all. Same calculation, but **leave out the business code**. Official test number: `DE98ZZZ09999999999`. The business code is free, so two IDs that differ only there belong to the same creditor.

```ts
const mod97 = (s: string) =>
  [...s].reduce((r, c) => { const v = parseInt(c, 36); return (r * (v > 9 ? 100 : 10) + v) % 97; }, 0);
const ibanOk = (s: string) => /^[A-Z]{2}\d{2}[A-Z0-9]{1,30}$/.test(s) && mod97(s.slice(4) + s.slice(0, 4)) === 1;
const ciOk = (s: string) => /^DE\d{2}[A-Z0-9]{3}\d{11}$/.test(s) && mod97(s.slice(7) + s.slice(0, 4)) === 1;
```

### 8.6 Verification of Payee (VoP)

The payer's bank compares name and IBAN before a transfer. Sources: DK customer information of 15 April 2025 and Anlage 3 **[2]**.

- **Opt-out exists only for businesses and only for files with more than one payment.** The bank counts `GrpHdr/NbOfTxs`. A file with one payment sent as opt-out is refused or checked anyway.
- Opt-out is chosen by the order type, not inside the XML:

| | Transfer | Instant |
|---|---|---|
| Without check (opt-out) | CCT, `SCT//VOO` | CIP, `SCI//VOO` |
| With check (opt-in) | CTV, `SCT//VOI` | CIV, `SCI//VOI` |

- With a check, the file waits in the distributed signature (VEU). The bank delivers a pain.002 (order type VPZ). The user then releases or cancels **the whole file**, not single payments; this is the DK default.
- Results: `RCVC` match, `RVMC` close match with the real name, `RVNM` no match, `RVNA` not possible, `PDNG` still running.
- Releasing after a mismatch moves the risk to the payer. Show results before the release and log who released what **[own]**.
- Store the exact name of the account holder in supplier master data.

Results for payments in general come back as pain.002.001.10 and in the customer log (HAC).

## 9 EBICS 3.0

Sources: public pages of [ebics.de](https://www.ebics.de/de/ebics-standard) and [ebics.org](https://www.ebics.org/en/technical-information), bank manuals (Aareal Bank December 2026, Deutsche Bank October 2025, SIX), code of the libraries below. **We did not read the specification itself**: its download requires accepting terms, and that is a decision for a human. Protocol details here are therefore **[1]**.

### 9.1 State

- 3.0.2 has been valid since 30 December 2022. Version 2.5 is still supported, 2.4 ended in November 2023. Schema name of 3.0: `H005`.
- TLS 1.2 or newer. RSA keys of at least 2048 bits; from November 2027 at least 4096, 3072 on smart cards. Generate 4096 now if the bank accepts it.

### 9.2 What a client must do

1. **Contract**: host ID, partner ID, user ID, URL, and the bank's key hashes on paper.
2. **Generate three key pairs**: signature A006 (or A005), authentication X002, encryption E002. Version 3.0 needs X.509 certificates around them. Banks usually accept self-signed ones; confirm this with the bank **[open]**.
3. **INI**: send the signature key. **HIA**: send the other two.
4. **Print the INI letter** with the hashes and sign it by hand. In 3.0 the hash is taken from the certificate (seen in the PHP library). The bank then activates the user, which takes days.
5. **HPB**: fetch the bank's keys. **Compare the hashes with the paper.** Never accept them silently.
6. **HTD** or **HKD**: read accounts and permitted orders. Offer only what is permitted.
7. **BTU** to upload, **BTD** to download. Data is compressed, encrypted, Base64 encoded and sent in segments of up to 1 MB.
8. **Acknowledge every download.** After a positive acknowledgement the bank counts the data as delivered. Store it safely first, acknowledge second.
9. **HAC**: fetch the log and show whether an order really went through. An accepted upload is not an executed payment.

More orders: HVU and HVZ list files waiting for signatures, HVD shows details, HVE signs, HVS cancels, SPR locks the user, HCA and HCS renew keys.

Signature class E signs alone, A and B need a second signature, T only transports. **A tax firm should normally use T** and let the client release payments in the bank's own app. This limits liability and means no signature key that can move money is stored here **[own]**.

Return codes worth handling: `000000` ok, `090005` no data (not an error), `091002` user unknown or not active yet, `090003` not permitted, `091005` unknown order type, `091103` replay or wrong clock, `091301` signature wrong, `061099` internal error.

### 9.3 Order types

Version 3.0 replaces three-letter codes with a business transaction (BTF). Show users the old code too, because banks still print it.

| Old | Service / scope / option | Message | Content |
|---|---|---|---|
| CCT | SCT / – / VOO | pain.001 | Transfers, no name check |
| CTV | SCT / – / VOI | pain.001 | Transfers with name check |
| CIP | SCI / – / VOO | pain.001 | Instant, no name check |
| CIV | SCI / – / VOI | pain.001 | Instant with name check |
| CDD | SDD / – / COR | pain.008 | Direct debit CORE |
| CDB | SDD / – / B2B | pain.008 | Direct debit B2B |
| CCU | XCT / DE / URG | pain.001 | Urgent transfer |
| AXZ | XCT / DE / – | pain.001 | Payment abroad |
| C53 | EOP / DE / – | camt.053, ZIP | Statement |
| C52 | STM / DE / – | camt.052, ZIP | Movements during the day |
| C54 | STM / DE / – | camt.054, ZIP | Batch details |
| STA | EOP / DE / – | mt940 | Statement, old |
| VMK | STM / DE / – | mt942 | Movements, old |
| CRZ, CIZ, CDZ | REP / DE / SCT, SCI, SDD | pain.002, ZIP | Rejected payments |
| VPZ | REP / DE / VOP | pain.002, ZIP | Name check result |
| BKA | EOP / DE / – | pdf, ZIP | Statement as PDF |

Read the mapping from HTD at runtime where possible. Banks add their own.

### 9.4 Licences

- The specification is © EBICS SC. It may be downloaded free of charge for own use, not modified or republished. We found no fee and no licence for implementing it. **Do not put the specification or its schemas into this repository.**
- The name and logo are protected. "Ready for EBICS" may be used under published conditions. Saying that the program can talk EBICS is a statement of fact; have the wording checked before marketing **[open]**.
- The same caution applies to DATEV, DK and DTD files. Only the GDPdU DTD is included here, because every tax export must ship it.

### 9.5 Libraries

State of December 2026. None was tested against a bank.

| Library | Language | Licence | Remarks |
|---|---|---|---|
| `ebics-client` 5.0.0 (node-ebics) | JS | MIT; the README badge says GPL, ask | mainly 2.5; last push April 2025 |
| `@kage0x3b/ebics-client` 6.0.0-beta.4 | TypeScript | MIT | fork with H005, Node 22 or newer, beta |
| `ebics-client-rs` 0.1.1 | Rust, WASM | MIT | very young |
| `ebics-api/ebics-client-php` | PHP | MIT | 2.4, 2.5, 3.0; active |
| `railslove/epics` | Ruby | LGPL-3.0 | H005, VoP, VEU; active |
| `ebics-java-client` | Java | LGPL-2.1 | active |
| `libfintx` | C# | LGPL-3.0 | H004, H005 |

All are compatible with AGPL-3.0 as dependencies **[own]**. Suggestion: own TypeScript module for H005 with `node:crypto`, using the MIT fork as a base or as a second opinion, and `epics` to compare the bytes. First goal is download only (C53, C52): it needs no payment rights and already saves the most work.

For files alone: `@fin.cx/camt` 2.2.1 (MIT), `@fin.cx/sepa` 1.2.1 (MIT, writes GBIC_5), `sepa` 3.1.0 (MPL-2.0).

## What was checked

| What | How | Result |
|---|---|---|
| `datev.json`, columns | 7 official sample files read with these definitions | 0 errors |
| EXTF samples and the rows in this document | same check with the stricter writing rules | 0 errors |
| camt.053 sample | ISO schema, balances, sums | ok |
| pain.001 and pain.008 above | DK schemas GBIC_5 | valid |
| XML online sample | DATEV schemas | valid |
| `index.xml` here and in the DSFinV-K sample | official DTD | valid, apart from the known remark on `Media` |
| DSFinV-K sample | totals across all files | 130.05 everywhere |
| MT940 sample | PyPI `mt-940` | same total as camt |
| IBANs, creditor IDs | modulo 97 | ok |

Not checked: import into Rechnungswesen, LODAS, Lohn und Gehalt or Unternehmen online; any bank server; any real register export.

Before release:

1. Import both EXTF samples with a tax firm that uses DATEV, into a test client. Watch rows 9 (CHF), 10 (EU purchase) and 12 (reversal).
2. Validate the first real payment file with the bank's test upload.
3. Read a real DSFinV-K export from two different manufacturers.

## Provenance

- Automated reading: developer.datev.de was read within its robots.txt. Nothing below `www.datev.de/content` was fetched. ebics.de has no robots.txt. The EPC site refused access and was not bypassed.
- Copied: only the GDPdU DTD. Field names, lengths and order are facts needed for compatibility; notes, patterns and samples are our own. DATEV's and DK's schemas, sample files and texts are **not** in this repository. Have a lawyer confirm this before a commercial release.
- DATEV, LODAS and EBICS are trademarks of their owners. OpenKanzlei is not affiliated with them.
- Git: the samples depend on CRLF and Windows-1252. A `.gitattributes` with `src/data/formats/samples/** -text` keeps git from changing them. It does not exist yet.
