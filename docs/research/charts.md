# Charts of accounts and report mappings

How `src/data/{skr03,skr04,hgb,bwa,eur,taxkeys}.json` were made, what each field means and what is still open. As of 2026-12-28.

Check after every change: `bun tools/check-charts.ts`.

## Sources

| Source | Licence | Commit | Used for |
|---|---|---|---|
| [Odoo](https://github.com/odoo/odoo) `addons/l10n_de` | LGPL-3 | `4ce03925403c` (2026-12-28) | names, comparison of the automatic taxes |
| [ERPNext](https://github.com/frappe/erpnext) verified charts | GPL-3 | `8a03b78e14b7` | names, structure |
| [GnuCash](https://github.com/Gnucash/gnucash) `data/accounts/de_DE` | GPL-2-or-later | `78dc26fddc48` | names, structure (SKR04, 2022) |
| [kivitendo](https://github.com/kivitendo/kivitendo-erp) `sql` | GPL-2-or-later | `41ef470226d4` | comparison of tax and EÜR fields |
| [Tryton](https://github.com/tryton/tryton) `account_de_skr03` | GPL-3-or-later | `592caa206a58` (2022-10-31) | BWA rows of SKR03 |
| [Dolibarr](https://github.com/Dolibarr/dolibarr) `llx_accounting_account_de.sql` | GPL-3-or-later | `48793b92e662` (2023-10-20) | most complete list of numbers and names, class 9 |

All of them may be combined with AGPL-3.0 (GPL-3 section 13; the GPL-2-or-later files are used under GPL-3). Nothing was fetched from datev.de.

**Provenance to know about:** the header of the Dolibarr file says it is "based on DATEV Art.-Nr. 11174 2023-01-03". It is published under the GPL, but 336 accounts of SKR03 and 242 of SKR04 (mostly class 9 and rare accounts) are confirmed by no other source. Have a lawyer look at this before a commercial release. SKR03 and SKR04 are names of DATEV eG.

Official texts behind the mappings: Anlage EÜR 2025 (BMF, 29.08.2025) and 2026 (BMF, 01.09.2026) with instructions, advance VAT return USt 1 A 2026 (BMF, 29.12.2025) with instructions, HGB §§ 264c, 266, 268, 272, 275–277, GewStG § 8. Booking keys: public [Lexware list](https://tsp.haufe-lexware.com/tsp_wm_get_attachment.php?att=d492c6df2c_2619-Liste-der-DATEV-Steuerschl%C3%BCssel.pdf) of the three-digit keys, compared with an [article on fibuport.de](https://fibuport.de/blog/bu-schluessel-94-datev).

## Counts

| | SKR03 | SKR04 |
|---|---|---|
| Accounts | 1640 | 1628 |
| without class 9 | 1390 | 1382 |
| Revenue and expense | 755 | 740 |
| with automatic tax | 206 | 205 |
| retired (`legacy`) | 38 | 29 |

153 HGB positions, 33 BWA rows, 63 EÜR rows, 63 booking keys, 50 tax codes.

Ranges such as "1201–1209 Bank" are not expanded and "zur freien Verfügung" accounts are left out. The app should treat unknown numbers as the nearest lower account.

## Account fields

| Field | Meaning |
|---|---|
| `nr`, `name`, `kind` | `kind`: asset, liability, equity, revenue, expense, tax_in, tax_out, carry (9000 ff.), stat (statistical, in no report) |
| `auto` | tax code of an automatic account, see below |
| `ustva` | with `auto`: field of the base. On tax accounts: field the tax belongs to (1776 → 81, 1576 → 66) |
| `ustvaAlt` | second field, `47` on 1785/1787 and 3835/3837: they collect both EU services (47) and other § 13b cases (85). Decide by the tax code of the posting, not by the account |
| `ustvaInfo` | `50` on bad debts: the reduction is also reported in field 50 |
| `hgb`, `hgbAlt` | position, and the one for a balance on the other side (overdrawn bank, customer with credit balance) |
| `hgbLegal` | other position per legal form. Capital and private accounts: sole trader `passiva.A.EK.*`, partnership `passiva.A.KA.1` |
| `hgbUkv` | position in the cost-of-sales format, only 4996–4998 / 6990–6994. All other expenses need an allocation by function |
| `bwa` | row in `bwa.json` |
| `eur`, `eurAlt` | row in `eur.json`; `eurAlt` when the amount has the other sign (VAT paid → 186, refunded → 141). `none`: not cash-effective or only for balance sheets |
| `nonDeductible` | share added back for tax, `1` or `0.3`. `nonDeductibleTo`: account for that share (4650 → 4654, 6640 → 6644). If the 30 % are posted there, do not add them back twice |
| `gewst` | add-back § 8 Nr. 1 GewStG: zinsen, renten, stille, miete_beweglich, miete_unbeweglich, lizenzen, leasing, leasing_elektro (reduced base for electric vehicles) |
| `asset`, `afa` | fixed asset and its usual depreciation account |
| `rlz` | remaining term from the name: `1`, `1-5`, `5+`, `1+` (more than one year) |
| `openItem`, `bank`, `cash`, `legacy` | flags; `legacy` accounts are only there to import old years |

## Tax codes

From the brief: UST19, UST7, UST16, UST5, UST0 (tax free with input tax deduction, field 43), VST19, VST7, VST16, VST5, EUL, DRITT, IGE19, IGE7, RC13B19, RC13B7, RC13BAUS, EUS, NSTB, KU, SF, OSS.

Added:

| Code | Case | Field |
|---|---|---|
| UST19EU, UST7EU, UST16EU, UST5EU | EU deliveries taxable in Germany, own tax accounts | 81, 86, 35 |
| UST0PV | zero rate § 12 Abs. 3 UStG | 87 |
| EULNF | new vehicles to EU buyers without VAT number | 44 |
| DREI, DREI2 | triangular deal: first buyer, last buyer | 42; 69 and 66 |
| RC13BEU19, RC13BEU7 | services from EU businesses, § 13b Abs. 1 | 46/47 |
| RC13B16 | § 13b at 16 % | 84/85 |
| RC13BGR19, RC13BGR7 | § 13b land transactions, only as keys 521/522 | 73/74 |
| IGE16, IGE5, IGE0, IGENF | acquisitions at 16 %, 5 %, tax free, new vehicles | 95/98, 91, 94/96 |
| …NV (IGE19NV, IGE7NV, RC13B19NV, RC13B7NV, RC13B16NV, RC13BEU19NV, RC13BEU7NV) | same without input tax deduction: the tax is part of the cost | as above, no 61/67 |
| LAG19, LAG7 | goods leaving a VAT warehouse | 69 and 66 |
| DIFF19 | margin schemes §§ 25, 25a; the base is the margin | 81 |
| LUF, VSTDS | flat-rate farmers § 24: sales, purchases from them | none, 66 |

`taxkeys.json` holds one posting rule per code. `accounts` is the tax account (input tax for `in` and `reverse`, output tax for `out`), `accountsOut` the output side of reverse charge and acquisitions, `accountsPending` the "nicht fällig" account for cash accounting. `ustvaTax` belongs to `accounts`, `ustvaTaxOut` to `accountsOut`; both are missing where the form computes the tax itself. Codes without a booking key have `"key": null`.

## How the mappings were derived

- **Names:** Dolibarr first, then Odoo and the others; about 150 names were corrected by hand (cut-off or English texts, "Garagen" for homes and for business premises). VAT rates that change every year (§ 24 UStG) were taken out of the names.
- **HGB:** number ranges in both charts, written separately. SKR04 accounts are paired with their SKR03 twin by name; both range tables give the same position for every pair.
- **`hgb.json`:** `guvGkv` and `guvUkv` as asked, plus `guvKleinst` (§ 275 Abs. 5) and `guvRohergebnis` (§ 276). `davon: true` is already part of the parent. `sum`, `source`, `fromGkv`, `residual` are computed, no account points there. `legal` and `noByLegal` give the variants of § 264c. `optional` rows appear only when they have an amount.
- **BWA:** SKR03 from the row structure in Tryton, gaps closed by the neighbours; SKR04 through the twins. "Besondere Kosten" has no standard account.
- **EÜR:** ids are `ein.<Kz>`, `aus.<Kz>`, `priv.<Kz>`, because field numbers repeat between sections. Lines differ between 2025 and 2026, both are in `eur.json`. The input tax of § 13b and acquisitions is `none`: it is never paid to the supplier.
- **VAT:** read from the account name and compared with the tax assignment in Odoo: 155 accounts of SKR03 and 128 of SKR04 agree. The differences were decided by the text of the form (Kleinunternehmer: field 48, distance sales under OSS: field 45, both by the 2026 instructions).
- **Main accounts:** 164 pairs (328 accounts) are written down by hand in `tools/check-charts.ts` with position, BWA row, EÜR row and tax code.

## Known gaps and open decisions

1. **State of the chart:** numbers and names are mostly those of 2023. Accounts that DATEV added, renamed or withdrew for 2024 to 2026 are missing. "Offene Posten" 2024 and later (9054 ff.) are missing for the same reason.
2. **Booking keys 4 and 6** (5 %) are marked `uncertain`: no public source. Keys for Generalumkehr and individual keys above two digits, and 15, 17, 46–48, 103, 104, 231, 403, 404 are left out as unverified.
3. **BWA rows** follow one open source project, not an official table. Check against a real BWA of a client: "Unentgeltliche Wertabgaben" and "Sachbezüge Waren" reduce the row Material-/Wareneinkauf, "Forderungsverluste" are in Abschreibungen, currency losses in Sonstige Kosten.
4. **Umsatzsteuer nicht fällig** (1760–1766, 3810–3816) stands under other liabilities from taxes. Odoo uses tax provisions.
5. **§ 3c EStG and § 8b KStG** accounts have no `nonDeductible`: 40 %, 5 % or 100 % depends on the legal form. Donations (2381–2390, 6391–6398) neither: their limits need the income.
6. **§ 42 Abs. 3 GmbHG:** claims and liabilities towards shareholders are not marked for the "davon" line.
7. **No own tax account:** § 13b at 16 % in SKR03 (uses 1785), acquisitions at 16 % in SKR04 (3802/1402) and at 5 % in both, land transactions § 13b in both. Reports must go by tax code.
8. **Accounts in one chart only:** 28 of SKR03 have no counterpart in SKR04 (1589, 1786, 2300, 2700, 8600 and others), 9 the other way round. That is how the charts are, not a gap in the data.
9. **8334/8410 and 4334/4410** have the same names as 8300/8400 and 4300/4400: accounts with a fixed rate from the 2020 rate change.
10. **Sonderbetriebseinnahmen** (8500–8505): only interest and pensions are set to "nicht steuerbar" in the EÜR, the rest depends on the case.
