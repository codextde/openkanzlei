# Annual accounts: E-Bilanz, size classes, notes, disclosure

As of 28 December 2026. German commercial law (HGB) read on gesetze-im-internet.de on that day; E-Bilanz from the taxonomy files, the technical guide 6.10 and the change log on esteuer.de. This is a developer's working paper, not legal advice.

Related data: `src/data/ebilanz/positions.json` (taxonomy positions), `src/data/ebilanz/hgb-map.json` (HGB id → taxonomy element), `src/data/anhang.json` (text blocks), `src/data/checklists.json`.

## 1. Which taxonomy, when

| | 6.9 | 6.10 |
|---|---|---|
| Date in file names | 2025-04-01 | 2026-04-01 |
| Must be used for fiscal years beginning after | 31 Dec 2025 (may be used for 2025) | 31 Dec 2026 (may be used for 2026 or 2026/27) |
| Real transmissions | since 26 May 2026 | planned for May 2027 (ERiC 46); test cases since November 2026 (ERiC 45) |
| BMF letter | 10 June 2025 | 8 June 2026, IV C 6 - S 2133-b/00067/002/023 |

- **Fiscal year 2026 filed before May 2027 → use 6.9.** Our `positions.json` is based on 6.10; its `diff69` block gives the 6.9 state.
- Differences that matter: `is.netIncome.otherTaxes.GrSt` (property tax) and `genInfo.company.id.shareholder.idNotAssigned` exist only in 6.10. `genInfo.report.id.reportElement.reportElements.transmissionNotYetPossible` exists only in 6.9 and is replaced by `detailedInformation.accountbalances.notPossible` at account level.
- **Taxonomy 7.0 is coming in 2027 with another file format** and no parallel run. The preview instances show: enumerations instead of choice tuples (the value is a URI), typed dimensions instead of tuples (`…accountBalances_dimension`, `…shareholder_dimension`, `hbst.transfer_dimension`), and a module `de-bra` as entry point next to `de-gcd`. Review runs until 12 January 2027. So keep the XBRL writer behind a version switch and keep the internal model free of tuples.

Duty to send (§ 5b EStG, § 52 Abs. 11 EStG):

| Content | From fiscal years beginning after |
|---|---|
| Balance sheet, P&L, reconciliation to the tax balance | long in force |
| Unaggregated account proofs (Kontennachweis) | 31 Dec 2024 |
| Fixed asset schedule and asset register; notes, management report, audit report, registers under § 5 Abs. 1 Satz 2 and § 5a Abs. 4 EStG if they exist | 31 Dec 2027 |

The technical guide already asks for the gross asset schedule (part `BAL`) as a rule since 2017.

**Licence.** The taxonomy files say "(c) XBRL Deutschland e.V."; we found no open licence. esteuer.de permits downloads for journalistic use and asks for prior contact otherwise. Ask info@xbrl.de and the RZF NRW (esteuer.de) for written permission before publishing `positions.json` in a public repository.

## 2. The XBRL instance

### 2.1 Frame

1. Exactly two `link:schemaRef`: the GCD shell and one GAAP shell (`shell-fiscal`, or `shell-fiscal-microbilg` for the short P&L of § 275 Abs. 5 HGB). Absolute `http://www.xbrl.de/taxonomies/…` addresses. No own extensions.
2. **Contexts.** One duration for the fiscal year, one instant for the balance sheet date. Identifier scheme `http://www.rzf-nrw.de/Steuernummer`, value = 13-digit national tax number, the same everywhere. Prior-year contexts are allowed only in a commercial balance sheet, never in a tax balance sheet or in reconciliation data. No unused contexts. `scenario` only for the tables in 2.6 and 2.7.
3. **Units.** `iso4217:EUR`, `decimals="2"`; `xbrli:pure` for other numbers.
4. No duplicate facts, no empty or whitespace-only strings, no control characters.
5. Only positions that appear in the presentation network. Only positions allowed for the legal form (EU, PG, KSt) and for the chosen P&L format.

### 2.2 Master data (GCD) that steer the checks

| Element (prefix `de-gcd:genInfo.`) | Meaning |
|---|---|
| `report.id.reportStatus` | `E` final, `V` preliminary. Only `E` fulfils the filing duty, and only then the GAAP mandatory fields are checked |
| `report.id.revisionStatus` | first version, correction, change … |
| `report.id.statementType` | annual accounts, opening balance, closing balance … |
| `report.id.accountingStandard` | `HAOE` one balance sheet for both purposes (Einheitsbilanz); `HGBM` commercial balance plus reconciliation; `AO` tax balance |
| `report.id.incomeStatementFormat`, `…incomeStatementendswithBalProfit` | GKV/UKV/MicroBilG; does it end with Bilanzgewinn |
| `report.id.consolidationRange` | `EA` single accounts only |
| `report.id.reportElement` | list of the parts that follow |
| `report.period.*` | begin and end of the year, balance sheet date; must match the contexts |
| `company.id.*` | name, legal form, tax numbers, address, shareholders |

`reportElement` rule: **a part that is announced must contain a value; a part that is not announced must be missing completely, even as nil.** Codes: `B` balance sheet, `GuV`, `GuVMicroBilG`, `EV` appropriation of profit, `KS` account balances, `STU` reconciliation, `BVV` comparison of business assets, `SGE` tax profit, `SGEP` tax profit of the partnership, `SGEB` special cases, `KKE` capital accounts, `BAL` asset schedule, `CFS` cash flow, `EKE` equity changes, `H` data below the balance sheet, `SA` notes, `L` management report, `EB` opening balance sheet without P&L, and others.

- `GuV` always needs `BVV`. Sole traders and partnerships also need `SGE`; partnerships also `SGEP` and `KKE`.
- Corporations have no `SGE`: the taxable income is calculated in the corporation tax return.

### 2.3 Mandatory fields

| Class in the taxonomy | What to do |
|---|---|
| Mussfeld | Report always. No value → `xsi:nil="true"` |
| Mussfeld, Kontennachweis erwünscht | Older label; since 6.9 the account proof is compulsory anyway |
| Summenmussfeld | Report the sum. If it is not zero, at least one calculated child must be reported |
| Rechnerisch notwendig, soweit vorhanden | Report when there is an amount, so that the sums add up |
| (none) | Voluntary, mostly "davon" positions |

A nil means "cannot be derived from the books". Do not guess. A GmbH with GKV has 51 mandatory fields in GCD, 131 in the balance sheet, 215 in the P&L and 7 in BVV.

