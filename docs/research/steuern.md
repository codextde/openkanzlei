# Taxes, deadlines, depreciation and fees

As of 28 December 2026. This document lists the sources behind the tax engines, what is law and what is only a bill, and what the engines do not do.

| Topic | Data | Code | Tests |
|---|---|---|---|
| Income tax | `src/data/steuer/est.json` | `src/core/tax/est.ts` | `test/tax/est.test.ts` |
| Corporation tax | `src/data/steuer/kst-gewst.json` | `src/core/tax/kst.ts` | `test/tax/kst.test.ts` |
| Trade tax | `src/data/steuer/kst-gewst.json` | `src/core/tax/gewst.ts` | `test/tax/gewst.test.ts` |
| Deadlines, interest, late charges | in the code, each with its paragraph | `src/core/tax/deadlines.ts` | `test/tax/deadlines.test.ts` |
| Depreciation | `src/data/afa.json` | `src/core/assets/depreciation.ts` | `test/assets/depreciation.test.ts` |
| Tax adviser fees | `src/data/kanzlei/stbvv.json` | `src/core/fees/stbvv.ts` | `test/fees/stbvv.test.ts` |
| Lawyer and court fees | `src/data/kanzlei/rvg.json` | `src/core/fees/rvg.ts` | `test/fees/rvg.test.ts` |
| Form fields of the income tax | `src/data/steuer/forms.json` | none | `test/tax/forms.test.ts` |
| Lines of KSt, GewSt and Feststellung | `src/data/steuer/zeilen.json` | `src/server/modules/taxes/officialSheet.ts` | `test/taxes/sheet.test.ts` |
| Official power of attorney | `src/data/steuer/vollmacht/` | `src/core/practice/poa.ts` | `test/practice/poa.test.ts` |

Every value in the data files carries `source` and `status`. `final` is promulgated law or a published letter, `draft` is a bill. The engines use drafts only on request (`law: 'draft'`).

## 0. How reliable is this

| Mark | Meaning |
|---|---|
| **[O]** | Read in an official text: statute, Federal Law Gazette, BMF letter, EStH |
| **[2]** | Second hand: professional publisher, tax portal, chamber |
| **[T]** | Tested against official figures |
| **[J]** | Our own judgement where the law is silent. Get it confirmed before you rely on it |
| **[?]** | Not verified |

## 1. Law in force and bills

### 1.1 Final

