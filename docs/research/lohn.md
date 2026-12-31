# Payroll: reports, records, documents and postings

As of 28 December 2026. This document covers everything around the calculation: what may be sent to the social security bodies and by whom, record layouts, deadlines, legal documents, and the way from gross pay to the ledger.

Related data and code: `src/data/lohn/params.json`, `kassen.json`, `lohnarten.json`, `pfaendung.json`, `src/core/payroll/pap2025.ts`, `pap2026.ts`, `pap2027.ts`, `sv.ts`. Wage tax filing through ERiC and the ELStAM messages are in [elster.md](elster.md) (2.4 and 2.9), the DATEV payroll and posting files in [formats.md](formats.md) (1 and 2).

## 0. How reliable is this

| Mark | Meaning |
|---|---|
| **[O]** | Read in an official document: statute, common rules of the social security bodies, BMF letter, portal terms |
| **[2]** | Second hand: published by a payroll vendor or a professional publisher |
| **[T]** | Tested by us on 28 Dec 2026 |
| **[J]** | Our own judgement from the official text. Get it confirmed before you rely on it |
| **[?]** | Not verified |

Not read, because they are not public: the test specification (Pflichtenheft) of ITSG, its price list for the program check, and DATEV's own description of the Buchungsbeleg (behind a login).

## 1. What we may do without certification

**An uncertified program may calculate wages and print everything. It may not send reports to the social security bodies, and there is no file upload that gets around this.**

| Task | Certified program needed? | Route for OpenKanzlei |
|---|---|---|
| Gross to net, pay slip, Lohnkonto, Lohnjournal, SEPA file, posting | No rule found that requires it [J] | Built in |
| Lohnsteuer-Anmeldung, Lohnsteuerbescheinigung, ELStAM | No ITSG check. A manufacturer ID and ERiC, see elster.md | Built in through ERiC |
| DEÜV reports, Beitragsnachweis, AAG refunds, eAU, EEL, A1, rvBEA, BA-BEA, UV-Lohnnachweis | Yes: certified program **or** certified fill-in tool, § 95b Abs. 1 SGB IV [O] | A person types the values into the SV-Meldeportal, or certified payroll software takes over |
| euBP (audit data) | To send it: yes, certified program only, § 28p Abs. 6a SGB IV [O]. To build and check the files: no | Built in as files, checked against the published field rules, and connected to the way out in 5.5. Exemption from sending on request, see 6 |

### 1.1 What "systemgeprüft" means