Algorithm: take all positions with `mandatory` ≠ null where `legalForms` and `format` fit and the part is announced; drop `notPermittedFor` = steuerlich for tax balances and the positions meant only for special balance sheets of partners; write the value, else nil. Then add every parent of a reported position.

### 2.4 Kontennachweis (account proof)

A tuple per account below the position it is mapped to:

```xml
<de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.ass.currAss.cashEquiv.bank</de-gaap-ci:detailedInformation.accountbalances.positionName>
  <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">1800</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
  <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Bank</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
  <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">38100.00</de-gaap-ci:detailedInformation.accountbalances.amount>
  <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
</de-gaap-ci:detailedInformation.accountBalances>
```

- Order fixed; `notPossible` only in 6.10.
- Needed for every reported position that enters a sum and has no reported calculated child. Not for "davon" positions.
- `positionName` must be reported in the current year. The sum of the accounts should equal the position (an automatic check is planned, so check it ourselves).
- If there are no accounts: `notPossible` = true without number and text, once per position.

### 2.5 Überleitungsrechnung (reconciliation to tax values)

Used with `accountingStandard` = `HGBM` and part `STU`. One tuple per matter. All values are **differences** (tax minus commercial), listed for the position **and every parent up to the sum**. Our example: a provision of 8,000 is not allowed for tax purposes.

```xml
<de-gaap-ci:hbst.transfer>
  <de-gaap-ci:hbst.transfer.kind>
    <de-gaap-ci:hbst.transfer.kind.changeValue contextRef="D">Wertansatz</de-gaap-ci:hbst.transfer.kind.changeValue>
  </de-gaap-ci:hbst.transfer.kind>
  <de-gaap-ci:hbst.transfer.bsEqLiab>
    <de-gaap-ci:hbst.transfer.bsEqLiab.name contextRef="D">de-gaap-ci:bs.eqLiab.accruals.other.expenditure</de-gaap-ci:hbst.transfer.bsEqLiab.name>
    <de-gaap-ci:hbst.transfer.bsEqLiab.changeValueActualPeriod contextRef="D" unitRef="EUR" decimals="2">-8000.00</de-gaap-ci:hbst.transfer.bsEqLiab.changeValueActualPeriod>
  </de-gaap-ci:hbst.transfer.bsEqLiab>
  <!-- same for bs.eqLiab.accruals.other and bs.eqLiab.accruals: -8000
       +8000 for bs.eqLiab.equity.netIncome.taxBalanceGenerally.transferDiffTaxAccounts,
             bs.eqLiab.equity.netIncome.taxBalanceGenerally and bs.eqLiab.equity -->
  <de-gaap-ci:hbst.transfer.isChangeNetIncome>
    <de-gaap-ci:hbst.transfer.isChangeNetIncome.name contextRef="D">de-gaap-ci:is.netIncome</de-gaap-ci:hbst.transfer.isChangeNetIncome.name>
    <de-gaap-ci:hbst.transfer.isChangeNetIncome.changeValueActualPeriod contextRef="D" unitRef="EUR" decimals="2">8000.00</de-gaap-ci:hbst.transfer.isChangeNetIncome.changeValueActualPeriod>
  </de-gaap-ci:hbst.transfer.isChangeNetIncome>
  <!-- plus the expense position (-8000) and all its parents -->
</de-gaap-ci:hbst.transfer>
```

- Commercial value + difference must give a valid tax balance sheet. Positions that are not allowed for tax (own intangible assets, deferred tax, offsetting surplus) must be brought to zero here.
- Effects of earlier years go to `changeValuePreviousPeriod` and to `…taxBalanceGenerally.finalPrev` in the next year.
- `is.netIncome.collItemChangeProfitHbst` is a collecting position that may appear only inside the reconciliation.

### 2.6 Tax profit and comparison of business assets

- **All with a P&L:** part `BVV`: `BVV.profitLoss` = assets at year end (equity − deficit) − assets at last year end + withdrawals − contributions ± adjustments = `is.netIncome`.
- **Sole trader, partnership:** part `SGE` (positions `fpl…`). Start = P&L result, then additions outside the balance sheet (non-deductible expenses, trade tax § 4 Abs. 5b EStG, § 4 Abs. 4a interest, § 7g) and deductions (tax-free income, § 3 Nr. 40).
- **Partnership:** part `SGEP` (`fplgm…`) for the profit of the partnership as a whole.
- Checks: gifts or entertainment in the P&L require `fpl.additions.nonDeductableExpEStG4_5EStG4_7`; income tax expense requires one of the tax additions.

### 2.7 Capital accounts (KKE), only partnerships

Each partner has a `shareholder` tuple in GCD with a key; the same key is the typed dimension. A context looks like this:

```xml
<xbrli:scenario>
  <xbrldi:explicitMember dimension="de-gaap-ci:dim_kindsOfEquityAccounts">de-gaap-ci:table.kke.allKindsOfEquityAccounts</xbrldi:explicitMember>
  <xbrldi:explicitMember dimension="de-gaap-ci:dim_taxTrans">de-gaap-ci:dim_taxBal</xbrldi:explicitMember>
  <xbrldi:typedMember dimension="de-gaap-ci:dim_partnerKey"><de-gaap-ci:dim_keyType>0001</de-gaap-ci:dim_keyType></xbrldi:typedMember>
</xbrli:scenario>
```

- The `table.kke…` ids are listed in `positions.json` under `tables.capitalAccounts`, not in `positions`.
- Lines below `table.kke.sumEquityAccounts.sumYearEnd`: `.begin`, `.deposits`, `.withdrawals` (subtract), `.capAdjust6bRes`, `.incomeShare`, `.capitalMovements`, `.capitalAdjustmentOther`.
- Report every parent combination too: for a limited partner's fixed capital also "all limited partners" and "all kinds of accounts".
- The income shares of all partners add up to `is.netIncome`.
- Loans of partners that are debt are not capital accounts.

### 2.8 Asset schedule (BAL)

- Dimension `dim_changes.nt.ass.gross`, member = the balance sheet position (`bs.ass.fixAss…`), plus `dim_taxTrans`. Einheitsbilanz: only `dim_taxBal`.
- Book value = gross − accumulated depreciation + write-ups, and must equal the balance sheet.
- Gross: beginning, additions, disposals, transfers. Depreciation: beginning, of the period (regular, extraordinary, § 7g, § 6b), additions, on disposals, on transfers.
- The full list of lines is in `positions.json` under `tables.assetMovement`.