| Act | Effect in the engines |
|---|---|
| Jahressteuergesetz 2026, [BGBl. 2026 I Nr. 408](https://www.recht.bund.de/bgbl/1/2026/408/VO.html), published 22.12.2026 [O] | Interest on tax claims **0.3 % a month from 1.1.2027** (§ 238 Abs. 1a AO), 0.15 % for 2019 to 2026. § 35c EStG from 2027: 5, 5, 5 %. Every article: section 9 |
| Steueränderungsgesetz 2025, BGBl. 2025 I Nr. 363 [O] | From 2026: 0.38 euro from the first kilometre, union dues on top of the lump sum, higher limits for party donations |
| Investitionssofortprogramm, BGBl. 2025 I Nr. 161 [O] | Declining AfA up to 30 % for purchases from 1.7.2025 to 31.12.2027, 75 % in the first year for electric cars, corporation tax 14 to 10 % from 2028 to 2032 |
| Wachstumschancengesetz, BGBl. 2024 I Nr. 108 [O] | Declining AfA 20 % for April to December 2024, § 7 Abs. 5a EStG, § 7g Abs. 5 EStG 40 %, loss carryforward 70 % for 2024 to 2027 |
| Minimum multiplier for trade tax, BGBl. 2026 I Nr. 197 [O] | 280 % from 2027, 200 % before (§ 16 Abs. 4 Satz 2, § 36 Abs. 5b GewStG) |
| Altersvorsorgereformgesetz, BGBl. 2026 I Nr. 156 [O] | § 10a EStG from 2027: 1,800 euro plus allowance |
| Social security limits 2027, BGBl. 2026 I Nr. 387 [O] | Highest deduction for the basic pension 2027: 32,308 euro |
| Fifth amendment of the StBVV, BGBl. 2025 I Nr. 105 [O] | Tables and rates for engagements from 1.7.2025 (§ 41 StBVV) |
| KostBRÄG 2025, BGBl. 2025 I Nr. 109 [O] | RVG and GKG tables for engagements from 1.6.2025 |

### 1.2 Draft

The bill for an **Einkommensteuerreformgesetz 2027** ([BT-Drs. 21/8235](https://dserver.bundestag.de/btd/21/082/2108235.pdf)) had its first reading on 8 October 2026. It was not on the agenda of the Bundesrat on 18 December 2026, so it cannot take effect before the session of 29 January 2027. Until then the 2026 values stay in force for 2027.

| Value | Law for 2027 | Bill 2027 | Bill 2028 |
|---|---|---|---|
| Basic allowance | 12,348 | 12,564 | 12,900 |
| Top rates | 42 % from 69,879, 45 % from 277,826 | 42 % from 70,601, 45 % from 250,000, 47 % from 280,000 | same |
| Child allowance (subsistence, per parent) | 3,414 | 3,564 | 3,654 |
| Child benefit a month | 259 | 267 | 272 |
| Employee lump sum | 1,230 | 1,430 | 1,430 |
| Craftsmen, § 35a Abs. 3 EStG | 20 %, up to 1,200 | 15 %, up to 900 | same |

Not in the data: the bill on a special apportionment rule for data centres (§ 29 Abs. 1 Nr. 4 GewStG-E).

**Check again at the end of January 2027.** When the bill becomes law, move its values from `drafts` to `years` in `est.json` and add calculator vectors.

## 2. Income tax

Sources: [EStG](https://www.gesetze-im-internet.de/estg/), [SolzG](https://www.gesetze-im-internet.de/solzg_1995/), [EStDV](https://www.gesetze-im-internet.de/estdv_1955/) [O].

Checked against [T]:

- the [BMF calculator](https://www.bmf-steuerrechner.de): 19 cases for 2024, 2025 and 2026, single and splitting, income tax and Soli to the cent
- [EStH 2025](https://esth.bundesfinanzministerium.de/), H 32b (progression) and H 34.2 (one fifth rule), examples 1 to 5

| Point | Status |
|---|---|
| Church tax 8 and 9 % | [O] |
| Cap on church tax by state (Kappung) | **[?]** Second hand, a table from 2022. Marked `verified.cap: false`. In most states it needs an application |
| Special church money for couples of different faith | Not computed, warning only |
| § 35c EStG for measures finished before 2027 | **[J]** The JStG 2026 has no express transition rule. The new rates apply by default with a warning, `oldRates` keeps the old ones |
| Interest and Soli rounding | [O] § 239 Abs. 2 AO, § 4 SolzG |

Not computed: the relief of § 46 Abs. 3 and 5 EStG, the comparison of § 10a EStG with the Riester allowance, Mobilitätsprämie, § 34b, the limit of § 34c per country (the creditable amount is an input), § 15b.

## 3. Corporation and trade tax

Sources: [KStG](https://www.gesetze-im-internet.de/kstg_1977/), [GewStG](https://www.gesetze-im-internet.de/gewstg/) [O], [R 14.1 GewStR 2009](https://www.haufe.de/id/norm/gewstr-2009-zu-14-gewstg-HI2341680.html) (Messbetrag cut to full euro) [2].

| Point | Status |
|---|---|
| Rounding of the shares when several municipalities are involved | **[J]** No rule found. The engine allocates to the cent, in total exactly the Messbetrag |
| § 8c KStG | The loss is dropped and a warning lists the exceptions. Hidden reserves, group clause and § 8d KStG need a person |
| Interest limit, § 4h EStG and § 8a KStG | Not computed. Enter the add-back |

Not covered: Organschaft, § 8b Abs. 7 and 8 KStG (banks, insurers), details of § 9 Nr. 7 GewStG, short fiscal years, the tax contribution account (§ 27 KStG).

## 4. Deadlines and charges

Sources: [AO](https://www.gesetze-im-internet.de/ao_1977/), [Art. 97 § 36 EGAO](https://www.gesetze-im-internet.de/aoeg_1977/art_97__36.html), [UStG](https://www.gesetze-im-internet.de/ustg_1980/), [UStDV](https://www.gesetze-im-internet.de/ustdv_1980/), [HGB](https://www.gesetze-im-internet.de/hgb/), [BGB](https://www.gesetze-im-internet.de/bgb/) [O].

- **Holidays** per state [[2]](https://www.dgb.de/gesetzliche-feiertage-deutschland). One-off holidays in Berlin on [8.5.2025](https://www.berlin.de/aktuelles/9188766-958090-einmaliger-feiertag-am-8-mai-2025.html) and [17.6.2028](https://pardok.parlament-berlin.de/starweb/adis/citat/VT/19/gvbl/g24280460.pdf) are included. Mariä Himmelfahrt counts in [1,708 of 2,056 Bavarian municipalities](https://www.sonntagsblatt.de/artikel/kirche/mariae-himmelfahrt-2026-bayern-wo-am-15-august-geoeffnet-ist-und-wo-nicht) [2], so it is an option (`local`) and not a default.
- **Founders** file VAT returns every month again from 2027. The exception of § 18 Abs. 2 Satz 6 UStG covers only 2021 to 2026 [O].
- **Publication under § 325 HGB** does not move from a weekend to the next workday in the engine **[J]**. The earlier day is the safe one.
- **Delivery abroad** (§ 122 Abs. 2 Nr. 2 AO): one month, moved to the next workday **[J]**.

## 5. Depreciation

Sources: §§ 6, 7 to 7i [EStG](https://www.gesetze-im-internet.de/estg/__7.html), § 253 [HGB](https://www.gesetze-im-internet.de/hgb/__253.html) [O], BMF letter of 22.02.2022 on computers and software (IV C 3 - S 2190/21/10002 :025, BStBl. I S. 187) [O], AfA table for generally usable assets of 15.12.2000 (201 entries).

Checked against [T]: the examples of [H 7.4](https://ao.bundesfinanzministerium.de/esth/2024/) and H 7a EStH. The text of the AfA table comes from a chamber copy, and all 201 lives match the alphabetical index of the same document.

**Takeover from another firm.** `BookPlan.takeover = { date, value, monthsLeft? }` starts the run with the given book value instead of computing the years before.

- `date` is the first day of a fiscal year after the one of the purchase. The first row opens with `value` and shows no addition.
- Linear and declining go on with the value and the months left. The declining maximum still follows the original day of purchase.
- Buildings, special depreciation, pool and electric car keep the original cost as their base, less the reduction under § 7g and plus later cost before the takeover. The last year takes the rest, so the end value is met to the cent.
- Inside the special depreciation period the yearly amount stays on the original cost (§ 7a Abs. 9 EStG), after it the rest is spread over the months left.
- Keep events from before the takeover. Later cost changes the base, and only a recorded write-down allows a later write-up.
- With the computed value as `value`, every method gives exactly the rows it gives without a takeover [T].

| Point | Status |
|---|---|
| Month of the disposal | **[J]** Completed months only. `disposalMonth: 'full'` counts the whole month |
| Electric car, § 7 Abs. 2a EStG: later cost, sale during the year | **[J]** The law is silent. Later cost raises the base, a sale takes the share pro rata |
| Windows for declining AfA before 2020 | Missing, refused in the tax book |
| Short fiscal years | Not covered |

`YearRow.year` is the calendar year in which the fiscal year starts.

## 6. Fees

**StBVV.** Sources: [StBVV](https://www.gesetze-im-internet.de/stbgebv/), BGBl. 2025 I Nr. 105 [O], [chamber of tax advisers in Cologne](https://www.stbk-koeln.de/) [2]. All five tables and 96 activities. Tables before July 2025 are missing: an older engagement needs its old fee entered by hand.

**RVG and GKG.** Sources: [RVG](https://www.gesetze-im-internet.de/rvg/), [GKG](https://www.gesetze-im-internet.de/gkg_2004/), BGBl. 2025 I Nr. 109 [O], [summary of the changes](https://www.haufe.de/recht/rvg-anpassung-was-sich-durch-das-kostbraeg2025-aendert_226_649996.html) [2]. All 42 steps of both official tables match [T]. Open: whether the flat expenses of Nr. 7002 are measured before or after crediting (the engine takes the fee before) **[J]**, the cap of § 15 Abs. 3 RVG, and fees with an amount range.

## 7. Form fields

`forms.json` holds `{ form, title, year, status, source, fields: [{ id, label, line, type, group, kz? }] }`.

| Form | 2025 | 2026 | Main changes in 2026 |
|---|---|---|---|
| Hauptvordruck ESt 1 A | 57 | 58 | New line 38: deliberate departure from electronic data |
| N | 71 | 84 | Corrections of the gross wage, Aktivrente, union dues |
| S | 53 | 53 | |
| G | 72 | 72 | |
| V | 59 | 59 | |
| KAP | 55 | 52 | Fields for futures and defaulted claims are gone |
| R | 41 | 42 | Union dues |
| SO | 60 | 53 | Crypto rebuilt, shares moved to the new Anlage SO-BET |
| Kind | 67 | 68 | Disability |
| Vorsorgeaufwand | 51 | 51 | |
| Sonderausgaben | 46 | 50 | Donations sent electronically |
| Außergewöhnliche Belastungen | 42 | 34 | Disability |
| Haushaltsnahe Aufwendungen | 20 | 20 | The whole form has 15 lines |
| Energetische Maßnahmen | 33 | 31 | |

**Income tax forms.** The BMF published the 2026 forms with a letter of 13 August 2026 [2]. We could not open the original. Lines and codes come from the unofficial reproductions of lohnsteuer-kompakt.de for [2025](https://www.lohnsteuer-kompakt.de/steuerwissen/formulare-fuer-die-steuererklaerung-2025/) and [2026](https://www.lohnsteuer-kompakt.de/steuerwissen/formulare-fuer-die-steuererklaerung-2026/), which say so on every page. A script found every code on its own line in both years [T]. Compare with the official forms before you print or transmit anything.

**KSt 1, GewSt 1 A and ESt 1 B** are no longer published as blank forms: they are filed electronically only. Their lines stand in `zeilen.json`, by year and with their source, 104 entries for KSt 1 with its annexes, 33 for GewSt 1 A, BEG and GewSt 1 D, 50 for ESt 1 B with FB, FE and FE-K. There are three sources:

- `E`, the [help of Mein ELSTER](https://www.elster.de/eportal/helpGlobal?themaGlobal=formulare_eop), official and open without a login. It explains only some lines and never names a Kennzahl.
- `L`, the official [guide for associations](https://download.elster.de/download/dokumente/Leitfaden_Mein_ELSTER_fuer_Vereine.pdf), for the main form KSt 1.
- `S`, the [handbooks of a software maker](https://helpdesk.stotax.de/) to the official forms [2]. The entry aid marks these lines with a star. Of the 98 KSt lines for 2025, 74 rest on it, of the 25 GewSt lines 23.

An entry no source gives a line for has `line: null`, and the entry aid says so. For 2026 the KSt and GewSt forms are not out yet; the aid then names the line of 2025. Kennzahlen of these three forms are not public anywhere: they come with ERiC.

Haufe's robots.txt shuts out AI crawlers. Do not collect its pages by script.

## 8. Yearly update

1. After the Jahressteuergesetz and the social security limits are published: add the year to `est.json`, with source and status.
2. When the BMF calculator offers the year: read at least five values (one request a minute, see its robots.txt) and add them to `est.test.ts`.
3. In August and September: take over the new forms and compare the codes.
4. Check the windows that end soon: declining AfA and electric cars on 31.12.2027, loss carryforward 70 % after 2027, § 7 Abs. 5a and § 7b EStG on 30.9.2029.

## 9. Law of 2027, compared with the program

Read on 30 and 31 December 2026 in the Federal Law Gazette [O]. "Right" means the program already did it, "fixed" means this comparison changed it, "none" means the program has no such function and claims none.

### 9.1 Jahressteuergesetz 2026 (BGBl. 2026 I Nr. 408), article by article

| Article | Change | From | Program | State |
|---|---|---|---|---|
| 1, 2 | § 7c EStG dropped, § 33b Abs. 5 EStG | 2020, 2026 | neither rule was built in | right |
| 3 | § 4 Abs. 2a EStG: interest on tax follows the notice | 23.12.2026 | `charges/report.ts` | right |
| 3 | § 4 Abs. 5 Nr. 14 EStG: no deduction for cash payments above 10,000 euro | payments after 9.7.2027 (§ 52 Abs. 6 Satz 14 EStG) | `core/cash/limit.ts`, `cash/limit.ts`, `closing/helpers/cashLimit.ts`, `kasse.json` | fixed. Named when a payment is typed, booked or read in, on Kasse and in the closing check. Payments to one partner for one invoice count together (Art. 80 Abs. 1 VO (EU) 2024/1624). Refunds, credit notes, cash returned and discount lower the case, an advance waits for its invoice, and never more is moved than stands on the account. One closing entry moves the costs to the non-deductible ones; depreciation that exists only for tax moves only in the tax books. The law does not say whether the whole amount or only the part above the limit is meant: the program takes the whole amount after BT-Drs. 21/9139 p. 127 f. **[J]**, the other reading can be chosen. Input tax stays, § 15 Abs. 1a UStG does not name Nr. 14. The depreciation of an asset paid in cash follows every year, once the asset stands in the register. Costs in a closed year are ticked off as corrected in the tax return |
| 3 | § 6 Abs. 3 Satz 4 EStG: business handed over against a usufruct | transfers after 31.12.2026 | | none |
| 3 | § 6f EStG: split of a purchase price for land and building | contracts after 22.12.2026 | `core/assets/priceSplit.ts` | fixed |
| 3 | §§ 16, 17 EStG: conditional purchase price counts in the year of the sale, whenever the condition occurs | sales after 31.12.2026 | `taxes/laterPrice.ts`, `laterHints.ts` | fixed. The law knows no estimate in the year of the sale: a part that is open counts nothing, the assessment is changed when the condition occurs (§ 175 Abs. 1 Satz 1 Nr. 2 AO, BT-Drs. 21/9139 p. 129). Allowances and § 34 follow. Interest on such a part starts 15 months after the year of the event (§ 233a Abs. 2a AO), also when the first notice did not know of an earlier event; which events a notice knows is read from its amounts **[J]**. Sales until 2026: BFH IV R 9/21, taxed when paid |
| 3 | § 20 Abs. 4a EStG: exchange of shares | 23.12.2026 | | none: the certificate of the bank decides |
| 3 | § 22 Nr. 6 EStG: payment for giving up a usufruct | paid after 31.12.2026 | `taxes/estAnnexes.ts` | fixed. Counts in the year it is received (§ 11 Abs. 1). 60 % for shares under § 17. Costs count in the same share **[J]**. Let private property: § 24 Nr. 1 Buchst. a EStG, old contracts free (BMF 21.10.2026, BFH IX R 4/24). Not under limited liability, § 49 EStG does not name it |
| 3 | § 23 Abs. 1 Satz 1 Nr. 1 Satz 4 EStG: sale of the home as part or consequence of a divorce | all open cases | calculator "Verkauf einer Immobilie", hint in the return | fixed |
| 3 | §§ 32, 33a EStG: no cut for children in the EU and EEA | all open cases | `core/tax/est/states.ts`, `laendergruppen.json` | fixed: the state is chosen, the lists are those of BMF 18.12.2023 (2024), 2.12.2025 (2025) and 23.11.2026 (2026, 2027). Before, the program never cut, and set German child benefit against the allowance everywhere, so returns with a child outside the EU and EEA could be wrong in both directions. Child care (§ 10 Abs. 1 Nr. 5) and support (§ 33a Abs. 1) are cut within the EU too (footnote of the letter, EuGH C-328/20). No child benefit is set against the allowance outside the EU, the EEA and Switzerland (§ 63 Abs. 1 Satz 6; Switzerland: BZSt, Kurzmerkblatt Kindergeld 2025 no. 1.4), only what is entered, up to the German amount (§ 31 Satz 7). A child that moves during the year has one allowance from both parts and one comparison (§ 32 Abs. 6 Satz 5, § 31 Satz 4). The maximum of child care is then cut by months **[J]**, no source says how |
| | § 10 Abs. 1 Nr. 5 and 9, § 26a EStG: maximum for child care and school fees with separate returns | all open cases | `core/tax/est.ts` | fixed on 31.12.2026: each spouse has half of the maximum (BMF 14.3.2012 Rn. 27; Nr. 9 Satz 5: once for each couple). Before, each had all of it. A spouse who is not taxed here without limits: everything with the other one (§ 32 Abs. 6 Satz 3 Nr. 1) |
| 3 | § 34a Abs. 1 Satz 5 EStG; § 7g EStG | profits of 2025 on; all open cases | no text names the old rule | right |
| 3 | § 50c EStG: small amounts up to 100,000 euro | 2027 | `core/tax/deductions/foreign.ts` | right |
| 4 | § 3b EStG: base pay is taxed regular pay only, so without amounts changed into a support fund, direct promise, bicycle or car, saved in a Wertguthaben or free as Aktivrente | pay periods that end after 31.12.2026 | `core/payroll/lines.ts` | fixed |
| 4 | § 34 Abs. 2 Nr. 1 EStG: gains exempt under the InvStG have no reduced rate | 2027 | fields "Darin Gewinn aus Anteilen" and "aus Fonds" at the business and the farm | fixed. The allowance of § 16 Abs. 4 comes off the part without the reduced rate first (H 16 (13) EStH, BFH X R 61/08) |
| 4 | § 35c EStG 5, 5, 5 %; § 50a EStG 500 euro | 1.1.2027 | `est.json`, `deductions` | right |
| 4, 5, 10 | § 39a EStG, § 39b EStG, §§ 41b, 41c, 48b EStG, LStDV | 2028, 2030, 2029 | | **open**: values and forms of those years |
| 6 | § 8c Abs. 1 Satz 9 KStG: a change of shareholders also ends losses under §§ 2a, 15 Abs. 4, 15a and 15b EStG, held directly or through partnerships | 2027 | warning in `core/tax/kst.ts` | fixed (warning). § 8b Abs. 6 KStG: none |
| 7 | § 9 Nr. 7 Satz 3 GewStG: EU companies count from 10 % | all open cases | switch at the participation, `taxes/corporate.ts` | fixed |
| 8, 9 | InvStG for funds in liquidation, § 10 Abs. 3 AStG | 23.12.2026, 2027 | | none |
| 11, 12 | FZulG: ceiling and time limits | 2026, 23.12.2026 | `core/tax/reliefs/research.ts` | right |
| 13, 14 | § 3f UStG: who registers for the OSS gives up the 10,000 euro, small businesses too, because § 19 UStG exempts sales in Germany only | 1.1.2027 | `core/vat/oss.ts`, invoices, recurring invoices, marketplaces | fixed. **Open**: the waiver binds for two calendar years (Satz 3); whether that holds after leaving the OSS (Satz 4) the text does not say. The page names the question beside the end of the registration |
| 14 | § 18k Abs. 1 Satz 4 UStG: small businesses are shut out of the import scheme | 1.1.2027 | `vat/index.ts`, `invoicing/docs.ts` | fixed |
| 14 | OSS for sellers taxed when paid | 1.1.2027 | `vat/oss.ts` | right |
| 14 | § 3g UStG, § 28 Abs. 7: gas and electricity in the OSS | 1.1.2027 | | none |
| 14 | § 13b Abs. 2 Nr. 6 UStG: emission certificates | 1.1.2027 | tax keys 541, 542 | right |
| 14, 15 | § 6b UStG only until 30.6.2029; § 2c UStG, declaration for a VAT group | 2028 to 2030 | code in the EC sales list | **open**: belongs to 2028 and 2029 |
| 18 | § 30 ErbStG: electronic notice | day not fixed | | **open** until the ministry names the day |
| 19 | BewG: farms, Anlagen 27, 27a | 2029 | | **open**: values for 2029 |
| 20 to 24 | AO: § 238 Abs. 1a (0.3 %), §§ 122, 152, 172, 352, 367; FGO § 48 | 1.1.2027 | `charges`; no text names the others | right |
| 25 | MinStG | 2026, 2027 | `meldungen.json`, `globe.ts` | right |
| 28 | PStTG: sellers in third states with an agreement | reports for 2027, due 31.1.2028 | `reliefs/platform.ts` | fixed: states and day of the notice are entered with the report, the next year takes them over; a state that is taken out again leads to a correction of what was sent. On 31.12.2026 no list for Germany was published; the BZSt overview of 19.11.2025 has Canada, New Zealand and the United Kingdom, for Germany "nicht aktiviert" |
| 31 | ESanMV: new minimum values for the building work | work begun after 31.12.2026 | | none: the certificate of the firm decides |
| 23, 26, 27, 29, 30, 32 to 34 | administration, exchange of data, statistics | | | none |

### 9.2 Other laws and ordinances for 2027

| Gazette 2026 I | Change | From | Program | State |
|---|---|---|---|---|
| Nr. 412, cash registers | Unannounced visit is § 146d AO | 1.1.2027 | text in Kasse, kasse.md | fixed |
| Nr. 412 | Duty to use a cash register above 100,000 euro sales and 12,000 euro in cash | 1.1.2028 if exceeded in 2026 (Art. 101a EGAO), later cases 1.7. of the next year | `core/cash/duty.ts`, `cash/duty.ts`, Kasse, Auswertungen aller Mandanten, tab Kassenpflicht | fixed: checked per client from the books, with the day, the known till and the release (§ 146b Abs. 4). Total turnover is one function for the small business card, this duty and the limit of § 24 Abs. 1 UStG (`vat/turnover.ts`, table test over all revenue accounts): taxable, § 25a with the whole price, § 13b, exports and EU sales count; exempt ones of § 4 Nr. 8 i, 9 b, 11 to 29, sales of assets, sales outside Germany, § 3 Abs. 1b without input tax and codeless income do not. § 4 Nr. 8 a to h, 9 a and 10 count only on 8160/8165 (4160/4165), because the books cannot tell a main business from an ancillary one **[J]**. § 19 Abs. 2 counts what was paid: done for clients taxed when paid, except 0 % sales; all others with booked turnover. Cash turnover net of VAT **[J]**. Whether exempt sales in cash count towards 12,000 euro (§ 146b Abs. 1 Satz 2 AO says only "Umsatz mit Bargeld", without § 19 UStG) is open **[J]**: when only they lead over the limit, page and list say "noch zu klären" instead of naming a duty. The end of the duty counts years from 2028 (Art. 101a Abs. 2 EGAO). Letting, investing, private people and municipalities have no duty (Abs. 1 Satz 1). **Open**: receipt by e-mail and report of a new TSE from 2028 |
| Nr. 412 | § 147 Abs. 2 AO, § 257 Abs. 3 HGB: scans, also of annual accounts | 1.1.2027 | `core/exchange/procedureDoc.ts` | right |
| Nr. 432, customs | Hauptzollämter are called Zolldirektionen. The old name may be used until 31.12.2027 | 1.1.2027 | energy tax pages, data and PDF | fixed |
| Nr. 432, GwG | § 19 Abs. 1 Nr. 2: place of birth for the Transparenzregister | duty from 10.7.2027, voluntary before | `reliefs/beneficialOwners.ts` | fixed |
| Nr. 432, GwG | § 7 Abs. 3 deputy, § 56 Abs. 1 Nr. 69a fine without goAML, Anlage 2 | 1.1.2027 | `core/practice/gwg.ts` | fixed |
| Nr. 197 | Trade tax at least 280 % | 2027 | `kst-gewst.json` | right |
| Nr. 197 | § 142 AO: record of crops for farms with books | fiscal years that begin after 1.9.2026 (Art. 100 EGAO) | `core/industry/farming/crops.ts`, `industry/farming/crops.ts`, tab Anbauverzeichnis | fixed. The duty itself is older; it hits farms the tax office has asked to keep books (§ 141 Abs. 1 Satz 1 Nr. 1 or 5). New are the plan of the forest (Abs. 2) and the release by the tax office (Abs. 3), both entered per year. Reminder in the closing only for farms with the duty and only while the year is open. No official form exists; content after the BMF letter of 15.12.1981 |
| Nr. 393 | Electricity tax and § 9b StromStG | 2027 | `zulagen-energie.json` | right |
| Nr. 393 | New tax on sugared drinks | 1.1.2028 | `core/tax/reliefs/drinks.ts`, tab Zuckergetränkesteuer | fixed as far as the law goes. **Open**: ordinance (§ 23) and official form are not published, § 25 (1,000,000 litres) waits for the Commission. Syrup: rate by the sugar of the mixed drink, litres of the goods sold **[J]**, § 3 Abs. 2 names no conversion. § 24: the production of the calendar year decides, not what leaves the warehouse, and only own drinks are free; above 70,000 litres the whole year is taxed **[J]**, from the wording of Abs. 1. Refunds (§ 19) and imports are not covered |
| Nr. 156, 371 | Private pension, § 10a EStG; Frühstartrente | 2027 | `est.json` | right; Frühstartrente: none |
| Nr. 262, 263, 324, 387 | Künstlersozialabgabe 5.0 %, winter levy, SvEV, ceilings | 1.1.2027 | `src/data/lohn` | right, see lohn.md 11 |
| Nr. 152 | ZPO: seizure orders and debt collection | 2027 | `payroll`, `recht` | right |
| Nr. 398, 321, 361, 410 | WPO, HGB (references only), online notary, BGB | 2026 | | nothing to change |
| Nr. 300, 419, 434 | AWV, customs ordinances, list of tax havens | 2026, 2027 | | nothing to change |
| Nr. 199, 215, 289, 320 | Less paperwork in trade law, MaBV §§ 15b, 18, BDSG, AO § 30 | 2026, 2027 | | nothing to change |
| Nr. 307, 376, 409, 436 | Child benefit without application, minimum child support, statistics, BewG § 177 (reference) | 2027 | | nothing to change |

Not opened, because the title shows no link to the program: the gazette numbers on air traffic, training rules, energy supply and the civil service, and the laws of January to June 2026 other than Nr. 132, 137, 143, 152, 156, 192 and 197.

Last changes read at gesetze-im-internet.de on 31 December: no change for 2027 in HGB §§ 267, 267a (size classes), RVG, GKG, StBVV, InsO, UStZustV and EStDV. The GoBD letter of 14.7.2025 is the last one we found.

### 9.3 Yearly values that were not published on 31 December 2026

| Value | Expected | Until then |
|---|---|---|
| Flat amounts for goods taken by the owner 2027 (`sachentnahmen.json`) | January | the closing says that the year is missing, nothing is booked |
| Building price index 2027 (`erbschaft-bewertung.json`) | January | the index of 2026 with a note in the calculation |
| Income tax reform (1.2) | session of the Bundesrat on 29 January | values of 2026 |
| KSt and GewSt forms 2026 | spring | lines of 2025 with a note |

VAT returns 2027, the VAT declaration 2027, the base interest rate and the travel allowances for 2027 are in the data. E-invoices: from 1.1.2027 businesses with more than 800,000 euro sales in the year before have to issue them, the others from 1.1.2028 (§ 27 Abs. 38 UStG). The program states this on the invoice page. It does not stop a PDF invoice.
