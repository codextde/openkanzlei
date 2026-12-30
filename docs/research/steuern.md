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
| Jahressteuergesetz 2026, [BGBl. 2026 I Nr. 408](https://www.recht.bund.de/bgbl/1/2026/408/VO.html), published 22.12.2026 [O] | Interest on tax claims **0.3 % a month from 1.1.2027** (§ 238 Abs. 1a AO), 0.15 % for 2019 to 2026. § 35c EStG from 2027: 5, 5, 5 % |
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