### 2.9 Checks before sending

1. Assets = equity and liabilities.
2. Corporation without Bilanzgewinn: `bs.eqLiab.equity.netIncome` + `…taxBalanceGenerally.transferDiffTaxAccounts` = `is.netIncome`.
3. Corporation with Bilanzgewinn: `bs.eqLiab.equity.profitLoss` = `incomeUse.gainLoss`; part `EV` is sent; retained earnings and net income are empty in the balance sheet.
4. Sole trader: net income in the private account = `is.netIncome`. Partnership: see 2.7.
5. BVV result = P&L result. `fpl.netIncome` = `is.netIncome`.
6. Every sum of the calculation network is right to the cent; use `calc` (+1/−1) in `positions.json`.
7. Mandatory fields, announced parts, account proofs as above.

### 2.10 Sending

ELSTER envelope version 11: procedure `ElsterBilanz`, data type `Bilanz`, operation `send-Auth`; test marker `700000004`; receiver = four-digit number of the tax office. User data:

```xml
<ebilanz:EBilanz version="000002" xmlns:ebilanz="http://rzf.fin-nrw.de/RMS/EBilanz/2016/XMLSchema">
  <ebilanz:stichtag>20261231</ebilanz:stichtag>
  <!-- the xbrli:xbrl element -->
</ebilanz:EBilanz>
```

Building the envelope, checking, encrypting and signing is the job of the ERiC library; it needs the ELSTER developer access and a manufacturer ID.

### 2.11 Minimal valid example

Muster GmbH, 2026, one balance sheet for both purposes, status preliminary, GKV. Assets 50,000 (equipment 11,900, bank 38,100); equity 37,000, tax provisions 3,000, payables 10,000; profit 7,000.

**Tested:** schema and calculation check with Arelle 2.49.0 against the original 6.10 files, no errors; counter-tests with a wrong amount and a wrong tax number were reported. **Not tested:** ERiC. Compliance with the ERiC rules is read from the technical guide only. For status "final" add nil for all other mandatory fields that apply (2.3).