[§ 95b SGB IV](https://www.gesetze-im-internet.de/sgb_4/__95b.html), [§ 20 DEÜV](https://www.gesetze-im-internet.de/de_v/__20.html) and the [common rules for the system check from 1 January 2027](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entgeltabrechnung/systemuntersuchung/GG_22_DEUEV_012027.pdf) [O]:

1. The ITSG checks on behalf of the GKV-Spitzenverband, on application and before the first use. This also covers programs that a company writes for itself.
2. First the system check against the Pflichtenheft with common test cases, then a pilot check with real data at two or more employers within nine months, after at least three months of use. Then a quality control every year.
3. The result is a notice of approval, the certificate "systemuntersucht" and two IDs: **Prod-ID** for the product and **Mod-ID** for the checked version. Both go into every file, and the receiving offices check them. `MM-UEBERMITTLUNG` in the DSME says `1` for a certified program and `5` for a fill-in tool.
4. A negative quality control ends the permission to transmit after three months.
5. A substantial change needs a new application **before** the changed version is used (§ 20 Abs. 2 DEÜV).

The basic module must be complete. It is not possible to certify only the reports. Minimum contents (no. 3.1): contributions from regular pay, one-time pay with Märzklausel, Kurzarbeit and the Übergangsbereich, Minijobs, SV days, absences, recalculation at least back to April of the previous year, wage records, Beitragsnachweis, all DEÜV reports, UV master data and Lohnnachweis, AAG levies and refunds, eAU, previous illness query, EEL, Insolvenzgeldumlage, several employments, query of the insurance number, A1, membership confirmations, requested annual reports, rvBEA, employer account data, euBP and BA-BEA. Extra modules exist for immediate reports, Altersteilzeit, Saison-Kurzarbeitergeld and others.

A relief exists for "Eigenentwickler": no pilot check, and single requirements can be waived while they do not occur. It is limited to programs that one employer or very few employers use **and that others cannot acquire** (no. 3.1). A public AGPL program does not fit that [J].

### 1.2 What this means for an open source project

- The approval belongs to one manufacturer and one checked version. Somebody who changes the calculation or the reports runs a different, unchecked program. A fork must therefore not send with our Prod-ID and Mod-ID [J].
- The licence is no obstacle in the rules we read: they ask for a responsible software manufacturer, not for closed source [J].
- Realistic path: one legal entity applies as manufacturer, releases signed builds, and the program sends only if the build is the checked one. Everything else runs in the mode of section 1.3.
- The transport needs a certificate of the ITSG Trust Center per sender and the communication servers of the GKV and the DSRV. It is built, see 5.5, and never tried on a real server.
- Costs and duration of the check: not found in a public source [?]. Ask ITSG before promising a date.

### 1.3 SV-Meldeportal: typing only, no upload

The [SV-Meldeportal](https://info.sv-meldeportal.de) replaced sv.net. It is itself a checked fill-in tool.

| Question | Answer [O] |
|---|---|
| File upload, import, API | **None.** The common rules (no. 4) forbid feeding reports into fill-in tools by machine. The only exception is the portal's own online storage for master data (§ 95a Abs. 3 SGB IV) |
| Autofill, browser extension, robot | Forbidden. Terms no. 10.3: no automated creation or entry of reports, no own interfaces, no embedding into other software. The FAQ (9.7) says: by hand only, without any exception |
| Calculation | The portal calculates no wages and no contributions |
| Contents | Reports, Beitragsnachweis, applications and certificates. Not euBP (FAQ 9.6) |
| Login | ELSTER organisation certificate; BundID for foreign companies, the self-employed and employees who only need an A1 |
| Price | 36 € net for three years with one Betriebsnummer, 99 € net for several or for mandates. A tax firm needs the second one |

So we build a **typing sheet** per due date: the values in the order of the portal form, with a tick box and a field for the confirmation number. A person types them. Do not build a browser extension, and do not paste whole forms by script.

### 1.4 Other route: hand over to certified software

Movement data can go to DATEV LODAS or Lohn und Gehalt as a file (formats.md 2). The certified program then calculates and reports. OpenKanzlei would only prepare hours, absences and one-time pay in this mode. Never mix both for the same employee and month: two programs would report the same person.

### 1.5 The Stammdatendatei is part of the law

§ 95b Abs. 1 with § 98a SGB IV: programs must use the official master data file [O]. It contains the health insurance rates, U1/U2 rates, receiving offices and the calculation values. It must be refreshed before the first real payroll run of a month. Version 3.0.0: [description](https://gkv-ag.de/beitragssaetze/stammdatendatei), [download](https://stammdatendatei.gkv-ag.de/). `kassen.json` is built from it and from the official rate list; the additional rates of all 91 funds in both sources were identical on 28 December 2026 [T].

The [terms of use](https://download.gkv-ag.de/Content/Stammdatendatei_Nutzungsbedingungen.pdf) allow free use for payroll software and forbid alteration and publication for other purposes. Whether an extract may lie in a public repository is not clearly answered [?]. Every installation therefore loads the file itself: `masterData.ts` fetches it each day, or somebody reads in the ZIP. `masterFile.ts` takes from it the rates, levies, receiving offices, mergers and names of all insurers and compares the calculation values; `kassen.json` is only the state before the first download. Closed months keep their rates, `recheck.ts` shows what they would be today.

## 2. From gross to payout

Order of one payroll run. Each step uses only results of earlier steps.

| # | Step | Rule | Where |
|---|---|---|---|
| 1 | Freeze the inputs: ELStAM with "valid from", rates of the fund, master data of the month | § 39e Abs. 5 EStG, § 95b SGB IV | `kassen.json`, `params.json` |
| 2 | SV days and tax days | A full month has 30 SV days. A partial month counts calendar days; days without pay beyond one month and days with sick pay or parental leave do not count | `svTage` |
| 3 | Collect the pay items: base pay, hours, bonuses, benefits in kind | Every item carries its treatment for tax, SV, garnishment and certificate | `lohnarten.json` |
| 4 | Check the statutory minimum wage | Only items with `mindestlohn: true` count | `params.json` |
| 5 | Deferred compensation (bAV, VWL, bicycle) | Free of tax up to 8 %, free of SV up to 4 % of the pension ceiling | `params.json` |
| 6 | Taxable gross, split into regular pay and `sonstige Bezüge` | § 39b Abs. 2 and 3 EStG | |
| 7 | SV gross of regular pay, capped per branch | Pro rata ceiling by SV days | `anteiligeBbg` |
| 8 | SV gross of one-time pay | Annual ceilings; payments January to March may belong to the previous year (Märzklausel, § 23a Abs. 4 SGB IV) | `einmalzahlung` |
| 9 | Contributions of employee and employer, levies, subsidies | Rounding per half rate, § 2 BVV | `svBeitraege` |
| 10 | Wage tax and Soli | The PAP needs the year, tax class, `KVZ`, `PVZ`, `PVA`, `PVS` | `pap(year, input)` |
| 11 | Church tax | Rate of the state of the Betriebsstätte on `BK`; on one-time pay from `STS`/`BKS`. Fractions of a cent are dropped [2]. The cap (Kappung) is not part of the monthly deduction | `params.json` |
| 12 | Statutory net | Gesamtbrutto minus steps 9 to 11 | |
| 13 | Net items: tax-free expenses, employer subsidies, advances, loans, and the benefits in kind already received | | `lohnarten.json` |
| 14 | Garnishment | Protected items out (§ 850a ZPO), own net after § 850e ZPO, then the table of § 850c | `pfaendung.json` |
| 15 | Payout, exact in cents | § 107 GewO | |
| 16 | Employer side: flat taxes, 2 % Pauschsteuer, levies, KSA, accident insurance | §§ 37b, 40 to 40b EStG | `params.json` |

Traps:

- **January 2027 uses the 2026 PAP.** The BMF ordered this in its letter of 4 December 2026 until the final 2027 plan is published [O]. `pap(2027, …)` does that. The plan therefore still contains 2026 ceilings and the childless surcharge of 0.6 %, while the real contributions use the 2027 values. This is intended. When the final plan appears, wage tax changes from the date named there, and earlier months may have to be recalculated.
- The PAP estimates the contributions on its own. Do not feed the real contributions of step 9 into it.
- `sonstige Bezüge` need the expected annual wage (`JRE4`). Without the certificate of the previous employer, mark the Lohnkonto with `S`.
- A change of insurer, person group or contribution group inside a month makes two periods with ceilings of their own (`monthParts.ts`).
- A correction of a past month recalculates with the values of that month, and the difference goes into the current Beitragsnachweis or into a cancelled and newly sent one.

## 3. DEÜV reports

Source: [common rules § 28b SGB IV from 1 January 2027](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/GG_28b_01.2027.pdf) and its annexes [1](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/06Anhang_1_Anlage__1.pdf) (contribution groups), [2](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/GG_28b_01.2024_Anlage_2_GD.pdf) (reasons), [3](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/GG_28b_01.2024_Anlage_3_PGR.pdf) (person groups), [4](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/GG_28b_01.2027_Anlage_4_DSME.pdf) (records) [O].

### 3.1 Reasons

| Code | Report | Code | Report |
|---|---|---|---|
| 10 | Start of employment | 40 | Start and end in one report |
| 11 | Start after change of health fund | 49 | End by death |
| 12 | Start after change of contribution group | 50 | **Annual report** |
| 13 | Start for other reasons (after unpaid leave over a month, change of person group, change of payroll system) | 51 | Interruption: sick pay and other benefits |
| 17 | Start of parental leave | 52 | Interruption: parental leave |
| 20 | Immediate report | 53 | Interruption: military or other service |
| 30 | **End of employment** | 54 | One-time pay, separate report |
| 31 | End, change of health fund | 55 | Wertguthaben not used as agreed |
| 32 | End, change of contribution group | 56 | Difference amount in Altersteilzeit |
| 33 | End for other reasons | 57 | Separate report before a pension (§ 194 SGB VI) |
| 34 | End after a month without pay (§ 7 Abs. 3 SGB IV) | 58 | GKV monthly report, on request |
| 35 | End, strike longer than a month | 62, 63 | Change of personnel number, nationality |
| 36 | End, change of payroll system | 70, 71, 72 | Insolvency |
| 37 | End of parental leave | 92 | **Annual accident insurance report** |

Pairs that must be sent together: 31 + 11, 32 + 12, 33 + 13, 36 + 13.

### 3.2 What triggers a report and until when

| Event | Report | Deadline [O] |
|---|---|---|
| Start | 10 | With the next payroll, at most six weeks (§ 6 DEÜV) |
| Start in a sector of § 28a Abs. 4 SGB IV | 20 in addition | At the latest when work starts, to the pension data office |
| End | 30 | With the next payroll, at most six weeks (§ 8) |
| New fund, contribution group or person group | 31–33 and 11–13 | Six weeks (§ 12) |
| Pay moves into or out of the Übergangsbereich | No separate report; flag in the next pay report [J] | – |
| No pay for at least one calendar month because of sick pay, parental leave etc. | 51, 52, 53 | Two weeks after the end of the first calendar month (§ 9) |
| No pay for more than a month without such a benefit (unpaid leave) | 34, later 13 | Six weeks |
| Year end | 50 | With the next payroll, at the latest **15 February** (§ 10) |
| Accident insurance | 92 per employee (§ 28a Abs. 2a SGB IV), plus the Lohnnachweis per company (§ 99 SGB IV) | **16 February** |
| One-time pay with no later report in that year, with other contribution groups, or under the Märzklausel | 54 | Six weeks after payment (§ 11) |
| Minijob, short-term job | Same reasons, to the Minijob-Zentrale. Short-term jobs have no 50 but a 92 | As above |
| Minijob becomes a normal or Midijob employment, or the reverse | 31 and 11: the Einzugsstelle changes | Six weeks |

Sectors with an immediate report: construction, hotels and restaurants, passenger transport, haulage and logistics including platform delivery, fairground trade, building cleaning, trade fair construction, meat industry, prostitution, security, and hairdressing and cosmetics [O].

### 3.3 Keys

**Contribution group** = four digits in the order KV, RV, ALV, PV.

| | KV | RV | ALV | PV |
|---|---|---|---|---|
| 0 | none | none | none | none |
| 1 | general | full | full | full |
| 2 | – | – | half (employer only) | half (Beihilfe) |
| 3 | reduced | half (employer only) | – | – |
| 4, 5 | agricultural | 5 = Minijob flat rate | – | – |
| 6 | Minijob flat rate | – | – | – |
| 9 | voluntary, employer pays | – | – | – |

**Person group** decides about special rules. `sv.ts` calculates 101 (normal), 102 (trainee), 103 (Altersteilzeit), 105 (intern), 106 (working student), 107 and 111 (workshops for disabled people, youth welfare), 109 (Minijob), 110 (short-term), 112 to 114 (farm), 119 and 120 (pensioners), 121 (trainee under the Geringverdiener limit), 122 (training outside a firm), 123 (voluntary service), 127 (Inklusionsbetrieb), 190 (accident insurance only), 209 and 210 (private household). `keys.ts` knows what fits together; all others stop the run with a sentence instead of a wrong result.

### 3.4 Record structure

A file is `VOSZ` (header), `DSKO` (communication: sender, contact, Prod-ID, Mod-ID), any number of `DSME`, then `NCSZ` (trailer). Fixed length fields, `an` left aligned with blanks, `n` right aligned with zeros. Dates are `jhjjmmtt`.

**DSME**, fixed part of 559 characters, valid from 1 January 2027 [O]:

| Position | Field | Contents |
|---|---|---|
| 1–4 | KENNUNG | `DSME` |
| 5–9 | VERFAHREN | `DEUEV` |
| 10–24, 25–39 | ABSENDERNUMMER, EMPFAENGERNUMMER | Betriebsnummer, 8 digits, blanks |
| 40–41 | VERSIONS-NR | |
| 42–61 | DATUM-ERSTELLUNG | Date, time, microseconds |
| 62, 63 | FEHLER-KENNZ, FEHLER-ANZAHL | |
| 64–75 | VSNR | Insurance number, blank if unknown |
| 78–92 | BBNR-VU | Betriebsnummer of the workplace |
| 93–112 | AKTENZEICHEN-VERURSACHER | Personnel number |
| 113–127 | BBNR-KK | Health fund; for immediate reports the pension data office |
| 148–162 | BBNR-ABRECHNUNGSSTELLE | **The tax firm**, if it runs the payroll |
| 163–165 | PERSONENGRUPPE | |
| 166–167 | ABGABEGRUND | |
| 168–170 | STAATSANGEHOERIGKEITS-SC | |
| 171–177 | MM flags | `J`/`N` for DBME, DBNA, DBGB, DBAN, reserve, DBUV, DBKS |
| 182 | MM-UEBERMITTLUNG | `1` certified program, `5` fill-in tool, `6` audit |
| 184, 189, 211 | MM flags | DBSO, DBKV, DBST |
| 185 | KENNZ-STATUS | `1` spouse or child of the employer, `2` managing shareholder |
| 213–219, 220–227 | PROD-ID, MOD-ID | |
| 228–259 | DATENSATZ-ID | Unique, 32 characters |
| 275–306 | ID of the original report | For cancellations |
| 339–353 | HAUPTBETRIEBSNUMMER | Contribution debtor |
| 361 | KENNZEICHEN-KRANKENVERSICHERUNG | Short-term jobs: `1` statutory, `2` private |
| 460 | MM-GEMEINSAME-EINRICHTUNG | DBGE |
| from 560 | Building blocks | In the order of the flags |

| Block | Contents |
|---|---|
| **DBME** (147) | 5 cancellation, 6 Midijob flag 0/1/2, 7–14 from, 15–22 to (zeros for reasons 10–13), 23–24 days, 25 `E`, 26–31 pay in full euros, 32–35 contribution group, 36–44 Tätigkeitsschlüssel, 48 seasonal worker, 49–54 actual pay for the pension in the Übergangsbereich |
| **DBNA** (125) | Family name, first name, prefix, addition, title, flag for an official change |
| **DBGB** (120) | Birth name, birth date, sex (`M`, `W`, `X`, `D`), birth place and country |
| **DBAN** (133) | Country, postcode, town, street, number, addition |
| **DBUV** | Up to nine entries: reason, UV carrier, member number or Unternehmensnummer, tariff, hazard class, pay in full euros |
| DBSO | Immediate report: start date |
| DBKV | GKV monthly report: SV days, one-time pay, regular pay per branch in cents |
| DBST | Minijob: type of taxation, employer's tax number, employee's tax ID |
| DBGE, DBKS, DBFE | Joint institutions, miners and seafarers, errors |

Notes:

- The pay in DBME is the contributable pay up to the pension ceiling, in full euros, summed over the period and not yet reported before.
- Minijob with pension contributions: report the pay on which pension contributions were paid, so at least the **minimum base of 175 € a month** (common rules and Geringfügigkeits-Richtlinien 2026). Take `basis` of the RV line, not the gross pay.
- Short-term job: group 0000 and pay 0.
- A Minijobber on sick leave after the continued pay has ended is reported with 34, not 51.
- A wrong report is cancelled (`KENNZ-STORNO = J` with the original values) and sent again.
- From 2027 changes of company data go through a new XML dialogue (DXBD to the employment agency, DXBE back) instead of a fixed length record.
- The official check programs (Kernprüfprogramme) are free. How to run them on our files: 5.3.

## 4. Beitragsnachweis and due dates

### 4.1 Rules

[Common rules from 2026](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/beitragsnachweise/GG_BNA_202601.pdf) [O]:

- One per fund and month, under the Hauptbetriebsnummer. No split between east and west any more.
- Also with zero amounts, as long as insured employees or Minijobbers are registered. Otherwise the fund estimates.
- The half care rate (group 0002) is reported **under 0001**. Childless surcharge and child discount are inside 0001 as well. The additional KV rate always has its own position.
- A permanent Beitragsnachweis exists for constant amounts.
- It counts as an enforceable notice, so it must equal the journal to the cent.

### 4.2 Record BW02

[Layout](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/beitragsnachweise/Beitragsnachweis_BW02_012026.pdf), valid from 1 January 2026, fixed length 678, `VERFAHREN = BWNAC` [O]. Every amount is a sign (`+`/`-`) followed by 11 digits in cents; the position is that of the first digit, the sign is one before.

| Position | Amount | `SvLine.gruppe` |
|---|---|---|
| 139 | KV general | 1000 |
| 151 | KV increased, historic | – |
| 163 | KV reduced | 3000 |
| 175 | PV | 0001 |
| 187 | RV full | 0100 |
| 199 | Additional KV rate, compulsory members | ZBP |
| 211 | ALV full | 0010 |
| 223 | RV half | 0300 |
| 235 | Insolvenzgeldumlage | 0050 |
| 247 | ALV half | 0020 |
| 259, 271 | U1, U2 | U1, U2 |
| 283 | KV flat rate, Minijob | 6000 |
| 295 | RV flat rate, Minijob | 0500 |
| 319 | Subtotal | |
| 331, 343 | Voluntary KV and PV | 9000, PVF |
| 355 | Refund (AAG) | |
| 367 | Additional KV rate, voluntary members | ZBF |
| 379, 391 | Free amounts | |
| 403 | Total | |
| 648 | 2 % Pauschsteuer, Minijob | St |

Other fields: 104 type (`0` normal, `1` permanent), 107–121 Hauptbetriebsnummer, 122–137 period, 414–449 record ID, 450–577 name and address of the employer, 628 `S` for a cancellation, 646 `E`, 659–678 tax number for the Pauschsteuer.

The refund position is normally empty: refunds are applied for with the AAG procedure and paid or credited by the fund.

### 4.3 Due dates

There is no fixed day of the month. The often quoted "25th" is wrong in most months.

1. **Payment**: third-last bank working day of the month in which the work was done, in the expected amount. The rest is due with the next month (§ 23 Abs. 1 SGB IV) [O].
2. Alternative: pay the amount of the previous month and settle the difference next month. One-time pay of the previous month is left out of that amount.
3. **Beitragsnachweis**: two working days earlier. It must be there at 0:00 of the **fifth-last bank working day**, so in practice send it the day before (§ 28f Abs. 3 SGB IV and common rules no. 11) [O].
4. 24 and 31 December are not bank working days. Regional holidays count if they apply at the seat of the fund, not of the employer [O].

2027, day of the Beitragsnachweis / day of the payment. Calculated by us and equal to the [table of the AOK](https://www.aok.de/fk/tools/weitere-inhalte/beitraege-und-rechengroessen-der-sozialversicherung/faelligkeit-der-sozialversicherungsbeitraege/werte-2027/) [T]:

| Jan | Feb | Mar | Apr | May | Jun | Jul | Aug | Sep | Oct | Nov | Dec |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 25/27 | 22/24 | 23/25 | 26/28 | 25/27 | 24/28 | 26/28 | 25/27 | 24/28 | 25/27 | 24/26 | 23/28 |

Funds seated where Corpus Christi (27 May 2027) is a holiday: May 24/26.

Late payment costs 1 % per started month on the amount rounded down to 50 € (§ 24 SGB IV) [O]. The Minijob-Zentrale has the same dates; private households pay on 31 July and 31 January.

## 5. The other procedures of the social security bodies

All of them need a certified program or the portal.

| Procedure | Purpose | Essentials |
|---|---|---|
| **eAU**, § 109 SGB IV | The employer fetches the sick note from the fund | [Rules from 2027](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/eau/gemeinsame_grundsaetze/28.01.2026_Grundsaetze_eAU_BA_AG_JC_ab_2027_01_01.pdf), XML version 3.0.0. Only for a concrete case after the employee has reported sick; no blanket queries. Answers: 1 wrong fund, 2 sick note, 3 hospital, 4 not there yet, 5 rehabilitation, 6 special case, 7 being checked, 8 other proof, 9 forwarded. A request makes sense from the day after the day the note was due. 4, 7 and 9 are interim: the fund answers again by itself if the note arrives within 14 days (4, 9) or 28 days (7). Private patients and foreign doctors still hand in paper [?] |
| **EEL**, § 107 SGB IV | Pay data for sick pay, maternity pay and child sick pay, and the count of earlier illness | [Rules 13.1](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/eel/grundsaetze/GG_EEL_V13.1_06.05.2025.pdf), description 13.4 from 2027. Reasons 01–04, 11, 12, 21, 22 … pay data; 41 query of earlier illness; 42 query of the end of the benefit; 51 contributable amount; 61, 62, 66, 67, 71, 72 answers; 73 released days; 88 cancellation. The earlier illness query is not available for Minijobbers and private patients |
| **AAG**, § 2 AAG | Refund of continued pay (U1) and maternity pay (U2) | Electronic application to the fund, [description 2.4](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/aag/VB_AAG_Vers._2.4.pdf). U1 applies to employers with up to 30 employees and refunds up to 80 % depending on the chosen rate, U2 applies to all and refunds in full. Possible as soon as the pay was paid |
| **A1**, §§ 106, 106a SGB IV | Certificate for work abroad | [Rules from 2027](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entsendung_a1/106/grundsaetze_9/GG_nach_106_SGB_IV_20270101_genehmigt.pdf). The answer comes within three working days after the check. Goes to the fund, to the pension insurance for private patients, or to ABV |
| **UV** | Lohnnachweis per company | Master data query with member number and PIN, then the yearly statement with pay, hours and number of insured per hazard class |
| **rvBEA, BA-BEA** | Pension data requests, work certificates for unemployment benefit | Answered from the wage records |
| **Kurzarbeitergeld** | Application and settlement list to the employment agency, also for seasonal work and transfer companies | KEA 1.0.2, voluntary for employers and an extra module in the certification |

For the typing mode, OpenKanzlei needs the values and a reminder for each of these, not the records.

### 5.1 The records as files

`/lohn-meldungen`, tab Dateien, builds the records from what is open and checks them with the published field rules. Sending them is built and waits for the ITSG test, see 5.5.

| Records | Rules from | Built by |
|---|---|---|
| VOSZ, DSKO, NCSZ, DSME with its blocks, DSVV, DSFZ, BW02, BW03, DSER, DSLW with its blocks | gkv-datenaustausch.de, the documents in `meldesaetze.json` [O] | `tools/svRecords.ts` |
| DSAB (Arbeitsbescheinigung), DSNE (Nebeneinkommen), DSEU (Arbeitsbescheinigung for other states) | arbeitsagentur.de, version 4.6, `bea.json` [O] | `tools/svRecords.ts … bea` |
| DSTV (Teilarbeitslosengeld, voluntary unemployment insurance, XML 1.0.0, code AXL) | [Schemas](https://www.arbeitsagentur.de/datei/xsd-dateien-dstv-1-0-0-ab-01-01-2025_ba050786.zip) of the Bundesagentur, `sv-schemas.json` [O] | `tools/svSchemas.ts` |
| DSAS (master data query), DSLN (Lohnnachweis) | [DGUV, Verfahrensbeschreibung 2.4](https://www.dguv.de/medien/inhalt/versicherung/uv-meldeverfahren/verfahrensbeschreibung_neu/verfahrensbeschreibung_2-4/vb-ln_2_4.pdf) with Anlagen 1 to 3, `lohnnachweis.json` [O] | `tools/svRecords.ts … uv` |
| DSVZ (pensions paid by the firm, 5.03), DSZK (account of the payer, from 2027) | gkv-datenaustausch.de, `zahlstellen.json` [O] | `tools/svRecords.ts … zmv` |
| Number of children for the care insurance (DaBPV 1.0.0): subscription, its end, question about the past | [Schemas](https://www.dsrv.info/PUEG) of the Datenstelle, [Grundsätze, Verfahrensbeschreibung 01.00.00 and Fehlerkatalog V04](https://www.gkv-datenaustausch.de/abrufverfahren/elterneigenschaft/elterneigenschaft.jsp) [O] | `tools/svSchemas.ts` |
| Applications for A1 of every kind (3.0.0) with exception agreement and cancellation | [Schemas and error lists](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entsendung_a1/xml_schemata_fehlerkataloge/A1A-106_V_3_0_0_Stand_30072026.zip), `sv-schemas.json` [O] | `tools/svSchemas.ts` |
| Applications under the social security treaties (SVA, § 106c SGB IV, 2.0.0): 23 states and Québec | [Schemas](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/sva_verfahren/xml_schemata_fehlerkataloge_1/106c_V_2_0_0.zip) [O] | `tools/svSchemas.ts` |
| Unbedenklichkeitsbescheinigung | [Schemas of 1 July 2026](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/unbedenklichkeitsbescheinigung/vb_anlagen_1/UB_20260701.zip) [O] | `tools/svSchemas.ts` |
| Query of the insurer in charge (§ 28a Abs. 3e SGB IV, 1.0.0) | [Schemas](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/abfrage_krankenkassen/xml_2/XML_Schemata_GG.zip) [O] | `tools/svSchemas.ts` |
| Pay data on request, DXEB of rvBEA (3.0.0) in its head AGTOSV | [Schemas](https://www.dsrv.info/SharedDocs/Downloads/DE/20_Unsere_Verfahren/01_nationaler_Datenaustausch/03_Arbeitgeber/10_Downloads_Services/02_A1_GML_rvBEA/rvBEA_Schemata_ab_01_01_2025) and Datenfeldbeschreibung of the DSRV [O] | `tools/svSchemas.ts` |
| DXBD (1.0.0), request for a sick note (eAU 3.0.0), claim for Kurzarbeitergeld ([KEA 1.0.2](https://www.arbeitsagentur.de/datei/unterlagen-kea-datensatz-1-0-2_ba054773.zip)) | The published XML schemas, `sv-schemas.json` [O] | `tools/svSchemas.ts` |

- **Checks.** Every finding carries the error number of the catalogue. Rules only the receiver can check are left out: its own numbers, earlier messages, official addresses.
- **Left empty.** `PROD-ID` and `MOD-ID` in every record: the ITSG gives them out after its test. Sending puts them in once they are in the settings.
- **DSBD** is gone since 1 January 2027, DXBD takes its place. **DSAE** and **DSKK** never come from an employer: benefit payers and insurers send them.
- **Not built.** Nothing closes the account of a payer: DSZK of 18 August 2026 knows a first notice (01), a change (02) and the withdrawal of either.
- **rvBEA** ([Verfahrensbeschreibung](https://www.dsrv.info/SharedDocs/Downloads/DE/20_Unsere_Verfahren/01_nationaler_Datenaustausch/03_Arbeitgeber/10_Downloads_Services/02_A1_GML_rvBEA/Verfahrensbeschreibung_rvBEA), Grundsätze for §§ 108 and 108a SGB IV valid from 1 January 2026). The request (DXAR) names the months and the values, the answer repeats its id, insurance number, company number and version, and gives every value asked for, zero included. A month without values gets a reason, one reason may cover the whole request; which reasons are allowed depends on the use. Time: one working day, for Elterngeld the next payroll. After 30 days (Elterngeld 42) nothing is taken any more. No cancellation. The employer has to look for requests once a week. A registration was needed in the pilot of 2021 and 2022 only. The annex for Elterngeld already names version 4.0.0 of DXEB; the public schema is 3.0.0.
- **GML57.** The same record asks for the notice with reason 57. The answer is the notice, or a reason when there can be none.
- **A1, who gets it.** The insurer for everybody with statutory health insurance, Minijobs too; otherwise the pension insurance or the professional scheme (ABV). Several states and exception agreements go to the DVKA, 93121302.
- **SVA.** What is asked differs by treaty, `svaKinds.ts`. A posting goes to the insurer that collects the pension contributions, without such contributions to the DVKA for eleven of the states and on paper to the Deutsche Rentenversicherung Bund for the others; exception agreements and extensions go to the DVKA. The reasons the receiver would refuse for are shown before, in its words (`ablehnungen-ausland.json`): the rules want them shown word for word.
- **EEL, which month.** The last settled month before the benefit; ill in a month with short-time work or Qualifizierungsgeld: the last one without it, whose two forerunners stay as they were (Verfahrensbeschreibung 13.4, 3.5.3). The Rentenversicherung gets the month before short-time work only for a fixed salary. A certificate for sick leave of a child names the days off and the pay lost on them alone.
- **EEL, cancellation.** Reason 88 names the id and the file number of the first record, carries the name in DBSD and has no other block, not even DBNA (Anlage 2, DSLW214). A change of the tax class alone, or a notice given later, cancels nothing (3.4.4). What was sent is compared with today, `requestChanges.ts`; somebody decides.
- **EEL in a transfer company:** mark 3 with DBTK (Verfahrensbeschreibung 13.4, 3.5.3 and 3.17): the last settled month as it was, gross and net of period 1 stay empty (Anlage 1, DBAE072 and DBAE083), the block names Soll, Ist, the benefit and the free supplement. When that month had none, the amounts come from the month of the illness. DBZA wants more than 0 hours, so hourly pay with every hour lost goes out as fixed pay. Qualifizierungsgeld has mark 4.
- **Receivers of EEL.** The Unfallversicherung is reached through 22672327 with the Institutionskennzeichen in `unfalltraeger.json`, the farmers' insurance through 47056789, the Rentenversicherung through 66667777, the Bundesagentur through 76641777.
- **Professional schemes, assumed pay.** Published by the ABV on the portal of the insurers: [Meldungen für Kurzarbeiter](https://www.informationsportal.de/wp-content/uploads/174_ABV-Information-Kurzarbeitergeld_1.0.pdf) (20 May 2020) and [Rundschreiben Meldeverfahren 1.17.2](https://www.informationsportal.de/wp-content/uploads/document__21347__ABV-Rund-1.17.2.pdf), 4.3.2.5, 4.3.2.6 and 4.9. Paid and assumed pay go in one sum (80 % of the lost pay, up to the ceiling; in partial retirement the Unterschiedsbetrag), the employer alone bears the share on the assumed part at the full rate (§ 163 Abs. 5 and 6, § 168 Abs. 1 Nr. 1a and 6, § 172a SGB VI). LGA-FIKTIV is 1 when nothing else was paid. An early end of the agreement counts as one-time pay and is left to the user. For a quarantine 4.10 calls it unsettled whether § 57 or § 58 IfSG holds.
- **BEA** ([Verfahrensbeschreibung](https://www.arbeitsagentur.de/datei/verfahrensbeschreibung-ba-bea-ab-2025_ba051449.pdf) of 1 September 2026). No cancellation: a later record replaces the first. DSAB lists the pay liable to unemployment insurance for twelve months, 24 when fewer than 150 days of them had pay or the employee asks for it; a month of short-time work counts with the pay it would have brought, also when every hour was lost (§ 151 Abs. 3 Nr. 1 SGB III, FIBGR 2); DSEU the whole gross pay in the months of the letter, parted at every day without pay. During Krankengeld and longer absences there is no pay to report. KNAPPRV stays empty in DSEU and DSNE.
- **Same illness (§ 3 Abs. 1 EFZG).** Payroll and staff department count alike, `core/hr/sick.ts`: six weeks in all until six months without this illness or twelve months since its first day. With Kurzarbeitergeld in the month only the hours that were paid count for the refund (§ 4 Abs. 3 EFZG, § 1 AAG).
- **AAG.** One claim for each illness, ban or protection period. The claim to a farmers' insurance goes to the insurer that collects the levies. Changed pay cancels the old claim (DSER, KENNZV 1) and makes a new one.
- **Transfer-Kurzarbeitergeld** (§ 111 SGB III; [Fachliche Weisungen of 4 May 2026](https://www.arbeitsagentur.de/datei/dok_ba036500.pdf), Hinweise zum Antragsverfahren 12/2025, Merkblatt 8c 01/2026, forms Kug 207 and Kug 208 of the [download page](https://www.arbeitsagentur.de/unternehmen/downloads-unternehmen)). Twelve months for the unit at most, no extension; who joins later gets what is left of them. No third of the staff (§ 96) and no refusal after a dismissal: § 111 Abs. 9 takes in the rules of Kurzarbeitergeld only without these. Registered as looking for work and profiled before the change; a profiling made up for within a month pays from the day after it. Ill in the unit: the benefit goes on for as long as pay would; ill before: § 47b Abs. 4 SGB V. Public holidays and leave are paid by the employer; when a holiday is paid at the level of the benefit (§ 2 Abs. 2 EFZG), its full pay counts in the Soll- and in the Ist-Entgelt (Hinweise 11.4). Who bears the contributions on that holiday pay is not settled here: the program takes the ordinary shares. A claim has no Arbeitsausfall-Nummer, no staff in all and no new hires; in KEA the number is TK- with six digits, and only name, insurance number, pay, hours and benefit call for a correction.
- **KEA** asks for the day a notice was given, an agreement made or a pension applied for. The employee's record has a field for it.
- **Corrected claims in KEA** (Grundsätze 1.0.2, 4.3) name everybody of the last list again and mark whose data changed. Somebody claimed by mistake stays on the list with zero. The program keeps the list of each claim (`payShortTimeClaims.list`) and compares. A claim noted before has none and is corrected with the Agentur.
- **Withdrawing a request for a sick note** (Verfahrensbeschreibung eAU 3.1.3) is allowed until the last answer; 4, 7 and 9 are interim. The program offers it for 28 days when the illness is gone or began on another day. After an interim answer a new request waits 14 days (4) or 28 days (7).
- **Account of the payer.** A change names the day it holds from; the settings of the files ask for it, a day that has passed becomes the day of the file. Only the parts that changed go out, also the postal address (DBKO) and the mandate (DBSL, which ends after six days at the earliest). The account is withdrawn when every notice to that insurer was.
- **DaBPV** (§ 55a SGB XI). One subscription per person and employer, for everybody who pays into the care insurance here, and for recipients of a pension once the insurer has told the payer to. The Bundeszentralamt tells every change until it is ended. Sender, employer, tax number or birth date changed: the old one ends first, the new one follows a day later (Grundsätze 2.7). A file holds 100. Nothing is asked for a time without contributions here, and nothing before July 2023. An answer is taken over only when somebody says so; what the program has already is noted by itself. Own proofs come first (3.2.2).
- **Moments** in records and in the files for the audit are German time, without a zone (`localTime` in `src/core/dates.ts`).

### 5.2 Lohnnachweis for the accident insurance

From the Verfahrensbeschreibung 2.4, chapter 3 [O]:

- Pay counts per person and year up to the Höchstjahresarbeitsverdienst of the statutes, without cutting it for part of a year, rounded to whole euros per person. The law sets twice the Bezugsgröße unless the statutes say more (§ 85 Abs. 2 SGB VII). The program asks for the amount once somebody is above that.
- Hours are those worked, without leave, sickness and public holidays, rounded up per person.
- Only people with insured pay count. Every class of the firm appears, also with zeros.
- Query and proof share one Vorgangs-ID, made by the employer's program. The query is due in December at the latest, the proof on 16 February.
- Unternehmensnummer: check digit on place 12, weights 4 and 9 over the first eleven digits, 10 minus the rest of the sum divided by 10.
- The single list per person has to be kept. It is a sheet in the Excel file.

### 5.3 Running the official check programs

The insurers, the pension insurance, the accident insurance and the Bundesagentur publish the programs that check incoming records. They are free and need no registration: `download.gkv-ag.de` offers them to software makers to build in, the pension insurance grants a right of use without limit or charge [O]. Handing them on is not allowed, so they never go into this repository.

**Result on 30 December 2026 [T].** Every file of the demo passes, and the files of the tests except those that are wrong on purpose or bear a later day. Before that the programs had found these mistakes, now fixed: the block with the name in a cancelled DSLW, KNAPPRV in DSEU, fields of the A1 applications that `tools/svSchemas.ts` had lost, the mark for the Übergangsbereich in DXEB, three fields of the yearly notice for the accident insurance (reason 92), activity keys that do not exist.

| Archive | Version | Records |
|---|---|---|
| `DUA.jar` | 5.1.2 | DSME, DSKO |
| `BNA.jar`, `BNZ.jar` | 5.1.0, 2.6.6 | BW02, BW03 |
| `AAG.jar`, `EEL.jar`, `ZMV.jar` | 2.4, 13.0.5, 7.0.1 | DSER, DSLW, DSVZ and DSZK |
| `ALG/` with `Kernpruefung.jar` and `data` | 260801 | DSAB, DSEU, DSNE |
| `UVL/` | Kernprüfung for the Lohnnachweis | DSAS, DSLN |
| `A1V.jar`, `XBD.jar`, `rvBEA.jar` | 5.1.2, 5.1.3, 5.1.0 | A1, DXBD, DXEB |
| `EAU.jar` | 3.0.0 | request for a sick note |
| `eubp/tool.jar`, `eubp/eubp_V3.5.0.xml` | euBP-Datentool | both files of euBP |
| `jaxb/` | jakarta.xml.bind 4 with its runtime | read by the archives of the pension insurance |
| `KEA/` | the schemas 1.0.2 | KEA has no program, only schemas |

**How to repeat it.**

1. Put the archives under these names into `box/lib`, in a folder outside the repository.
2. `bun test/payroll/official/files.ts box/files` writes what the demo could send. Made-up numbers stand in for `PROD-ID` and `MOD-ID`.
3. Copy `Check.java` and `run.sh` from `test/payroll/official` into `box`.
4. The programs are foreign code, so they run without a network, without rights and without a view of the home folder:

```sh
docker pull eclipse-temurin:21-jdk-alpine && docker tag eclipse-temurin:21-jdk-alpine openkanzlei-svcheck
docker volume create openkanzlei-svcheck
tar -C box -cf - . | docker run --rm -i --network none -v openkanzlei-svcheck:/in openkanzlei-svcheck sh -c 'tar -C /in -xf -; chmod -R a+rX /in'
docker run --rm --network none --hostname localhost --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --memory 2g --pids-limit 300 --user 65534:65534 -v openkanzlei-svcheck:/in:ro openkanzlei-svcheck sh /in/run.sh
docker volume rm openkanzlei-svcheck && docker rmi openkanzlei-svcheck eclipse-temurin:21-jdk-alpine
```

Each line names file, line, record, return code and messages. 0 is right, 1 a hint, 2 and 3 errors, 4 a technical fault, 5 an error of the character check, 6 a breach of the schema. The programs compare with the day they run on: a file with a later day of creation is refused.

### 5.4 Answers of the receivers

The tab Dateien reads the files the receivers send back, decrypted. `src/core/payroll/svAnswers.ts` parses them in the reading thread, at most 30 MB and 20,000 records. Each answer is kept once in `payAnswers`, goes to the record it names, and changes nothing until somebody takes it over.

| Answer | Rules from | What can be taken over |
|---|---|---|
| Any record with DBFE at its end; error answers in XML | DSxx descriptions, SVTOAG schemas [O] | The notice, certificate or statement is open again |
| DSVV | DEÜV, Anlage 9.4 [O] | Insurance number |
| DSKK (01 to 07) | [Gemeinsame Grundsätze § 28b SGB IV, Anlage 6](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/deuev/gg/GG_28b_01.2026_Anlage_6.pdf), `antworten.json` [O] | GKV-Monatsmeldung to be made, totals of several jobs |
| DSRA | [AAG, Anlage 4, 1.8](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/aag/VB_AAG_Vers.1.8_Anlage_4.pdf), `antworten.json` [O] | Nothing; the decision stands beside the refund |
| DSLW (61, 62, 66, 67, 71, 72, 88) | EEL, Anlage 1 [O] | The same illness for periods that count, the daily sick pay for wage type 6031 |
| eAU 3.0.0 | Schema SVTOAG, `sv-answers.json` [O] | Note received, new end of the illness |
| Answers to SVA | Schema SVTOAG, [Hinweistexte of the refusal](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/sva_verfahren/verfahrensbeschreibung_4/Anlage_2_-_Ablehnungsgruende__106c_SGB_IV.pdf) in `ablehnungen-ausland.json` [O] | The certificate goes to the documents of the person |
| Unbedenklichkeitsbescheinigung 2.0.0, query of the insurer 1.0.0 | Schemas SVTOAG [O] | The certificate as PDF; the insurer goes into the record of the person |
| Requests of rvBEA (DXAR 3.0.0) | Schema SVTOAG of the DSRV [O] | The certificate is prepared at once, or the notice 57; a reason goes back when nobody fits |
| A1 3.0.0 | Schema SVTOAG, [Hinweistexte](https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber/entsendung_a1/106/verfahrensbeschreibung_11/Anlage_-_Hinweistexte_Ablehnung_A1_ab_20250101.pdf) [O] | The certificate goes to the documents of the person |
| DXBE (B01 to B06), since 2027 instead of the answers to DSBD | Schema of the Bundesagentur [O] | Notice closed, Wirtschaftsunterklasse |
| DSVZ with DBKZ | Zahlstellen-Meldeverfahren 5.03 [O] | Duty to pay contributions, highest amount, allowance |
| Answers of the DaBPV (RPA) | Schema SVTOAG of the Datenstelle, `sv-answers.json` [O] | Number of children and parenthood from a day on (`childCount`), with the closed months calculated again |

- **ELStAM.** Mein ELSTER shows the list and changes on screen. Neither the pages for employers nor the FAQ of elster.de (24 August 2021) name a file to export; the schema of the change list is part of ERiC, behind a login. So no list is read, the comparison by hand stays. Checked on 30 December 2026.
- **KEA and the accident insurance.** The Bundesagentur describes its answers to KEA in words only. Answers with the master data (DSSD) are not read.
- **Encryption.** Files come in PKCS#7. The program decrypts them if the certificate of the sender is stored in it, see 5.5.

### 5.5 The way out and back

Built from the published documents, tested against our own counterpart and the openssl command line. **No message has ever gone to a real server, a test server included.** Sending stays off until both numbers of the ITSG, a certificate and the list of receivers are there.

| Part | Document | Version | Code |
|---|---|---|---|
| Order record, 348 characters | [Anlage 2, Auftragsdatei](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_2_-_Auftragsdatei.pdf) [O] | valid from 1 January 2025, as of 10 October 2024 | `orderRecord.ts` |
| Signing and encrypting | [Anlage 16, Security-Schnittstelle](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_16_-_Security_Schnittstelle.pdf) [O] | valid from 1 January 2026, as of 2 September 2025; the one in force on 1 January 2027 | `cms.ts`, `certificates.ts` |
| Envelope eXTra | [Anlage 3](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_3_-_eXTra.pdf) and the [schemas](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_13_-_Anhang_Schemadaten.zip) of Anlage 13 [O] | valid from 1 January 2027, as of 25 September 2026; schemas 1.0.2 | `extra.ts` |
| Codes of the procedures | [Anlage 4](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_4_-_Verfahrenskennungen.pdf) [O] | valid from 1 January 2027, as of 25 September 2026 | `procedures.ts` |
| Servers | [Anlage 13, GKV](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_13_-_GKV-Kommunikationsserver.pdf) and [Anlage 17, DSRV](https://www.gkv-datenaustausch.de/media/dokumente/standards_und_normen/technische_spezifikationen/Anlage_17_-_KomServer_RV.pdf) [O] | valid from 1 January 2027, as of 25 September 2026 | `procedures.ts`, `post.ts`, `fetch.ts` |
| Certificate request, key list | [Trust Center](https://www.itsg.de/produkte/trust-center/zertifikat-beantragen/), short guide for OpenSSL, [public lists](https://www.itsg.de/produkte/trust-center/oeffentliche-zertifikate-und-verzeichnisse/) [O] | read on 30 December 2026; list annahme-rsa4096.agv of 4 December 2025 | `request.ts`, `trustcenter.json` |

The code lies in `src/core/payroll/transport` and `src/server/modules/payroll/transport`. The documents and schemas are not in the repository: they name no licence that would allow it.

- **Algorithms.** RSA with 4096 bits, signature RSASSA-PSS and key transport RSAES-OAEP, both with SHA-256, content AES-256-CBC. Order: gzip, sign, encrypt. Anlage 16a (post-quantum) is for trials only; productive certificates follow from 1 December 2028.
- **Chain.** The certificates of the root (PCA 50 and 5A) are pinned by fingerprint. The published list was read with all 44 certificates, and each of its 39 receivers leads to one of them.
- **Revocation list.** The Trust Center publishes it as a file, [sperrliste-ag-rsa4096.crl](https://trustcenter-data.itsg.de/agv/sperrliste-ag-rsa4096.crl), signed with RSASSA-PSS and new every week [O]. An administrator reads it in; an older one replaces no newer one. The same holds for the list of receivers. Nothing is fetched by itself.
- **The certificate belongs to a Betriebsnummer.** The one of the firm serves only clients an administrator has released, and only for the numbers the client had then. The key never leaves the server and is stored sealed. An older certificate loses its force once a newer one is issued (Anlage 13, 3.2.6, error E305) [O].
- **Never twice.** The sending is written down before the call. Without a clear answer it counts as open, is not repeated, and somebody decides after asking the receiver. The database allows one live sending per file. Only an E code of eXTra or a SOAP fault of the client counts as a clear refusal; everything else stays open.
- **What went out is kept as it was.** At the moment of sending the program copies every record. The mark, a later change, a refusal and a cancellation work from the copy. A record that is out does not go into the next file, unless it was refused or somebody asks for it once more; then it gets a new id.
- **After a backup is brought back** nobody knows what went out since. Live sending waits until an administrator confirms the last number of every row of files.
- **Fetching.** An answer is decrypted and stored first and acknowledged after that. Between two queries the server wants 15 minutes, in the test one. Answers stay there for 42 days. The DSRV hands out ten files at a time. The answers to eAU lie in a box of their own. The receipt names the response ID of the package (Anlage 17, 1.4.1), the plug-in BusinessProcess the file of ours it belongs to. Messages to the DSRV carry `Procedure` and `DataType` in the transport header too (Anlage 17, table 1) [O].
- **Whose answer it is.** First by our own record or the tracking ID, then by a company number an administrator has released for exactly one client. Everything else waits in a list of the firm; its content goes after 90 days.
- **Files of strangers** are decrypted, checked, unpacked (30 MB, one file) and read in the thread for such files, with its limits. The signer has to be in the list of receivers and be the sender the file names. A file that does not open is kept as it came and stops no other.
- **Two offices cannot be reached.** The list of receivers has no certificate for 22672327 (DGUV) and 76641777 (Bundesagentur, benefits), as of 30 December 2026. It has 95783331 and 76665732; whether they take the files for the first two is open [?]. The page says so.
- **Checked with xmllint** against the published schemas 1.0.2: every request we build, the answer to a sending and the answer to a status query.
- **One published schema does not compile.** `Statusanfrage_res-plugins-1.0.2.xsd`, in the ZIP for Anlage 13 and in the common profile on extra-standard.de alike, and with it `Statusanfrage-response-envelope-1.0.2.xsd`. Reason: lines 104 to 110, type `ContactsType`, an extension with `<xs:attribute name="version" use="prohibited">` that gives this attribute a type of its own. xmllint (libxml2) says "The content is not valid. Expected is (annotation?)". Without these seven lines, in a private copy, it compiles, and both published samples and the answers of our counterpart are valid. No other validator was tried. `test/payroll/transport.test.ts` does this when `SV_XSD` names the folder `xsd_mtom`.
- **Open [?].** Whether the servers show a TLS certificate of a public authority. Whether gaps in the file numbers matter when a file was written and not sent.

## 6. euBP: digital audit

§ 28p Abs. 6a SGB IV: wage data go to the pension insurance electronically, from a certified program [O]. The SV-Meldeportal cannot do this.

**The format is public, only the way in is closed.** Everything needed to build the files is free on the [euBP page](https://www.deutsche-rentenversicherung.de/euBP) [O], without an account:

- [Grundsätze from 1 January 2025](https://www.deutsche-rentenversicherung.de/SharedDocs/Downloads/DE/Experten/Arbeitgeber-und-Steuerberater/elektronisch-unterstuetzte-betriebspruefung/grundsaetze_uebermittlung_01012025.pdf?__blob=publicationFile&v=3) with Anlage 1 (records for wages) and Anlage 2 (records for the books), version 3.5.0. Version 3.6.0 applies from 1 October 2027.
- The [euBP-Datentool](https://www.deutsche-rentenversicherung.de/SharedDocs/Downloads/DE/Experten/Arbeitgeber-und-Steuerberater/elektronisch-unterstuetzte-betriebspruefung/euBP_datentool.zip?__blob=publicationFile&v=17), a program for Windows that shows and checks a file. It contains the field rules with their error numbers as XML. `tools/eubp.ts` turns that XML into `src/data/lohn/eubp-3.5.0.json`; run it again for 3.6.0.

What the documents say:

| Question | Answer |
|---|---|
| Form | Text with fixed positions, one record per line, at most 100 MB and 500 people per file. Wages and books in separate files, books one file per fiscal year |
| Books | Part of the procedure (no. 2.4.2): the fiscal years that cover the audit period. They have to come through a certified payroll program, interface or module too (no. 3.2) |
| What only a certified program can fill | `PROD-ID` and `MOD-ID` in record DSKO, given out by the ITSG. The files of OpenKanzlei leave them empty and are complete otherwise. When a file goes out, the numbers from the settings are filled in |
| When | Audit announced; also on a change of the program or the provider (§ 28p Abs. 6b SGB IV) |
| Character set | Not named in the public documents. We write ISO 8859-1, one byte per position [J] |

**The way out.** Public, and the same as in 5.5: server of the DSRV, codes `EBE` for wages and `EBF` for the books (Anlage 4 and 17) [O]. The rules of their own, from the Grundsätze (6.3 to 6.6) and Anlage 5 (4.1, 7.1, 8.4):

| Rule | Source |
|---|---|
| Several files are one shipment. All name the whole period, only the last one has `KENNZSEKO` = J. The books of all years belong into one shipment | Anlage 5, 4.1 [O]. The example in Grundsätze 6.3.3.2 names a period of its own for each year of the books; we follow the text of Anlage 5, with which a cancellation has one period to name [?] |
| A shipment is told apart by procedure, sender and employer. We count the file numbers the same way, for each client by itself | Anlage 5, 4.1 for the shipment [O]; for the numbers our reading, Anlage 1 says "without a gap for each receiving office" [J] |
| A cancellation and a refused file use up a number as well | Grundsätze 6.6 [O] |
| After an error on VOSZ, such as a wrong number, the count begins at 1 again | [J] |
| Once a shipment is complete, only a cancellation is taken (`DAFE253`), until the data are deleted there (status E/F 90, 91, 92, 95) | Anlage 5, 7.1 and 8.4 [O] |
| A refused last file deletes the whole shipment. A refused file before it needs a cancellation first (`DAFE254`) | Anlage 5, 8.4 [O] |
| A cancellation consists of VOSZ, DSKO, DSST and NCSZ, with the period, the numbers and the reason of the shipment | Grundsätze 6.6, Anlage 5, 4.1 [O] |

The program holds to this order, before writing and again before sending (`transport/audit.ts`). It reads the protocol, the status messages with the corrections of notices, and files the result of the audit (PDF, code `EBP`) with the documents. Tested against our own counterpart only.

**Exemption.** On request the pension insurance does without the transmission, by the Grundsätze for periods until 31 December 2026 (§ 126 SGB IV). It [announced on 21 December 2026](https://www.deutsche-rentenversicherung.de/RheinlandPfalz/DE/Presse/Meldungen/2026-12-21_euBP_Fristverlaengerung) that this is extended by one year to 31 December 2027 and that existing exemptions need no new application. The law is promulgated: § 126 SGB IV in the wording of the Pflegeneuordnungsgesetz (BGBl. 2026 I Nr. 438 of 30 December 2026). Employers whose payroll runs only in OpenKanzlei need this exemption. Once it ends, the data have to go out through a certified program: either OpenKanzlei passes the check of the ITSG, or the payroll moves to a program that has. The contents of the files are not the obstacle.

The exemption for electronic wage documents (§ 8 Abs. 3 BVV) is a different one. The same law extends it to 31 December 2027 too. Plan with electronic documents from January 2028 at the latest.

## 7. Wage tax

### 7.1 ELStAM

Register the employee with tax ID, date of birth and the flag for the main employer, fetch changes **every month**, apply them until new data or the end of employment, and show them on the pay slip. That is how they become legally effective towards the employee (§ 39e Abs. 4 to 6 EStG) [O]. De-register at the end. Contributions to private health insurance have been part of the data since 2026. Messages: elster.md 2.9.

### 7.2 Lohnsteuer-Anmeldung

Due on the 10th day after the period (§ 41a EStG) [O]:

| Wage tax of the previous year | Period |
|---|---|
| more than 5,000 € | Month |
| more than 1,080 € up to 5,000 € | Quarter |
| up to 1,080 € | Year |

New companies extrapolate the first full month. The 2 % Pauschsteuer for Minijobs is **not** part of it; it goes to the Minijob-Zentrale. Fields: `src/data/lsta.json`, elster.md 2.4.

### 7.3 Lohnsteuerbescheinigung

Transmit by the end of February of the following year (§ 41b EStG, § 93c AO), in 2027 on Monday 1 March because 28 February is a Sunday [J]. The employee gets a printout or file. No certificate if the pay was taxed only at flat rates, or if no pay was paid at all. Sources: [form 2027](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Lohnsteuer/2026-08-13-ausdruck-elektr-lstbesch-2027.pdf) and the [BMF rules for filling it in](https://lsth.bundesfinanzministerium.de/lsth/2026/B-Anhaenge/Anhang-23/I/inhalt.html) [O]. The field `lstb` in `lohnarten.json` names the line.

| Line | Contents |
|---|---|
| 1 | Period of employment in the year |
| 2 | Number of `U` periods; letters `S` (earlier pay not considered), `M` (meal at the official value on a business trip), `F` (free collective transport), `FR` with 1, 2 or 3 (French border commuters) |
| 3 | Taxable gross including benefits in kind |
| 4, 5, 6 | Wage tax, Soli, church tax. A dash if nothing was withheld |
| 7 | Church tax of the spouse, only where the state splits it |
| 8, 9 | Pension payments in line 3; those for several years |
| 10 | Pay for several years and severance pay, in line 3 |
| 11–14, 19, 28, 33 | Not used |
| 15, 15a | Wage replacement: Kurzarbeitergeld, maternity subsidy, IfSG, top-ups in Altersteilzeit; 15a the Kurzarbeitergeld in it |
| 16a, b, c | Pay free under a tax treaty, the Auslandstätigkeitserlass, the **Aktivrente** |
| 17, 18 | Commuting: tax-free benefits; employer payments taxed at 15 % |
| 20, 21 | Tax-free meal allowances; double household |
| 22a, b / 23a, b | Pension: share of the employer / of the employee; b = professional pension scheme |
| 24a, b, c | Tax-free subsidies to voluntary KV, private KV, PV |
| 25, 26, 27 | Employee contributions KV with additional rate, PV, ALV |
| 29–32 | Data on pension payments |
| 34 | Allowance under the treaty with Turkey |

Traps:

- Lines 22 to 27 must not contain contributions on tax-free pay, for example on deferred compensation above the free limit of the SV or on treaty wages. A split is needed when both kinds of pay occur.
- Voluntary members whose employer pays the fund: lines 25 and 26 show the **whole** contribution, line 24 the subsidy. If the employee pays, 25 and 26 stay empty and 24 is filled.
- The employer share for compulsory members in KV and PV is not shown anywhere.
- Pension contributions for a Minijob taxed individually go into 22a and 23a; for one taxed flat with 2 or 20 % nothing is certified (§ 41b Abs. 6 EStG, [letter on the certificates](https://esth.bundesfinanzministerium.de/lsth/2026/B-Anhaenge/Anhang-23/I/inhalt.html)). Contributions of insured employees on other flat-taxed pay (§§ 37b, 40b EStG) stay in.
- Employer contributions for pensioners after the regular age (group 3) are not in 22a.
- From 2029 the certificate gets more data (JStG 2026) [2].

## 8. Records the employer must keep

### 8.1 Lohnkonto (§ 41 EStG, § 4 LStDV) [O]

One per employee and calendar year, kept until the end of the sixth calendar year after the last entry.

- **Master data**: name, birth date, address, tax features with start dates, allowances per year and month, data for pension allowances.
- **Per payment**: payment day and period; `U` for each block of five or more working days without pay; `S` and the other letters; cash pay and benefits in kind separately, each benefit with date, place, value and what the employee paid; withheld taxes.
- **Separately**: tax-free pay (not needed for § 3 Nr. 37, 45, 46 and 51 EStG), treaty wages, pay for several years with its tax, the Förderbetrag bAV (§ 100), flat-taxed pay with its tax. Flat-taxed benefits that cannot be assigned to a person go into a collective account with date, number of people, sum and evidence.
- **Church tax at flat rates**: if a lower amount is used because someone has no religion, keep the statement.
- The data must be available for an audit in the official form over the digital interface (DLS, § 4 Abs. 2a LStDV).

### 8.2 Wage documents for the SV (§ 28f SGB IV, § 8 BVV) [O]

Per employee and year, in German, until the end of the calendar year after the last audit. Beside the pay data: nationality and residence title, start and end, hours and overtime accounts, the reason for exemptions, contribution group, fund, the employee's shares per branch, all sent reports.

Documents to be kept **electronically**: residence title, fund certificates, the Minijob's exemption request with the day of receipt, statement about further jobs, proof of children for the care rate, the written terms of employment, working time records under the minimum wage law, A1, status decisions, student certificates.

The day of receipt matters: an exemption request without it does not count for the auditor.

### 8.3 Lohnjournal and contribution statement (§ 9 BVV) [O]

One list per pay period and fund with all employees in a fixed order: name, contributable pay, accident insurance pay and hours per hazard class, contribution group, SV days, contributions per group split into employer and employee, Kurzarbeitergeld, contributable supplements for Sundays, holidays and nights, levy rates and base, and the values used to estimate the expected contributions. Totals per group. Free employees and those in the Übergangsbereich are listed separately. Corrections are marked.

Checks the program should run on every payroll:

1. Sum of the journal per fund = Beitragsnachweis = `einzugsstelle` of all employees.
2. Sum of `LSTLZZ + STS` per workplace = Lohnsteuer-Anmeldung.
3. Clearing account of the posting = 0.
4. Sum of the monthly values = Lohnsteuerbescheinigung and annual report.

## 9. The pay slip

§ 108 GewO and [§ 1 EBV](https://www.gesetze-im-internet.de/ebv/__1.html) [O]. In text form with each payment; not needed if nothing changed since the last one. Mark it as **"Bescheinigung nach § 108 Absatz 3 Satz 1 der Gewerbeordnung"**.

**Head**

1. Name and address of the employer
2. Name, address and birth date of the employee
3. Insurance number
4. Start date; in the last slip the end date
5. Period, number of tax days and SV days
6. Tax class with factor, child allowances, church tax features, allowances per year and month, tax ID
7. Contribution group and health fund
8. Care insurance: `0` for the childless surcharge, `1` to `5` for the number of children that count, and a flag that parenthood is proven
9. If it applies: Übergangsbereich; several employments

**Body**

| Part | Contents |
|---|---|
| Items | Each with name and amount, and whether it counts for tax gross, SV gross and Gesamtbrutto, and whether it is regular or one-time |
| Gross amounts | Tax gross (regular / other), SV gross (regular / one-time, per branch if different), Gesamtbrutto, flat-taxed pay by legal basis (§§ 37b, 40 Abs. 1, 40 Abs. 2, 40a Abs. 2, 40b, others) |
| Statutory deductions | Wage tax, church tax, Soli; employee shares KV, RV, ALV, PV; each split into regular and one-time |
| **Net** | Gesamtbrutto minus statutory deductions |
| Subsidies | Employer subsidy to voluntary or private KV/PV and professional pension scheme, and the total contribution if the employer pays it |
| Other items | Net payments and deductions, benefits in kind already received, garnishment, advances |
| **Payout** | Net plus and minus the last two parts |

Gesamtbrutto: benefits in kind, taxable expense payments, top-ups in Altersteilzeit and employer subsidies to wage replacement **raise** it. A flat tax shifted to the employee and payments into a Wertguthaben **lower** it. Deferred compensation (§ 1 Abs. 2 Nr. 3 BetrAVG) and contributions to pension schemes **do not change** it.

## 10. Posting

The posting document of a payroll run lists sums per account. We post gross pay against a clearing account and then distribute it. The clearing account must be zero afterwards.

DATEV's own description was not readable without a login. The account mapping follows the account names in our SKR data and agrees in the main accounts with the [published table of Lexware](https://help.lexware.de/de-form/articles/547976-kontentabellen-der-automatischen-buchungen-aus-dem-lohnbereich) [2]. Each wage type has its accounts in `lohnarten.json`; all of them exist in `skr03.json` and `skr04.json` [T].

| Purpose | SKR03 | SKR04 |
|---|---|---|
| Clearing account | 1755 | 3790 |
| Wages, salaries | 4110, 4120 | 6010, 6020 |
| Short-term help, Minijob | 4190, 4195 | 6030, 6035 |
| Managing director, shareholder | 4127, 4124 | 6027, 6024 |
| Employer share SV and levies | 4130 | 6110 |
| Flat contributions Minijob | 4144 | 6171 |
| Pauschsteuer 2 % / other flat tax / flat tax for short-term help | 4194 / 4149 / 4199 | 6036 / 6069 / 6040 |
| Pension benefits, employer | 4165 | 6140 |
| Accident insurance | 4138 | 6120 |
| VWL subsidy | 4170 | 6080 |
| Benefits in kind, expense | 4152 | 6072 |
| … set off against | 8611, 8613, 8614 | 4947, 4948, 4949 |
| Liability net pay | 1740 | 3720 |
| Liability wage tax, Soli, church tax | 1741 | 3730 |
| Liability SV | 1742 | 3740 |
| Liability other deductions (garnishment, bAV) | 1748 | 3725 |
| Liability VWL | 1750 | 3770 |
| Expected SV contributions | 1759 | 3759 |
| Advances and loans | 1530 | 1340 |
| Claim Kurzarbeitergeld | 1544 | 1457 |
| Claim AAG refund / income | 1520 / 2749 | 1369 / 4972 |

### 10.1 Example, calculated with the engine [T]

January 2027, salary 4,000.00 €, tax class I, childless, church tax 9 %, group 1111, additional rate 2.9 %, assumed levies U1 1.6 % and U2 0.4 %.

| | Employee | Employer |
|---|---|---|
| KV 14.6 % | 292.00 | 292.00 |
| Additional rate 2.9 % | 58.00 | 58.00 |
| RV 18.6 % | 372.00 | 372.00 |
| ALV 2.6 % | 52.00 | 52.00 |
| PV 3.6 % + 0.9 % | 108.00 | 72.00 |
| U1, U2, Insolvenzgeld 0.12 % | – | 64.00 + 16.00 + 4.80 |
| **Sum** | **882.00** | **930.80** |

Wage tax 524.50, Soli 0.00, church tax 47.20, net pay 4,000.00 − 882.00 − 571.70 = **2,546.30**.

| Debit SKR03 (SKR04) | Credit SKR03 (SKR04) | Amount |
|---|---|---|
| 4120 (6020) Salaries | 1755 (3790) Clearing | 4,000.00 |
| 1755 (3790) Clearing | 1741 (3730) Wage and church tax | 571.70 |
| 1755 (3790) Clearing | 1742 (3740) SV employee | 882.00 |
| 1755 (3790) Clearing | 1740 (3720) Net pay | 2,546.30 |
| 4130 (6110) SV expense | 1742 (3740) SV employer | 930.80 |

1742 shows 1,812.80, which is the amount of the Beitragsnachweis.

### 10.2 Rules

- **Expected contributions**: contributions are due before the payroll is final. Post the payment against 1759 (3759) and clear it when the real amount is known. The rest stays as a liability until the next due date.
- **Benefits in kind**: expense against income, so the profit does not change; the item leaves the payout as a net deduction. The private use of a car carries output VAT, see the VAT keys of 8611 (4947).
- **AAG refund**: a claim when the pay is posted, not when the money arrives.
- **Cost centres**: carry them on each item; the employer share follows the gross pay in proportion.
- **Bank**: pay the net per person or as one batch; the ledger only needs the sum, so names do not appear in the general ledger.
- **Privacy**: the posting document contains no names. A company with one employee still reveals the salary; restrict who may see the account.
- Export as Buchungsstapel: formats.md 1.

## 11. Status of the values for 2027

| Block | Status |
|---|---|
| SV rates, ceilings, Minijob 633 €, factor F 0.7683, Insolvenzgeldumlage 0.12 %, average additional rate 2.9 %, Sachbezug, minimum wage, KSA, car, travel, Aktivrente | Final, checked against official sources. The Bundesanzeiger notice prints F as 0.6619; the statutory formula and the Stammdatendatei give 0.7683 |
| Childless surcharge 0.9 % and the PV ceiling 6,375 € | Final: § 55 SGB XI in the wording of the Pflegeneuordnungsgesetz, BGBl. 2026 I Nr. 438 of 30 December 2026 |
| Wage tax | **2026 PAP is mandatory** from January 2027. The published 2027 plan is a draft, implemented as `pap2027Entwurf` |
| Ausgleichsabgabe | **Open.** No notice found; 170 / 300 / 445 / 895 € are our own calculation |

Every block in `params.json` has its own `status` and `source`.

Compared with the gazette on 30 and 31 December 2026 [O]:

| Law | Change | From | Program | State |
|---|---|---|---|---|
| § 3b EStG, BGBl. 2026 I Nr. 408 | Base pay for tax-free surcharges is taxed regular pay plus what is free under § 3 Nr. 56 and 63. Out of it: pay changed into a support fund, a direct promise, a bicycle or a car, pay saved in a Wertguthaben, and the Aktivrente (§ 3 Nr. 21). What becomes taxable bears contributions (§ 1 Abs. 1 Satz 1 Nr. 1 SvEV). Without a weekly pattern the paid hours of the month count | pay periods that end after 31.12.2026 (§ 52 Abs. 1 EStG) | `core/payroll/lines.ts` | fixed |
| §§ 6, 223 SGB V, Nr. 383 | Annual limits 84,150, 80,550 and 72,900 euro, ceiling 76,500 euro | 1.1.2027 | `params.json` | right |
| § 55 SGB XI, Nr. 438 | Childless surcharge 0.9 %, ceiling like the Krankenversicherung | 1.1.2027 | `params.json` | status set to final |
| § 249b SGB V, Nr. 228 | Minijob 17.5 % to the Krankenversicherung | 1.1.2027 | `params.json` | right |
| § 47 Abs. 2a SGB V, Nr. 228 | Sick pay | 1.1.2027 | note in the certificate for sick pay | right |
| SGB III, Nr. 411 | Insolvenzgeldumlage 0.12 %, short-time work on paper until 31.12.2027 | 1.1.2027 | `params.json`, handbook | right; handbook fixed |
| Nr. 262, 263, 324, 387 | KSA 5.0 %, winter levy, SvEV, ceilings | 1.1.2027 | `src/data/lohn` | right |
| § 126 SGB IV, § 8 Abs. 3 BVV, Nr. 438 | Exemption from the digital audit until 31.12.2027 | 31.12.2026 | section 6 | text fixed |

BUrlG, ArbZG, TzBfG, NachwG and KSchG have no change for 2027.

## 12. Open points

1. Changes published for 2028. They belong into the values of 2028, nothing of it applies in 2027:
   - from 1.1.2028 contribution of the employer to the Pflegeversicherung for Minijobs (3.6 %, private households 1.5 %, § 59b SGB XI), surcharge of 0.52 % for a co-insured spouse (§ 55c SGB XI), another factor F (§ 20 Abs. 2a SGB IV) (BGBl. 2026 I Nr. 438)
   - from 1.1.2028 surcharge of 2.5 % in the Krankenversicherung for a co-insured spouse, paid by the employee and reported by the insurer (§ 242b SGB V, BGBl. 2026 I Nr. 228)
   - from 1.1.2028 Insolvenzgeldumlage 0.15 % again, short-time work only electronically (§§ 99, 323 SGB III), list of severely disabled persons per establishment (§ 163 SGB IX) (BGBl. 2026 I Nr. 411)
   - from 1.7.2028 partial incapacity for work of 25, 50 or 75 % with partial sick pay (§ 44c SGB V, § 109 SGB IV, § 1 AAG; BGBl. 2026 I Nr. 383)
2. Final 2027 PAP and the changeover date.
3. Notice about the Ausgleichsabgabe 2027.
4. Church tax caps and flat rates: checked officially only for Saxony and Baden-Württemberg, the other states come from publishers [2].
5. ITSG: cost, duration and conditions for an open source manufacturer. Then a first test message to the communication servers, see 5.5.
6. Permission to publish an extract of the Stammdatendatei.
7. Not calculated: firms in mining (what is missing stands in 13.9), credits of working time saved before 2009.
8. Everything marked [?] above, before the feature that depends on it is built.

## 13. Special pay, read on 29 and 30 December 2026

### 13.1 Working-time accounts (Wertguthaben) [O]

§§ 7b to 7f and 23b SGB IV, § 1 SvEV, BMF letter of 17 June 2009. Saved pay is free of tax and contributions until it is paid out. During the leave the pay has to lie between 70 and 130 percent of the average of the last twelve months. A payout for another reason (Störfall) is charged by the room up to the ceilings that the months of saving left (SV-Luft), per branch. Protection against insolvency is needed once the credit is above the monthly Bezugsgröße (§ 7e SGB IV). Gains of an investment are not kept.

### 13.2 Seafarers [O]

Contributions follow the average pay of the position (Durchschnittsheuer) in the overview of the BG Verkehr, tax follows the real pay. Keys for DBKS and the wage file: Gemeinsames Rundschreiben, Anlage 23. Sources in `seeleute.json`. The averages are there for 2025 and 2026; for a later year the amount is typed in until the overview is out. A shipping company may keep the wage tax of its crew (§ 41a Abs. 4 EStG): tax by classes I to IV, for V and VI the amount of class I. § 52 Abs. 40a EStG limits this to 72 months from June 2021, so May 2027 is the last one. It stands in line 33 of the Lohnsteuer-Anmeldung; whether the form for 2027 keeps the line is not published yet, the return is therefore marked to be typed in by hand.

### 13.3 Funds of the building trades [O]

| Fund | Holiday | Training |
|---|---|---|
| SOKA-BAU | § 8 BRTV | § 19 BBTV: 10, 6, 1 months; clerks 10, 4; plus 20 % |
| [Sozialkasse des Berliner Baugewerbes](https://www.sozialkasse-berlin.de/arbeitgeber/berufsbildung/) | with SOKA-BAU | The same months up to the agreed pay, firm pays at least 80 % of it |
| [SOKA Gerüstbau](https://www.sokageruest.de/arbeitgeber/leistungen/) | 14.82 % of the gross pay, 17.81 % for the severely disabled | Half of the pay for 21 months, from the fourth month on |
| [SOKA-DACH](https://soka-dach.de/leistungen/ausbildungberufsbildung/) | none | 7, 5 and 2 months after each full year |
| [Malerkasse](https://www.malerkasse.de/arbeitgeber/urlaub-und-erstattung) | An account in money: 9.5, 10.6 or 11.4 %, 38.35 € for a full week lost, 15 % extra pay, valid for two years | none |
| ZVK Steinmetz, Garten- und Landschaftsbau | none | Rates only in the letter of the fund, typed in |

Reports to SOKA-BAU from January 2027 (§ 110 SGB IV) [O]: the [procedure](https://www.soka-bau.de/soka-bau-a-z/meldeverfahren-gemeinsamer-einrichtungen) with principles, schemas UKV 1.1.1 (sent) and UKR 1.2.1 (answers) and the list of checks. Three kinds of files: ANMEL (person), URMEL (month), RAMEL (rest of leave), each with the number S… of the program in the group of the firm. Copies of the DEÜV notices go to the same office with the mark AGTGE and the block DBGE (Gemeinsame Grundsätze § 28b SGB IV, 2.7). Receiver 74876566. The names of the fields in the holiday account leave open which amounts are claims, so the program takes them over only when earned less taken gives the open amount. Leave paid out before partial retirement (22): [§ 8 Nr. 6.2 and 12.1 BRTV](https://api.soka-bau.de/fileadmin/Dokumente/tarifvertrag_brtv.pdf), § 12 Abs. 1 and § 15 Abs. 4 VTV and the page [Urlaub](https://www.soka-bau.de/soka-bau-a-z/urlaub): 12.5 % instead of 14.25 %, no contributions, no new leave, refunded. Travel costs of trainees are no gap: §§ 8, 24 and 28 BBTV let the training centre pay them and settle them with the fund, the schemas of the employer have no field for them. The extension of a training (53, 54) is not written: principles, schemas and list of checks give the two names and say that the end lies after the month, but no public page says how long a short extension may be.

### 13.4 Public service: pay above the limits [O]

[VBL statutes, 35th amendment, § 82](https://www.vbl.de/documents/d/vbl/vbl-satzung-35) and [amounts for 2027](https://www.vbl.de/documents/d/vbl/rechengroessen_2027_west): 8 percent into the voluntary insurance for pay above 1.181 times E 15 step 5 (Bund), for employers of the Bund and the TdL. 9 percent additional levy above 1.133 times E 15 step 6 (VKA) for people who had it before 2002. The levy is tax-free, taxed at a flat rate or taxed in full in this order (§ 3 Nr. 56, § 40b EStG), and part of it counts for contributions (§ 1 Abs. 1 Satz 3 SvEV). It is reported with the mark 17.

The S table for social and educational services is Anlage C of the TVöD (VKA). The Bund has none.

§ 17 Abs. 3 TVöD and TV-L: unpaid leave of a month or more in a calendar year, parental leave and sickness beyond 39 weeks do not count towards the next step. After more than three years, for parental leave more than five, the step has to be set again.

### 13.5 Work abroad [O]

BMF letter of 12 December 2023, marginal numbers 317 to 322: a hypothetical tax kept back by the employer is no pay. How it counts for contributions is published nowhere, so they are not reduced [J]. § 50d Abs. 8 and 9 EStG apply in the assessment, not to the deduction of wage tax (Rn. 63 and 90).

### 13.6 Driving logs for the tax audit [O]

DLS package 2027.1 of the [Bundeszentralamt für Steuern](https://www.bzst.de), for logs from 1 January 2027: vehicle, drivers, journeys, corrections. The tables for costs and fuel stay empty, the program does not keep them per vehicle.

### 13.7 Contributions of special cases, read on 30 December 2026 [O]

Every rule has a test with a figure by hand; the paragraph stands there.

- **Voluntary members, employer pays (group 9).** Base is the ceiling whatever the pay is, one-time pay does not count, health and additional contribution are rounded once each (§ 7 and § 9 Beitragsverfahrensgrundsätze Selbstzahler). In months with Kurzarbeitergeld lower contributions count only after an application of the firm. The subsidy follows § 257 SGB V.
- **Several jobs.** Ceilings by proportion (§ 22 Abs. 2 SGB IV), Übergangsbereich by the circular of 20 December 2022. When the pay elsewhere is unknown there is no Übergangsbereich and no smaller minimum base.
- **Pay beside a benefit (§ 23c SGB IV).** Free up to the lost net pay plus 50 euros. Until the insurer has named the amount the payment stays free, with a hint; without the amount of a private insurance it is charged.
- **Infection law (§§ 56, 57 IfSG).** The employer pays the lost net pay for six weeks and all contributions on the lost gross pay, for the state. In a quarantine all branches go on, in a ban on work the pension insurance only. The claim is open for two years (§ 56 Abs. 11).
- **Open [?]: quarantine in the Übergangsbereich.** Whether the formulas take only the pay that was earned or the compensated pay as well stands in none of the sources read (§ 20 Abs. 2a SGB IV, § 57 IfSG, circular of 20 December 2022). The program takes the pay that was earned: with 927.27 € of pay out of 1,200.00 € the base follows from 927.27 €. The insurer has to be asked.
- **A month with a change inside it.** Another insurer, group or kind of job splits the month into periods with their own days, ceilings, tax and statement (§ 1 Abs. 2 BVV). Together they have 30 days when the insurance has no gap (§ 1 Abs. 1 BVV).
- **Open [?]: how the 30 days are divided.** No public circular says it. For February the [Rundschreiben Meldeverfahren](https://www.vdek.com/vertragspartner/arbeitgeber/deuev/_jcr_content/par/download_1271059187/file.res/2026-06-17_GemRS.pdf) of 17 June 2026 (2.2.3) allows the period after the change two more days, so they go there. In a month with 31 days the program takes the day from the longest period: a short one keeps a 360th of the yearly limit for each of its calendar days (§ 223 Abs. 3 SGB V), and pay below the ceiling of the month is not cut by a day that is missing [J].
- **One-time pay in a month with a change.** It belongs to the last period with insurance (§ 23a Abs. 1 and 2 SGB IV), so not to a short-term job that follows. The [circular on the insolvency levy](https://www.tk.de/resource/blob/2038242/5c166119123b653108bda6f3a6be3f4f/umlage-fuer-das-insolvenzgeld-data.pdf) of 3 November 2010 (3.3.3) goes by the part of the job it is paid for; the program cannot know that and takes no payment apart.
- **Open [?]: tax days when a job turns into a flat-taxed Minijob inside a month.** [R 39b.5 Abs. 2 LStR](https://esth.bundesfinanzministerium.de/lsth/2026/A-Einkommensteuergesetz/VI-Steuererhebung-36-47/2-Steuerabzug-vom-Arbeitslohn-Lohnsteuer-38-42g/Paragraf-39b/r-39b-5.html) counts days without any pay as long as the job goes on (sentence 3), and leaves out days with pay that is not subject to the German deduction of wage tax (sentence 4). The days of the Minijob have pay, and the employer owes its tax (§ 40a Abs. 5, § 40 Abs. 3 EStG), so sentence 3 does not fit and the program takes the days up to the change. The examples of sentence 4 are foreign pay and work by the day in Germany; whether it means flat-taxed pay as well stands nowhere. With 30 days the tax would be lower.
- **Private insurance for a part of the month.** The subsidy is at most half of the premium for the insured days, on joining, on leaving and after a change alike (§ 257 Abs. 2 Satz 2 SGB V, § 61 Abs. 2 SGB XI). The law does not name parts of a month; the [Ministry of Finance of North Rhine-Westphalia](https://kirchenrecht-ekir.de/document/2647) applies § 223 Abs. 1 and 2 SGB V to them: calendar days, the month with thirty [J].
- **Benefits taxed at 30 percent (§ 37b EStG).** Given every month they are regular pay with U1 and U2, otherwise one-time pay (§ 23a Abs. 1 Satz 2 Nr. 3 SGB IV).
- **Insolvency.** The levy ends the day before the opening: a firm the administrator goes on with pays none (BSG of 31 May 1978, 12 RAr 57/77, in the circular of 3 November 2010, 2.1). The event ends it, not a setting. In the month of the opening the base is the pay of the paid days before, the same as in the notice with reason 33. Open [?]: when the proceedings are over and the firm goes on, the levy is due again; the program has no entry for that day.
- **Levies.** Managing directors do not count for U1 (Hinweise of the GKV-Spitzenverband of 19 November 2019 on the AAG). Employer contributions to a company pension are refunded and stand in a field of their own, without Sanierungsgeld.
- **Altersteilzeit.** The Übergangsbereich counts for the halved pay (BSG of 15 August 2018, B 12 R 4/18 R). Irregular allowances are no Regelarbeitsentgelt (§ 6 AltTZG).
- **Qualifizierungsgeld (§§ 82a to 82c SGB III).** 60 or 67 percent of the net difference in the month of reference, fixed for the whole training, by the day with 30 in a month. Contributions like Kurzarbeitergeld. Rules: Fachliche Weisungen of the Bundesagentur of 21 October 2026.
- **107, 111, 127.** Pension contributions from at least 80 percent of the Bezugsgröße, for 111 at least 20 percent in every branch; up to 20 percent the institution bears all (§ 162 Nr. 2 and 3, § 168 SGB VI, §§ 235, 251 SGB V).
- **Company pension.** § 3 Nr. 63 and § 100 EStG only in the first job. The room of § 40b in its old form lowers the tax-free amount (§ 52 Abs. 4 EStG); promises from before 2005 do not fit anybody born after 1989.

### 13.8 Jobs of less than a week (person groups 117 and 118), read on 30 December 2026 [O]

Sources: § 27 Abs. 3 Nr. 1 SGB III, §§ 44, 186, 190, 199, 232, 243 SGB V, § 163 Abs. 1 SGB VI, § 57 Abs. 1 SGB XI, § 3 Abs. 3 EFZG, § 11 AAG, §§ 39b, 40a EStG; [joint circular of the insurers of 21 November 2018](https://www.informationsportal.de/wp-content/uploads/document__4501__04-GR-Unstaendige-Beschaeftigung-Anlage.pdf); Gemeinsames Rundschreiben Meldeverfahren of 17 June 2026, 1.1.2.2 and Anlage 16; meeting of the insurers on the reports of 19 June 2019, no. 8.

- **What it is.** Limited by nature or in advance to less than a week, counted as seven days in a row with the free ones. Monday to Friday in a five-day week is not less than a week; the program warns. Working days in a row are one job.
- **By profession (118) or not (117).** Judged for each calendar month: the short jobs together have to exceed all other work clearly in pay and in time, 20 percent as a guide. The user decides, the program cannot see the other work. Pay of a month up to the limit of a Minijob makes it short-term work (110).
- **Groups.** 118: 3101, 1101 after a choice of Krankengeld (§ 44 Abs. 2 Satz 1 Nr. 3 SGB V), never unemployment insurance. 117: 3111 or 1111.
- **Ceilings.** 118: health, care and pension up to the ceiling of the whole month. 117: only the pension insurance, the others by the days. Above it every job counts by its proportion; a job elsewhere that is casual too has the ceiling of the month, any other that of its days. The law asks for an application of the worker or an employer (§ 232 Abs. 3 SGB V). The program divides at once by what is entered and takes the total the insurer reports when it comes.
- **Over the end of a month.** Pay and hours are split by the days.
- **Übergangsbereich [J].** No circular treats these jobs. 118: the pay of all jobs of the month goes into the formulas and every job bears its proportion, because the month is the period of assessment. 117: the general rule for a part of a month, pay times 30 through the days.
- **Private insurance, professional scheme [J].** The subsidy is half of the monthly premium in proportion to the pay of all jobs of the month; for 117 the health premium goes by the days.
- **Levies.** No U1, as there is no continued pay in the first four weeks (§ 3 Abs. 3 EFZG); U2 and the Insolvenzgeldumlage as for everybody.
- **Wage tax.** Every job is a pay period of its own with its calendar days by the day table (§ 39b Abs. 2 EStG). Flat 25 percent: 19 € an hour is a hard limit, 150 € a day gives way when the work was needed at once and could not be foreseen (§ 40a Abs. 1 and 4 EStG). Not there: the permanent yearly settlement of § 39b Abs. 2 Satz 13 EStG, which the tax office has to approve.
- **Notices.** 117 and 110: each job on its own, 40 or 10 and 30. 118, for periods from 2026: jobs with a break of at most three weeks stand in one notice of the end, which is due only after the three weeks; over the new year 50 and then 30. GKV-Monatsmeldung for 118 with the days worked and the ceiling of the month, none for 117. Sofortmeldung for every job.
- **Hint to the worker.** People by profession report the beginning and the end of this work to their insurer themselves, and the employer has to tell them (§ 199 Abs. 1 SGB V). It stands on the pay slip.

### 13.9 Mining (knappschaftliche Rentenversicherung), looked at on 30 December 2026

Refused, because the way to pay the contributions is not public. What can be read: rates and ceilings (§§ 158, 159, 168 Abs. 3 SGB VI, in `params.json`), the formulas of the Übergangsbereich (circular of 20 December 2022, 4.3.3.7), the notices with the block DBKS and Anlage 24 of the Gemeinsames Rundschreiben (build of the activity key, underground shifts, reasons for leaving), and that every insurer collects the higher contributions of its members (meeting of the insurers on the reports of 28 February 2019, no. 10).

Missing:

1. **The contribution statement.** Neither the record BW02 (January 2026) nor the Gemeinsame Grundsätze Beitragsnachweis (2026) names a contribution group, a field or a mark for the contributions to the knappschaftliche Rentenversicherung. Nothing says whether a firm sends a statement of its own under the mining Betriebsnummer (098, 980), or what a firm does in which only some people are insured there.
2. **The catalogue of activity keys** that DBKS needs. Anlage 24 says that the Knappschaft-Bahn-See hands it to the firms and that a missing key has to be applied for there.
3. **The instructions of the Knappschaft-Bahn-See** for its notices and for the special rules on contributions. The [fact sheet for mining firms](https://www.informationsportal.de/wp-content/uploads/Steckbrief-Arbeitgeber-Bergbau.pdf) only links to its pages.

Looked at: gkv-datenaustausch.de, informationsportal.de, gesetze-im-internet.de and `sv-schemas.json`. Could not be opened that day, so to be tried again: kbs.de, knappschaft.de and minijob-zentrale.de (no answer) and the pages of the Knappschaft-Bahn-See at deutsche-rentenversicherung.de (maintenance).