```xml
<?xml version="1.0" encoding="UTF-8"?>
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:link="http://www.xbrl.org/2003/linkbase"
    xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:iso4217="http://www.xbrl.org/2003/iso4217"
    xmlns:de-gcd="http://www.xbrl.de/taxonomies/de-gcd-2026-04-01"
    xmlns:de-gaap-ci="http://www.xbrl.de/taxonomies/de-gaap-ci-2026-04-01">
  <link:schemaRef xlink:type="simple" xlink:href="http://www.xbrl.de/taxonomies/de-gcd-2026-04-01/de-gcd-2026-04-01-shell.xsd"/>
  <link:schemaRef xlink:type="simple" xlink:href="http://www.xbrl.de/taxonomies/de-gaap-ci-2026-04-01/de-gaap-ci-2026-04-01-shell-fiscal.xsd"/>
  <xbrli:context id="I">
    <xbrli:entity><xbrli:identifier scheme="http://www.rzf-nrw.de/Steuernummer">5192050001265</xbrli:identifier></xbrli:entity>
    <xbrli:period><xbrli:instant>2026-12-31</xbrli:instant></xbrli:period>
  </xbrli:context>
  <xbrli:context id="D">
    <xbrli:entity><xbrli:identifier scheme="http://www.rzf-nrw.de/Steuernummer">5192050001265</xbrli:identifier></xbrli:entity>
    <xbrli:period><xbrli:startDate>2026-01-01</xbrli:startDate><xbrli:endDate>2026-12-31</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <xbrli:unit id="EUR"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit>
  <!-- GCD: master data -->
  <de-gcd:genInfo.doc.id.generationDate contextRef="D">2027-03-15</de-gcd:genInfo.doc.id.generationDate>
  <de-gcd:genInfo.report.id.reportStatus>
    <de-gcd:genInfo.report.id.reportStatus.reportStatus.V contextRef="D">vorläufig</de-gcd:genInfo.report.id.reportStatus.reportStatus.V>
  </de-gcd:genInfo.report.id.reportStatus>
  <de-gcd:genInfo.report.id.revisionStatus>
    <de-gcd:genInfo.report.id.revisionStatus.revisionStatus.E contextRef="D">erstmalig</de-gcd:genInfo.report.id.revisionStatus.revisionStatus.E>
  </de-gcd:genInfo.report.id.revisionStatus>
  <de-gcd:genInfo.report.id.reportElement>
    <de-gcd:genInfo.report.id.reportElement.reportElements.B contextRef="D">Bilanz</de-gcd:genInfo.report.id.reportElement.reportElements.B>
    <de-gcd:genInfo.report.id.reportElement.reportElements.GuV contextRef="D">GuV</de-gcd:genInfo.report.id.reportElement.reportElements.GuV>
    <de-gcd:genInfo.report.id.reportElement.reportElements.BVV contextRef="D">Betriebsvermögensvergleich</de-gcd:genInfo.report.id.reportElement.reportElements.BVV>
    <de-gcd:genInfo.report.id.reportElement.reportElements.KS contextRef="D">Kontensalden</de-gcd:genInfo.report.id.reportElement.reportElements.KS>
    <de-gcd:genInfo.report.id.reportElement.reportElements.EB contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.report.id.reportElement.reportElements.EV contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.report.id.reportElement.reportElements.BAL contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.report.id.reportElement.reportElements.STU contextRef="D" xsi:nil="true"/>
  </de-gcd:genInfo.report.id.reportElement>
  <de-gcd:genInfo.report.id.statementType>
    <de-gcd:genInfo.report.id.statementType.statementType.E contextRef="D">Jahresabschluss</de-gcd:genInfo.report.id.statementType.statementType.E>
  </de-gcd:genInfo.report.id.statementType>
  <de-gcd:genInfo.report.id.statementType.tax>
    <de-gcd:genInfo.report.id.statementType.tax.statementTypeTax.GHB contextRef="D" xsi:nil="true"/>
  </de-gcd:genInfo.report.id.statementType.tax>
  <de-gcd:genInfo.report.id.incomeStatementendswithBalProfit contextRef="D">false</de-gcd:genInfo.report.id.incomeStatementendswithBalProfit>
  <de-gcd:genInfo.report.id.accountingStandard>
    <de-gcd:genInfo.report.id.accountingStandard.accountingStandard.HAOE contextRef="D">Einheitsbilanz</de-gcd:genInfo.report.id.accountingStandard.accountingStandard.HAOE>
  </de-gcd:genInfo.report.id.accountingStandard>
  <de-gcd:genInfo.report.id.specialAccountingStandard>
    <de-gcd:genInfo.report.id.specialAccountingStandard.K contextRef="D">Kerntaxonomie</de-gcd:genInfo.report.id.specialAccountingStandard.K>
  </de-gcd:genInfo.report.id.specialAccountingStandard>
  <de-gcd:genInfo.report.id.incomeStatementFormat>
    <de-gcd:genInfo.report.id.incomeStatementFormat.incomeStatementFormat.GKV contextRef="D">Gesamtkostenverfahren</de-gcd:genInfo.report.id.incomeStatementFormat.incomeStatementFormat.GKV>
  </de-gcd:genInfo.report.id.incomeStatementFormat>
  <de-gcd:genInfo.report.id.consolidationRange>
    <de-gcd:genInfo.report.id.consolidationRange.consolidationRange.EA contextRef="D">Einzelabschluss</de-gcd:genInfo.report.id.consolidationRange.consolidationRange.EA>
  </de-gcd:genInfo.report.id.consolidationRange>
  <de-gcd:genInfo.report.id.accordingTo>
    <de-gcd:genInfo.report.id.accordingTo.name contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.report.id.accordingTo.idNo>
      <de-gcd:genInfo.company.id.idNo.type.companyId.ST13 contextRef="D" xsi:nil="true"/>
      <de-gcd:genInfo.company.id.idNo.type.companyId.STWID contextRef="D" xsi:nil="true"/>
      <de-gcd:genInfo.company.id.idNo.type.companyId.BF4 contextRef="D" xsi:nil="true"/>
    </de-gcd:genInfo.report.id.accordingTo.idNo>
    <de-gcd:genInfo.report.id.accordingTo.yearEnd contextRef="D" xsi:nil="true"/>
  </de-gcd:genInfo.report.id.accordingTo>
  <de-gcd:genInfo.report.period.fiscalYearBegin contextRef="D">2026-01-01</de-gcd:genInfo.report.period.fiscalYearBegin>
  <de-gcd:genInfo.report.period.fiscalYearEnd contextRef="D">2026-12-31</de-gcd:genInfo.report.period.fiscalYearEnd>
  <de-gcd:genInfo.report.period.balSheetClosingDate contextRef="D">2026-12-31</de-gcd:genInfo.report.period.balSheetClosingDate>
  <de-gcd:genInfo.report.period.fiscalPreviousYearBegin contextRef="D">2025-01-01</de-gcd:genInfo.report.period.fiscalPreviousYearBegin>
  <de-gcd:genInfo.report.period.fiscalPreviousYearEnd contextRef="D">2025-12-31</de-gcd:genInfo.report.period.fiscalPreviousYearEnd>
  <de-gcd:genInfo.report.period.balSheetClosingDatePreviousYear contextRef="D">2025-12-31</de-gcd:genInfo.report.period.balSheetClosingDatePreviousYear>
  <de-gcd:genInfo.company.id.name contextRef="D">Muster GmbH</de-gcd:genInfo.company.id.name>
  <de-gcd:genInfo.company.id.legalStatus>
    <de-gcd:genInfo.company.id.legalStatus.legalStatus.GMBH contextRef="D">GmbH</de-gcd:genInfo.company.id.legalStatus.legalStatus.GMBH>
  </de-gcd:genInfo.company.id.legalStatus>
  <de-gcd:genInfo.company.id.location.street contextRef="D">Musterstraße</de-gcd:genInfo.company.id.location.street>
  <de-gcd:genInfo.company.id.location.houseNo contextRef="D">1</de-gcd:genInfo.company.id.location.houseNo>
  <de-gcd:genInfo.company.id.location.zipCode contextRef="D">40476</de-gcd:genInfo.company.id.location.zipCode>
  <de-gcd:genInfo.company.id.location.city contextRef="D">Düsseldorf</de-gcd:genInfo.company.id.location.city>
  <de-gcd:genInfo.company.id.location.country contextRef="D">Deutschland</de-gcd:genInfo.company.id.location.country>
  <de-gcd:genInfo.company.id.idNo>
    <de-gcd:genInfo.company.id.idNo.type.companyId.ST13 contextRef="D">5192050001265</de-gcd:genInfo.company.id.idNo.type.companyId.ST13>
    <de-gcd:genInfo.company.id.idNo.type.companyId.STID contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.company.id.idNo.type.companyId.STWID contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.company.id.idNo.type.companyId.BF4 contextRef="D">5192</de-gcd:genInfo.company.id.idNo.type.companyId.BF4>
  </de-gcd:genInfo.company.id.idNo>
  <de-gcd:genInfo.company.id.business contextRef="D">Beratung</de-gcd:genInfo.company.id.business>
  <de-gcd:genInfo.company.id.incomeClassification>
    <de-gcd:genInfo.company.id.incomeClassification.trade contextRef="D">Einkünfte aus Gewerbebetrieb</de-gcd:genInfo.company.id.incomeClassification.trade>
  </de-gcd:genInfo.company.id.incomeClassification>
  <de-gcd:genInfo.company.id.entityWithTaxablePurposeBusiness>
    <de-gcd:genInfo.company.id.entityWithTaxablePurposeBusiness.normal contextRef="D" xsi:nil="true"/>
  </de-gcd:genInfo.company.id.entityWithTaxablePurposeBusiness>
  <de-gcd:genInfo.company.id.domesticBranchOfForeignCompany>
    <de-gcd:genInfo.company.id.domesticBranchOfForeignCompany.other contextRef="D" xsi:nil="true"/>
  </de-gcd:genInfo.company.id.domesticBranchOfForeignCompany>
  <de-gcd:genInfo.company.id.shareholder>
    <de-gcd:genInfo.company.id.shareholder.name contextRef="D">Erika Muster</de-gcd:genInfo.company.id.shareholder.name>
    <de-gcd:genInfo.company.id.shareholder.id contextRef="D">0001</de-gcd:genInfo.company.id.shareholder.id>
    <de-gcd:genInfo.company.id.shareholder.taxnumber contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.company.id.shareholder.taxid contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.company.id.shareholder.WID contextRef="D" xsi:nil="true"/>
    <de-gcd:genInfo.company.id.shareholder.legalStatus>
      <de-gcd:genInfo.company.id.shareholder.legalStatus.legalStatus.NPP contextRef="D">natürliche Person</de-gcd:genInfo.company.id.shareholder.legalStatus.legalStatus.NPP>
    </de-gcd:genInfo.company.id.shareholder.legalStatus>
    <de-gcd:genInfo.company.id.shareholder.ShareDivideKey>
      <de-gcd:genInfo.company.id.shareholder.ShareDivideKey.numerator contextRef="D">1</de-gcd:genInfo.company.id.shareholder.ShareDivideKey.numerator>
      <de-gcd:genInfo.company.id.shareholder.ShareDivideKey.denominator contextRef="D">1</de-gcd:genInfo.company.id.shareholder.ShareDivideKey.denominator>
    </de-gcd:genInfo.company.id.shareholder.ShareDivideKey>
  </de-gcd:genInfo.company.id.shareholder>
  <!-- Bilanz -->
  <de-gaap-ci:bs.ass contextRef="I" unitRef="EUR" decimals="2">50000.00</de-gaap-ci:bs.ass>
  <de-gaap-ci:bs.ass.currAss contextRef="I" unitRef="EUR" decimals="2">50000.00</de-gaap-ci:bs.ass.currAss>
  <de-gaap-ci:bs.ass.currAss.receiv contextRef="I" unitRef="EUR" decimals="2">11900.00</de-gaap-ci:bs.ass.currAss.receiv>
  <de-gaap-ci:bs.ass.currAss.receiv.trade contextRef="I" unitRef="EUR" decimals="2">11900.00</de-gaap-ci:bs.ass.currAss.receiv.trade>
  <de-gaap-ci:bs.ass.currAss.receiv.trade.other contextRef="I" unitRef="EUR" decimals="2">11900.00</de-gaap-ci:bs.ass.currAss.receiv.trade.other>
  <de-gaap-ci:bs.ass.currAss.cashEquiv contextRef="I" unitRef="EUR" decimals="2">38100.00</de-gaap-ci:bs.ass.currAss.cashEquiv>
  <de-gaap-ci:bs.ass.currAss.cashEquiv.bank contextRef="I" unitRef="EUR" decimals="2">38100.00</de-gaap-ci:bs.ass.currAss.cashEquiv.bank>
  <de-gaap-ci:bs.eqLiab contextRef="I" unitRef="EUR" decimals="2">50000.00</de-gaap-ci:bs.eqLiab>
  <de-gaap-ci:bs.eqLiab.equity contextRef="I" unitRef="EUR" decimals="2">37000.00</de-gaap-ci:bs.eqLiab.equity>
  <de-gaap-ci:bs.eqLiab.equity.subscribed contextRef="I" unitRef="EUR" decimals="2">25000.00</de-gaap-ci:bs.eqLiab.equity.subscribed>
  <de-gaap-ci:bs.eqLiab.equity.subscribed.corp contextRef="I" unitRef="EUR" decimals="2">25000.00</de-gaap-ci:bs.eqLiab.equity.subscribed.corp>
  <de-gaap-ci:bs.eqLiab.equity.retainedEarnings contextRef="I" unitRef="EUR" decimals="2">5000.00</de-gaap-ci:bs.eqLiab.equity.retainedEarnings>
  <de-gaap-ci:bs.eqLiab.equity.netIncome contextRef="I" unitRef="EUR" decimals="2">7000.00</de-gaap-ci:bs.eqLiab.equity.netIncome>
  <de-gaap-ci:bs.eqLiab.accruals contextRef="I" unitRef="EUR" decimals="2">3000.00</de-gaap-ci:bs.eqLiab.accruals>
  <de-gaap-ci:bs.eqLiab.accruals.tax contextRef="I" unitRef="EUR" decimals="2">3000.00</de-gaap-ci:bs.eqLiab.accruals.tax>
  <de-gaap-ci:bs.eqLiab.accruals.tax.gewst contextRef="I" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:bs.eqLiab.accruals.tax.gewst>
  <de-gaap-ci:bs.eqLiab.accruals.tax.kst contextRef="I" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:bs.eqLiab.accruals.tax.kst>
  <de-gaap-ci:bs.eqLiab.liab contextRef="I" unitRef="EUR" decimals="2">10000.00</de-gaap-ci:bs.eqLiab.liab>
  <de-gaap-ci:bs.eqLiab.liab.trade contextRef="I" unitRef="EUR" decimals="2">10000.00</de-gaap-ci:bs.eqLiab.liab.trade>
  <de-gaap-ci:bs.eqLiab.liab.trade.genOther contextRef="I" unitRef="EUR" decimals="2">10000.00</de-gaap-ci:bs.eqLiab.liab.trade.genOther>
  <!-- GuV (GKV) -->
  <de-gaap-ci:is.netIncome contextRef="D" unitRef="EUR" decimals="2">7000.00</de-gaap-ci:is.netIncome>
  <de-gaap-ci:is.netIncome.eat contextRef="D" unitRef="EUR" decimals="2">7000.00</de-gaap-ci:is.netIncome.eat>
  <de-gaap-ci:is.netIncome.regular.operatingTC contextRef="D" unitRef="EUR" decimals="2">10000.00</de-gaap-ci:is.netIncome.regular.operatingTC>
  <de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit>
  <de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput>
  <de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales>
  <de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales>
  <de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales.generalRateVAT contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales.generalRateVAT>
  <de-gaap-ci:is.netIncome.regular.operatingTC.otherCost contextRef="D" unitRef="EUR" decimals="2">90000.00</de-gaap-ci:is.netIncome.regular.operatingTC.otherCost>
  <de-gaap-ci:is.netIncome.regular.operatingTC.otherCost.misc contextRef="D" unitRef="EUR" decimals="2">90000.00</de-gaap-ci:is.netIncome.regular.operatingTC.otherCost.misc>
  <de-gaap-ci:is.netIncome.tax contextRef="D" unitRef="EUR" decimals="2">3000.00</de-gaap-ci:is.netIncome.tax>
  <de-gaap-ci:is.netIncome.tax.kst contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:is.netIncome.tax.kst>
  <de-gaap-ci:is.netIncome.tax.gewst contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:is.netIncome.tax.gewst>
  <!-- steuerlicher Betriebsvermögensvergleich -->
  <de-gaap-ci:BVV.profitLoss contextRef="D" unitRef="EUR" decimals="2">7000.00</de-gaap-ci:BVV.profitLoss>
  <de-gaap-ci:BVV.profitLoss.assetsCurrentYear contextRef="D" unitRef="EUR" decimals="2">37000.00</de-gaap-ci:BVV.profitLoss.assetsCurrentYear>
  <de-gaap-ci:BVV.profitLoss.assetsPreviousYear contextRef="D" unitRef="EUR" decimals="2">30000.00</de-gaap-ci:BVV.profitLoss.assetsPreviousYear>
  <de-gaap-ci:BVV.profitLoss.assetsPreviousYear.assets contextRef="D" unitRef="EUR" decimals="2">30000.00</de-gaap-ci:BVV.profitLoss.assetsPreviousYear.assets>
  <!-- Kontennachweis: one tuple per account and position, for every leaf -->
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.ass.currAss.receiv.trade.other</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">1200</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Forderungen aus Lieferungen und Leistungen</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">11900.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.ass.currAss.cashEquiv.bank</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">1800</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Bank</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">38100.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.equity.subscribed.corp</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">2900</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Gezeichnetes Kapital</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">25000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.equity.retainedEarnings</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">2970</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Gewinnvortrag vor Verwendung</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">5000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.equity.netIncome</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D" xsi:nil="true"/>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D" xsi:nil="true"/>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">7000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">true</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.accruals.tax.kst</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">3040</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Körperschaftsteuerrückstellung</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.accruals.tax.gewst</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">3035</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Gewerbesteuerrückstellung</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:bs.eqLiab.liab.trade.genOther</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">3300</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Verbindlichkeiten aus Lieferungen und Leistungen</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">10000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales.generalRateVAT</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">4400</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Erlöse 19 % USt</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">100000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:is.netIncome.regular.operatingTC.otherCost.misc</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">6300</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Sonstige betriebliche Aufwendungen</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">90000.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:is.netIncome.tax.kst</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">7600</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Körperschaftsteuer</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
  <de-gaap-ci:detailedInformation.accountBalances>
    <de-gaap-ci:detailedInformation.accountbalances.positionName contextRef="D">de-gaap-ci:is.netIncome.tax.gewst</de-gaap-ci:detailedInformation.accountbalances.positionName>
    <de-gaap-ci:detailedInformation.accountbalances.accountNumber contextRef="D">7610</de-gaap-ci:detailedInformation.accountbalances.accountNumber>
    <de-gaap-ci:detailedInformation.accountbalances.accountDescription contextRef="D">Gewerbesteuer</de-gaap-ci:detailedInformation.accountbalances.accountDescription>
    <de-gaap-ci:detailedInformation.accountbalances.amount contextRef="D" unitRef="EUR" decimals="2">1500.00</de-gaap-ci:detailedInformation.accountbalances.amount>
    <de-gaap-ci:detailedInformation.accountbalances.notPossible contextRef="D">false</de-gaap-ci:detailedInformation.accountbalances.notPossible>
  </de-gaap-ci:detailedInformation.accountBalances>
</xbrli:xbrl>
```

## 3. Size classes

Two of three limits must be kept (or exceeded) on two consecutive balance sheet dates (§ 267 Abs. 4 HGB; new companies: first date counts). The values apply to fiscal years beginning after 31 December 2023; we found no later change.

| Class | Balance sheet total | Revenue (12 months) | Employees (average) |
|---|---|---|---|
| Micro, § 267a | ≤ 450,000 € | ≤ 900,000 € | ≤ 10 |
| Small, § 267 Abs. 1 | ≤ 7,500,000 € | ≤ 15,000,000 € | ≤ 50 |
| Medium, § 267 Abs. 2 | ≤ 25,000,000 € | ≤ 50,000,000 € | ≤ 250 |
| Large, § 267 Abs. 3 | above | above | above |

- Balance sheet total = letters A to E of the assets, without a deficit not covered by equity (Abs. 4a).
- Employees = quarter-end counts divided by four, without trainees (Abs. 5).
- Capital-market oriented (§ 264d) = always large. Investment and holding companies cannot be micro (§ 267a Abs. 3).
- Applies also to partnerships without a natural person as unlimited partner (§ 264a), e.g. GmbH & Co. KG.
- Program: store the class per year for each of the three values, and derive the legal class from this year and last year. If the two years differ, the class of the year before stays.

## 4. What each class must prepare

| | Micro | Small | Medium | Large |
|---|---|---|---|---|
| Preparation (§ 264 Abs. 1) | 6 months | 6 months | 3 months | 3 months |
| Balance sheet (§ 266 Abs. 1) | letters only | letters and Roman numerals | full | full |
| P&L (§§ 275, 276) | short form § 275 Abs. 5 possible | Rohergebnis possible | Rohergebnis possible | full |
| Notes (§§ 284 ff.) | not needed if data stand below the balance sheet | reduced | nearly full | full |
| Asset schedule (§ 284 Abs. 3) | no | no | yes | yes |
| Deferred tax (§ 274) | no | no | yes | yes |
| Management report (§ 289) | no | no | yes | yes |
| Audit (§ 316) | no | no | yes | yes |
| Approval by shareholders (§ 42a GmbHG) | 11 months | 11 months | 8 months | 8 months |

The six months apply only if that is in line with proper business; in a crisis much earlier.

**Micro without notes**: below the balance sheet give contingent liabilities (§ 268 Abs. 7), loans to managers (§ 285 Nr. 9 c), and for an AG own shares (§ 160 Abs. 3 Satz 2 AktG). If the short P&L or the short balance sheet is used, no fair value measurement is allowed, not even for plan assets (§ 253 Abs. 1 Satz 5 and 6). The same holds for the other micro reliefs (no notes, deposit).

**Always on the accounts** (§ 264 Abs. 1a): firm, seat, register court and number, liquidation if any.

**GmbH, all classes:** loans, receivables and liabilities towards shareholders separately or in the notes (§ 42 Abs. 3 GmbHG). GmbH & Co. KG: the same in § 264c Abs. 1 HGB.

**Balance sheet notes, all classes that show the item:** receivables with more than one year (§ 268 Abs. 4), liabilities up to one year and over one year (§ 268 Abs. 5).

### 4.1 Notes by size

`x` = required, `–` = not required, `(x)` = with relief.

| Law | Content | Small | Medium | Large |
|---|---|---|---|---|
| § 284 Abs. 2 Nr. 1 | Accounting and valuation methods | x | x | x |
| § 284 Abs. 2 Nr. 2 | Changes of methods, with reasons and effect | x | x | x |
| § 284 Abs. 2 Nr. 3 | Differences from group valuation, LIFO | – | x | x |
| § 284 Abs. 2 Nr. 4 | Interest in production cost | x | x | x |
| § 284 Abs. 3 | Asset schedule | – | x | x |
| § 264 Abs. 2 Satz 2 | Extra data if no true and fair view | x | x | x |
| § 265 Abs. 1, 2 | Break in presentation, prior year not comparable | x | x | x |
| § 253 Abs. 6 Satz 3 | Pension discount difference (10-year/7-year average) | x | x | x |
| § 268 Abs. 7 | Contingent liabilities with securities | x | x | x |
| § 268 Abs. 4 S. 2, Abs. 5 S. 3, Abs. 6 | Larger accruals arising later, discount | – | x | x |
| § 285 Nr. 1 | Liabilities over five years, secured liabilities | x | x | x |
| Nr. 2 | The same per item (liability table) | – | x | x |
| Nr. 3 | Off-balance-sheet transactions | – | x | x |
| Nr. 3a | Other financial commitments | x | x | x |
| Nr. 4 | Revenue by activity and region | – | – | x |
| Nr. 7 | Average number of employees | x, without groups | x | x |
| Nr. 8 | Material and staff costs with UKV | – | x | x |
| Nr. 9 a, b | Pay of managers and former managers | – | x, see § 286 Abs. 4 | x, see § 286 Abs. 4 |
| Nr. 9 c | Advances, loans and guarantees for managers | x | x | x |
| Nr. 10 | Names of managers and supervisory board | – | x | x |
| Nr. 11, 11a, 11b | Holdings | – | x, see § 286 Abs. 3 | x |
| Nr. 12 | Other provisions explained | – | x | x |
| Nr. 13 | Useful life of goodwill | x | x | x |
| Nr. 14 | Parent, largest group | – | x | x |
| Nr. 14a | Parent, smallest group | x, without place | x | x |
| Nr. 15 | General partners (GmbH & Co. KG) | – | x | x |
| Nr. 15a | Participation rights, options | – | x | x |
| Nr. 16 | Corporate governance statement (listed AG) | x | x | x |
| Nr. 17 | Audit fee | – | (x) or on request to the WPK | x |
| Nr. 18, 19 | Financial assets above fair value, derivatives | – | x | x |
| Nr. 20 | Instruments at fair value | x | x | x |
| Nr. 21 | Related party deals not at arm's length | – | (x) only shareholders, holdings, organs | x |
| Nr. 22 | Research and development if capitalised | – | x | x |
| Nr. 23 | Hedge accounting | x | x | x |
| Nr. 24 | Pension assumptions | – | x | x |
| Nr. 25 | Offsetting of plan assets | x | x | x |
| Nr. 26 | Investment funds over 10 % | – | x | x |
| Nr. 27 | Risk of contingent liabilities | – | x | x |
| Nr. 28 | Amounts barred from distribution | – | x | x |
| Nr. 29 | Deferred tax: reasons and rates | – | – | x |
| Nr. 30 | Deferred tax balances and changes | – | x | x |
| Nr. 30a | Minimum tax | – | x | x |
| Nr. 31 | Exceptional income and expenses | x | x | x |
| Nr. 32 | Income and expenses of other periods | – | – | x |
| Nr. 33 | Events after the balance sheet date | – | x | x |
| Nr. 34 | Proposal or decision on the result | – | x | x |

§ 286 Abs. 4: a company that is not a listed AG may leave out Nr. 9 a and b if the pay of one person could be worked out. That is the normal case in a GmbH with one or two managers.

### 4.2 Asset schedule (§ 284 Abs. 3)

Columns per balance sheet item, start with the full historical cost:

| Cost | Depreciation | Book value |
|---|---|---|
| 1 Jan · additions · disposals · transfers · 31 Dec | 1 Jan · of the year · on additions, disposals, transfers · write-ups · 31 Dec | 31 Dec · 31 Dec last year |

Interest capitalised in the year is given per item. Fully depreciated assets stay in until they leave the company. Low-value items may be shown as added and disposed of in the same year (accepted practice; state the method). Rows add up to the item, I., II., III. and A.

### 4.3 Management report (§ 289)

Course of business and position, financial performance indicators, forecast with chances and risks, risk management for financial instruments, research and development, branches. Large companies also non-financial indicators. Sustainability reporting (CSRD) was not checked for this paper.

## 5. Disclosure

### 5.1 What and when

| | Micro | Small | Medium | Large |
|---|---|---|---|---|
| Documents | balance sheet | balance sheet, notes without P&L data (§ 326 Abs. 1) | all, balance sheet in shorter form (§ 327) | all |
| Form | publish, or deposit (Hinterlegung, § 326 Abs. 2) | publish | publish | publish |
| Deadline (§ 325 Abs. 1a) | 1 year after the balance sheet date | 1 year | 1 year | 1 year; capital market 4 months |

- Medium, § 327: balance sheet with the items of a small company plus own intangible rights, goodwill, all items of tangible assets, group and participation items in financial assets, receivables, securities and liabilities, bonds and bank debt; notes without § 285 Nr. 2, 8 a and 12.
- Deposit needs a declaration that the micro limits are kept. A deposited balance sheet can be copied only on request and against a fee.
- State the date of approval (Feststellung), and that documents are shortened or follow later (§ 328 Abs. 1a). If only the proposal for the result was in the accounts, send the decision later (§ 325 Abs. 1b).
- Group exemption § 264 Abs. 3 / § 264b: shareholders' consent, parent's guarantee, and disclosure of both.
- **Fine** (§ 335): warning with six weeks' notice, then 2,500 to 25,000 €; reduced to 500 € (micro that deposits), 1,000 € (small), 2,500 € (others) if the documents come late but before the decision. The Federal Office of Justice gave no grace period for fiscal year 2025: deadline 31 December 2026.

### 5.2 How to send

Since 2022 to the **Unternehmensregister**, not to the Bundesanzeiger (portal: publikations-plattform.de).

| Way | Notes |
|---|---|
| Web form | Type in by hand. Good fallback, our program can show the values in the right order |
| XML file "Unternehmensregister" | Layout-oriented schema (tables, text). Schema, documentation and examples after a free activation; tables up to 900 px wide |
| XBRL | HGB taxonomy 6.9 is accepted. Notes as XHTML footnotes |
| Mass web service | For software makers; documents from webservice@bundesanzeiger.de |
| ESEF | Only issuers of securities |

- XML is the required format for the usual documents (§ 11 Abs. 2 Nr. 4 URV). The sender must be registered and identified once through an electronic trust service (§ 3 URV and the portal's rules).
- We did not register and have not seen the XML schema. Somebody of the project has to do that and accept the terms.
- Keep the receipt and order number with the client's year.

### 5.3 Fees (annex to the JVKostG)

| No. | Case | Fee |
|---|---|---|
| 1410 | Yearly fee for keeping the register, company with relief § 326 | 3.00 € |
| 1411 | Yearly fee, others | 6.00 € |
| 1420 | Accounts micro | 18.50 € |
| 1421 | Accounts small | 25.00 € |
| 1422 | Accounts medium | 55.00 € |
| 1423 | Accounts large | 110.00 € (XML), 330.00 € (ESEF) |
| 1426 | Group accounts | 330.00 € / 550.00 € |

Change before publication +50 %, withdrawal −50 %. The company owes the fee, not the tax adviser. Fees change; read them from a data file.

## 6. Cash flow statement (DRS 21)

**Who:** group accounts (§ 297 Abs. 1) and capital-market companies without group accounts (§ 264 Abs. 1 Satz 2). All others voluntarily; banks and advisers like it.

**Rules**

1. Cash fund = cash and cash equivalents. Equivalents: very liquid, three months or less from purchase, hardly any risk of value change. Bank overdrafts that belong to daily cash management are deducted and shown.
2. Vertical form with prior year. Gross amounts, no offsetting, with narrow exceptions.
3. Three parts: operating (direct or indirect), investing, financing. Investing and financing only directly.
4. Interest and dividends **received** → investing. Interest and dividends **paid** → financing.
5. Income taxes are shown separately, normally in operating.
6. Received investment grants → investing (changed by DRÄS 13 of 2023; other grants → financing).
7. Exchange rate and valuation changes of the fund are shown below the three parts.
8. Purchase and sale of subsidiaries separately in investing.
9. Notes: what belongs to the fund and how it ties to the balance sheet, important non-cash transactions, restricted cash.

**Indirect method, lines** (ids `cfsDRS21.…` in `positions.json`):

```
  Periodenergebnis
+/- Abschreibungen/Zuschreibungen auf Anlagevermögen
+/- Zunahme/Abnahme der Rückstellungen
+/- sonstige zahlungsunwirksame Aufwendungen/Erträge
-/+ Zunahme/Abnahme Vorräte, Forderungen L+L, andere Aktiva (nicht Investition/Finanzierung)
+/- Zunahme/Abnahme Verbindlichkeiten L+L, andere Passiva (nicht Investition/Finanzierung)
-/+ Gewinn/Verlust aus Anlagenabgang
+/- Zinsaufwendungen/Zinserträge
-   sonstige Beteiligungserträge
+/- Aufwendungen/Erträge von außergewöhnlicher Größenordnung oder Bedeutung
+/- Ertragsteueraufwand/-ertrag
+/- Ein-/Auszahlungen von außergewöhnlicher Größenordnung oder Bedeutung
-/+ Ertragsteuerzahlungen
=   Cashflow aus der laufenden Geschäftstätigkeit
    Investition: Einzahlungen aus Abgängen, Auszahlungen für Investitionen
      (immateriell, Sachanlagen, Finanzanlagen), Zuschüsse, erhaltene Zinsen, erhaltene Dividenden
=   Cashflow aus der Investitionstätigkeit
    Finanzierung: Eigenkapitalzuführungen/-herabsetzungen, Kredite aufgenommen/getilgt,
      Zuwendungen, gezahlte Zinsen, gezahlte Dividenden
=   Cashflow aus der Finanzierungstätigkeit
=   Zahlungswirksame Veränderung des Finanzmittelfonds
+/- wechselkurs- und bewertungsbedingte Änderungen
+   Finanzmittelfonds am Anfang der Periode
=   Finanzmittelfonds am Ende der Periode
```

**For the program:** mark each account with a cash-flow line. Movements of fixed assets come from the asset module (additions, disposals at book value, gains). Unpaid investments in trade payables and capital increases in kind must be taken out. Control: the change of the fund equals the change of cash accounts minus overdrafts in the balance sheet; show the difference, do not hide it in "sonstige".

## 7. Preparation by the tax firm (Erstellung)

- Standard: IDW S 7 (version March 2021) and the nearly identical statement of the Bundessteuerberaterkammer. They are protected works; we name them but use our own wording.
- Three kinds of order:
  1. without assessment of the documents (ohne Beurteilungen),
  2. with plausibility assessment,
  3. with comprehensive assessment.
- The certificate (Bescheinigung) says what was ordered, what was done, and the result. It never says "geprüft" or uses the wording of an audit opinion. Texts for all three are in `anhang.json`, section `bescheinigung`; the completeness declaration is in section `vollstaendigkeitserklaerung`.
- If the books show clear and serious errors that the client does not correct, no certificate with a clean result. If approval or a register entry is still open, add a note.
- § 102 StaRUG: if there are signs of insolvency reasons and the client may not know, the adviser must point this out and to the manager's duties. The year-end checklist has an item for it.

## 8. Open points

1. Written permission for the taxonomy data (section 1).
2. ERiC test of the example and of a full instance.
3. XML schema of the Unternehmensregister after registration.
4. DRS 21 was worked out from the taxonomy positions and secondary sources, not from the full text of the standard.
5. Date and version of the BStBK statement on preparation (2010 found, newer version possible).
6. CSRD transposition and its effect on § 289 ff. HGB.

## Sources

- HGB §§ 264–289, 316, 325–329, 335: https://www.gesetze-im-internet.de/hgb/ · GmbHG §§ 42, 42a: https://www.gesetze-im-internet.de/gmbhg/ · EStG §§ 5b, 52: https://www.gesetze-im-internet.de/estg/ · URV: https://www.gesetze-im-internet.de/urv/ · JVKostG: https://www.gesetze-im-internet.de/jvkostg/
- Taxonomy, technical guide, change log, preview instances: https://www.esteuer.de/ · news on 7.0: https://de.xbrl.org/
- Disclosure deadline for 2025: https://www.haufe.de/steuern/finanzverwaltung/offenlegung-der-jahresabschluesse-fuer-das-geschaeftsjahr-2025_164_706256.html
- Formats and portal: https://publikations-plattform.de/
- IDW S 7: https://www.kleeberg.de/?p=14296, https://www.kleeberg.de/?p=34020, https://www.wpk.de/wissen/praxishinweise/erstellung-jahresabschluesse/
