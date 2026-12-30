# Coverage, part 1: accounting, assets, annual accounts, taxes, payroll

Checked on 30 December 2026 against [research/feature-inventory.md](research/feature-inventory.md), sections 1 to 5. The check looked at the page, the server logic and the stored data, and opened the main pages with the demo data.

| Status | Meaning | Rows |
|---|---|---|
| done | The job can be done in the web app and the data is saved | 104 |
| partial | It works, but the named part is missing | 0 |
| missing | Not there | 0 |
| outside | Our part works. The last step needs a third party: an approval, a contract or closed software. The row says what the program offers instead | 38 |

How filing works today: the program calculates and checks a return and puts it into „Übermittlungen“ (`/uebermittlungen`). Direct sending through ERiC is built for the VAT returns, the wage tax return, the ZM and the E-Bilanz. It needs the firm's own ERiC library, HerstellerID and certificate (page „ELSTER“, `/elster`). So far it is tested only with a stand-in for ERiC, not with a real tax office. Without it you type the figures into the portal and note the ticket and the protocol. Nothing is sent to social security.

Routes without a scope belong to one client (`/m/<number>/…`). Routes marked "firm" work across all clients.

## 1. Accounting

### 1.1 Financial accounting

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Client master data | done | Mandant anlegen `/mandanten/neu` (firm), Stammdaten `/stammdaten` | Books are kept in euro, as § 244 HGB asks; accounts and postings in other currencies work. A chart of the firm's own (copy, Excel or CSV file) is set up in Konten `/konten`, tab Kontenrahmen |
| Fiscal years | done | Stammdaten `/stammdaten`, Saldenvortrag `/abschluss/salden`, Jahr abschließen `/abschluss/schliessen` | – |
| Posting entry | done | Buchen `/buchen` | – |
| Tax keys and automatic accounts | done | Buchen `/buchen`, Konten `/konten` | Margin scheme (§ 25a UStG) has no own logic |
| Batches and finalising | done | Buchen `/buchen`, Journal `/journal` | – |
| Recurring postings | done | Wiederkehrend `/wiederkehrend` | – |
| Post from digital documents | done | Belege `/belege`, `/belege/:id`, Buchen `/buchen` | – |
| Bank transactions | done | Bank `/bank` (CAMT, MT940, CSV, accounts in other currencies, trust accounts), Bankkonten `/bankkonten`, tab Kontoauszüge (archive of many accounts and years as ZIP) | Automatic download over EBICS is built, but not tested with a real bank. PDF statements are only filed, their lines are not read |
| Learning rules (Lerndatei) | done | Bankkonten `/bankkonten`, tab Regeln | – |
| Import batches | done | Import und Export `/datev`, tab Einlesen | DATEV-Format, CSV tables and any audit data set with an index.xml (GoBD, GDPdU), with a preview and own assignment of the columns. Excel files must be saved as CSV first |
| Plausibility checks | done | Datenanalyse `/analyse`, Jahresabschluss `/abschluss`, Jahr abschließen `/abschluss/schliessen` | – |
| Reports | done | Journal `/journal`, Konten `/konten`, Summen und Salden `/susa`, Umsatzsteuer `/umsatzsteuer`, Offene Posten `/op` | – |
| VAT advance return | outside | Umsatzsteuer `/umsatzsteuer`, Umsatzsteuer aller Mandanten `/meldungen` (firm) | Sending needs own ERiC and HerstellerID. Instead: ready return, correction, Dauerfristverlängerung, special prepayment and posting; figures typed into Mein ELSTER |
| EC sales list (ZM) | outside | Zusammenfassende Meldung `/zm` | Sending needs own ERiC and HerstellerID. Instead: CSV file for the BZSt portal and reconciliation with the VAT return |
| OSS return | done | One-Stop-Shop `/oss` | CSV for the BOP portal, which has no direct interface. EU scheme only, no import scheme (IOSS) |
| VAT ID check | done | Zusammenfassende Meldung `/zm`, tab USt-IdNrn. der Kunden; Umsatzsteuer aller Mandanten `/meldungen` (firm), same tab | All customers of a client or of all clients, by hand or every month, quarter or year. Qualified confirmation of the BZSt, one question after the other, list of invalid and deviating numbers, notice, proof as PDF. Tried with the official sample of the BZSt, not yet with a real number |
| Foreign currency | done | Buchen `/buchen`, Belege `/belege`, Bank `/bank` (exchange difference on payment), Bankkonten `/bankkonten`, tab Währungen (ECB rates, open amounts), Abschlussbuchungen `/abschluss/buchungen` (§ 256a HGB) | Payments in another currency are sent in online banking, SEPA files are in euro only. With cash accounting (Ist-Versteuerung) German VAT on an invoice in another currency stays at the rate of the invoice; § 16 Abs. 6 UStG asks for the month of receipt. Incoming invoices are converted with the ECB rate of the invoice date; the monthly rates of the BMF for VAT (§ 16 Abs. 6 UStG) are typed in |
| Income-surplus accounts (EÜR) | outside | Einnahmenüberschuss `/euer`, Anlage EÜR `/anlage-euer` | Sending needs the ERiC schema. Instead: the return laid out like the form with AVEÜR and SZ, checks, PDF, release and the date typed into Mein ELSTER |
| Kontokorrent interest, private shares | done | Abschlussbuchungen `/abschluss/buchungen` | Private car use, flat rates for goods taken out (BMF, 2024 to 2026), Zinsstaffel of partner accounts with PDF. One interest rate per year and account |
| Notes and to-dos on postings | done | Journal `/journal` (note, to-do or question on a posting; open ones on the tab Fragen und Aufgaben), Fehlende Belege `/fehlende-belege`, Beleg `/belege/:id`, Fragen und Unterlagen `/anfragen` (the client's answer) | – |
| Audit data export (Z3) | done | Betriebsprüfung `/betriebspruefung` | With the Digitale LohnSchnittstelle for payroll |
| Archive to data centre | done | Stammdaten `/stammdaten`, tab Datenauszug und Archiv, Import und Export `/datev`, Umzug `/umzug` | Data stays on the firm's own server. A client is handed over as files in DATEV format with documents |
| Industry solutions | done | Branche `/m/:id/branche`, nine packs: non-profits, church and foundation, health, hotel and restaurant, farming, construction, property developers, property management, retail and online shops | Nothing essential. Property developers: instalments of § 3 MaBV with invoices, security of § 650m BGB, buyers' money, stock of buildings, handover list, VAT option with § 15a UStG, price changes with the further security above 10 %, revenue in the year of the handover. Each pack adds its accounts to SKR 03 or SKR 04 and brings reports, checks and forms with PDF and Excel. The complete industry charts such as SKR 42, 45, 49 or 70 are not offered |

### 1.2 Automation services

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Automatisierungsservice Rechnungen | done | Belege `/belege` | Learns per client, not across clients |
| Automatisierungsservice Bank | done | Bank `/bank` | – |
| Marked proposals | done | Belege `/belege`, Bank `/bank` | Traffic light and reason before posting. Fields read by AI carry no own mark |
| Document recognition | done | Belege `/belege` | Text recognition runs on the server. AI help for hard cases needs an own API key |
| Buchungsdatenservice, Rechnungsdatenservice | done | Import und Export `/datev`, tab Schnittstelle; Belege `/belege` (mailbox) | Shops, tills and ERP systems send documents, invoices, postings and addresses by themselves and read reports, each with a key for one client. The other program has to be set up for this interface; there are no ready-made connectors on this page |

### 1.3 Open items, dunning, payments

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| OPOS | done | Offene Posten `/op` | – |
| Clearing assistant | done | Offene Posten `/op/:account` | – |
| Dunning run | done | Mahnungen `/mahnungen` | – |
| Payment run | done | Zahlungen `/zahlungen` | – |
| Direct debits | done | Zahlungen `/zahlungen`, tabs Mandate and Rückgaben (reason of the bank, next step, new collection) | Recalling a debit already sent (camt.055, pain.007) goes only through the bank |
| Send payments | outside | Zahlungen `/zahlungen`, Bankkonten `/bankkonten`, tab Direkt zur Bank | Sending needs an EBICS contract; built, not tested with a real bank. Instead: approval by two people or by the client, SEPA file for online banking |
| Interest and bad-debt rules | done | Mahnungen `/mahnungen`, tab Zinsabrechnung; Wertberichtigungen `/wertberichtigung`; Offene Posten `/op` | – |
| Credit check, collection | outside | Mahnungen `/mahnungen`, tab Inkasso und Anwalt | Needs a contract with an agency. Instead: list of claims with interest to hand over, a dunning stop, and an own credit limit per customer that warns in invoices, open items and dunning. No credit check |

### 1.4 Order processing

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Sales chain | done | Angebote und Aufträge `/auftrag/angebote`, Rechnungen `/rechnungen` | – |
| Item and customer master | done | Artikel und Leistungen `/auftrag/artikel`, Kunden `/auftrag/kunden` | – |
| E-invoice output | done | Rechnungen `/rechnungen` | No PEPPOL channel; files go by e-mail or upload |
| Series invoices | done | Wiederkehrende Rechnungen `/auftrag/abos` | – |
| Transfer to accounting | done | Rechnungen `/rechnungen` | – |
| Time and project items | done | Projekte und Zeiten `/auftrag/projekte`, Projektzeiten in the employee area `/ich/projekte` | Projects with customer, budget and rates per person and activity, times by list or timer, expenses with receipt, one step to the invoice with a time sheet. A project with a fixed price is only measured, its invoice is written by hand |
| Stock | done | Lager und Bestellungen `/auftrag/lager` | – |
| In-house accounting for companies | done | Same pages for client users, Zugänge `/zugaenge` | – |

### 1.5 Cost accounting

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Cost centres and units (KOST1/KOST2) | done | Kostenstellen `/kostenstellen`, Kostenträger `/kostentraeger`, Buchen `/buchen` | – |
| Allocations | done | BAB und Umlagen `/bab`, tab Umlagen und Schlüssel | – |
| BAB | done | BAB und Umlagen `/bab`, select Gliederung | Own forms per client with rows, columns, allocation steps and overhead rates; copy to other clients |
| Plan and comparison | done | Kostenstellen `/kostenstellen`, Planung `/planung` | – |
| Condensing | done | BAB und Umlagen `/bab` | – |
| Imputed costs | done | Kostenstellen `/kostenstellen`, tab Kalkulatorische Kosten | – |

### 1.6 Controlling and reports

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| BWA | done | BWA `/bwa`, Kapitalfluss `/kapitalfluss`, Kennzahlen `/kennzahlen`, Berichte `/berichte` | – |
| Controllingreport | done | Berichte `/berichte`, Auswertungen aller Mandanten `/auswertungen` (firm) | – |
| Industry comparison | done | Kennzahlen `/kennzahlen`, tab Branchenvergleich; Auswertungen aller Mandanten `/auswertungen` (firm), tab Vergleichsgruppen; Datenanalyse `/analyse` for the official Richtsatzsammlung | Groups of at least five own clients, without names, or figures read from a CSV file. The program brings no figures of associations along |
| Early warning | done | Kennzahlen `/kennzahlen`, tab Frühwarnung; Auswertungen aller Mandanten `/auswertungen` (firm), tab Frühwarnung | – |
| Rating and bank reports | outside | Bericht und Anhang `/abschluss/bericht`, Finanzierung `/finanzierung` | DiFin needs a contract and certificate. Instead: bank version of the accounts as PDF, own rating |
| Liquidity preview | done | Liquidität `/liquiditaet` | – |

### 1.7 Group accounts

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Collect group data | done | Konzernabschluss `/konzern` (firm) | Every company must be a client in the program. For associated companies and other holdings equity, result and payout per year can be typed in, their books are not needed; these figures are in euro only |
| Consolidate | done | Konzernabschluss `/konzern` (firm), tabs Unternehmen, Abstimmung, Zwischengewinne und Anpassungen | In full with control (§ 290 HGB), by share for joint ventures (§ 310), at equity for associated companies (§§ 311, 312), other holdings at cost. The method is suggested from the share, the influence is asked for, and a method that does not fit stops the final version. Shares bought or sold later, control gained or lost and a change of method count from their day on; income and expenses until then stay, with the result of the sale. For purchases and sales while control stays the user picks one view per group: result and goodwill, or equity. Goodwill, hidden reserves, minority interest and equity value are carried forward. Interim profits, also with associated companies by share, come from the stocks entered per year. Foreign companies: one average rate per year |
| Report | done | Konzernabschluss `/konzern` (firm), tab Bericht | Balance sheet, P&L, cash flow (DRS 21), equity statement (DRS 22), fixed asset schedule, notes with the list of holdings, goodwill and equity value, management report and, if wanted, a segment report (§ 297 Abs. 1 Satz 2 HGB, DRS 28) by company or cost centre with the reconciliation to the group, in one PDF, with checks. The final version is refused while the parts do not agree or a method is open. |

## 2. Fixed assets

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Inventory cards | done | Anlagen `/anlagen`, Anlagen erfassen `/anlagen/erfassen` | – |
| Depreciation | done | Anlagen `/anlagen` | – |
| Several purposes | done | Anlagen `/anlagen`, Bewertungen im Vergleich and Überleitung auf IFRS under Anlagenspiegel `/anlagen/auswertungen` | Up to six side by side: HGB, tax, cost accounting, IFRS and two of the firm's own with name, method and life (settings). The own ones are shown in register, sheets and exports and not booked. IFRS (switched on in the settings): own life, components, revaluation, impairment, IFRS 16 and a report of the differences. IFRS values are kept in the register and not booked. Shares and securities stay at the HGB value (no IFRS 9), rented property at cost only (no fair value of IAS 40) |
| Movements | done | Anlagen `/anlagen` | – |
| Investment allowance § 7g | done | Investitionsabzugsbetrag `/anlagen/7g` | – |
| Grants and special items | done | Investitionsabzugsbetrag und Rücklagen `/anlagen/7g` | Subsidies, Sonderposten, reserves of § 6b, § 6b Abs. 10 and § 6c EStG and of R 6.6 EStR with periods, transfer, surcharge, postings and list. A reserve moves only onto assets of the same client, not onto another business of the owner |
| Schedule of fixed assets | done | Anlagenspiegel `/anlagen/auswertungen` | – |
| Posting transfer | done | Abschreibung buchen `/anlagen/abschreibung` | – |
| AVEÜR link | done | Anlagenspiegel `/anlagen/auswertungen` | A report with the values of the annex; filed by hand with the EÜR |
| Physical count | done | Inventur der Anlagen `/anlagen/inventur` | – |
| Real estate details | done | Anlagen `/anlagen`, Kaufpreisaufteilung `/anlagen/kaufpreis` | § 7 Abs. 4, § 7 Abs. 5a, § 7b, § 7h and § 7i, split of the price into land and building after the guide of the Federal Ministry of Finance. Land value, rent and construction cost are typed in by the user, there is no link to BORIS |
| Leasing and rent | done | Darlehen und Leasing `/darlehen` | – |

## 3. Annual accounts, audit, E-Bilanz, disclosure

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Year-end postings | done | Abschlussbuchungen `/abschluss/buchungen` | – |
| Balance sheet and P&L | done | Bilanz und GuV `/bilanz`, Bericht und Anhang `/abschluss/bericht` | – |
| Commercial and tax balance | outside | Abschlussbuchungen `/abschluss/buchungen`, E-Bilanz `/e-bilanz`, tab Sonderbilanzen, Sonder- und Ergänzungsbilanzen `/gesellschafter`, second tab | Sending needs own ERiC, HerstellerID and an ELSTER certificate. Instead: two valuations, reconciliation, Sonderbilanz and Ergänzungsbilanz per partner (carried forward, in the accounts and the Feststellung) and a checked E-Bilanz record of its own for each of them (§ 5b EStG) as XBRL and PDF |
| Partner capital accounts | done | Gesellschafter `/gesellschafter` | – |
| Notes assistant | done | Bericht und Anhang `/abschluss/bericht` | Texts, questions and equity follow the legal form (§§ 264 ff., § 264a, §§ 336 ff. HGB; voluntary for clubs, foundations and businesses of a town). Nine tables are filled in on the page with last year's figures taken over: shareholdings, contingent liabilities, derivatives, deferred taxes, related parties, exceptional items, items of other years, capitalised interest and employees by group. Where they must agree with the balance sheet or payroll, a difference is named and keeps the notes from being complete |
| Report (Bilanzbericht) | done | Bericht und Anhang `/abschluss/bericht` | The report states only what is on record: order, papers, who posted, signed declaration of completeness (entered in the tab Vollständigkeitserklärung). A certificate that confirms work still open gives a draft only. Entity, capital, organs, register and law are named as the legal form asks. The Publizitätsgesetz for very large merchants, clubs and foundations is worked through: test of size on three balance sheet dates (§§ 1, 2 PublG), declaration to the register, deadline, notes or the annex to the balance sheet (§ 5 Abs. 5), in the dialog Publizitätsgesetz of the page Jahresabschluss `/abschluss`. Not included: the group accounts of the act (§§ 11 to 15 PublG) and its rules for banks and insurers |
| Audit file for compilation | done | Jahresabschluss `/abschluss`, Jahresabschlüsse `/abschluesse` (firm) | – |
| E-Bilanz assistant | outside | E-Bilanz `/e-bilanz` | Sending needs own ERiC and HerstellerID. Instead: mapping, checks, approval, XBRL file and PDF |
| Disclosure assistant | outside | Offenlegung `/offenlegung` | Direct delivery needs a registration with the Unternehmensregister. Instead: shortened version, values to copy, files for the web form, deadline and proof, also under the Publizitätsgesetz with its reliefs for sole owners and partnerships (§ 9 PublG) |
| Digital sending to banks | outside | Bericht und Anhang `/abschluss/bericht` | DiFin needs a contract. Instead: bank version as PDF |
| Audit planning | done | Abschlussprüfung `/pruefung` | Own programme texts, not the wording of ISA [DE] or IDW. The programme follows the kind of audit: cooperatives after § 53 GenG with or without the accounts, yearly above 2 m balance sheet total, and the simplified audit of § 53a GenG; foundations with the capital, the use of the funds and what the act of each of the 16 states asks for and until when; merchants under the Publizitätsgesetz with their private assets. For Saarland, Sachsen-Anhalt and Thüringen the text in force could not be read, and the page says so |
| Audit work papers | done | Abschlussprüfung `/pruefung`, tab Programm; Jahresabschluss `/abschluss` | Steps with note, name and date, attached files per area, sign-off by preparer and reviewer, signed areas are closed |
| Sampling, journal testing | done | Abschlussprüfung `/pruefung`, tab Stichproben; Datenanalyse `/analyse` | Random, monetary unit and layered samples |
| Confirmations | done | Abschlussprüfung `/pruefung`, tab Bestätigungen (banks, lawyers, others); Offene Posten `/op`, tab Saldenbestätigungen | Letters, reminders, answers with differences, list as PDF. Own texts, not the IDW forms. Letters go out by post, there is no electronic bank confirmation |
| Audit report and opinion | done | Abschlussprüfung `/pruefung`, tab Abschluss | The report is a summary of the work papers. The opinion comes in the four variants of § 322 HGB as an own template, not the IDW wording. It names only the parts these accounts have and is marked as a draft, with the open points, until the audit is complete. The auditor signs outside the program. The opinion follows the legal form, for a cooperative § 58 Abs. 2 GenG. A cooperative gets the report of § 58 GenG with the summary for its members (§ 59) instead, and the opinion only on top; it is a short report, not the long form of § 321 HGB on the accounts. For a foundation the opinion also speaks of the capital and the use of the funds. Foundations without a balance sheet get no opinion text |
| Quality assurance | done | Aufgaben `/aufgaben` (firm), tabs Handbuch and Nachschau | Manual by chapters with versions, approval and a reading confirmation per person; yearly inspection with a drawn sample, findings, measures, a check whether they worked, and the report. For audit firms also the topics of § 55b WPO and IDW QMS 1 and a register of quality risks, in our own words. The review of a single audit by an outsider (IDW QMS 2) is a rule and a check point, it has no form of its own |

## 4. Taxes

### 4.1 Returns

ESt, KSt, GewSt and Feststellung cannot be sent from the program. The official field codes come only with ERiC, for registered makers. The program prints an entry aid („Eingabehilfe“, PDF or CSV) in the order of the official form for Mein ELSTER. ESt and EÜR carry line and field code of the year. KSt, GewSt and Feststellung carry the lines only: their forms are not published any more, and no public source names their field codes. An entry without a known line says so.

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Income tax (ESt) | outside | Steuererklärungen `/steuern`, `/steuererklaerungen` (firm) | Sending needs own ERiC, HerstellerID and an ELSTER certificate. Instead: calculates 2024 to 2027 with the common annexes and N-AUS, N-Gre, AUS (§ 34c per state, § 2a losses per state and kind, carried forward), KAP-INV, KAP-BET, R-AUS, R-AV/bAV, V-FeWo, V-Sonstige, FW, L and 13a (both fiscal years, land and animals from the farming pack), 34a per business with the carried amount, 34b, Mobilitätsprämie; 32c with the return for 2025, the only year of the law within 2024 to 2027 (§ 52 Abs. 33a EStG); ESt 1 C with income under § 50a and § 1 Abs. 3, § 1a EStG as a switch. Entry aid for Mein ELSTER with line and field code of the common annexes; 13a, 34b, 32c, AV, R-AV/bAV, large parts of L, V-Sonstige, SO and AUS and some names have no public line, the aid says so. For § 32c the figures of 2023 are typed in and averaged by tariff alone |
| EÜR, AVEÜR, SZ, SE, AVSE, ER | outside | Anlage EÜR `/anlage-euer`, Sonder- und Ergänzungsbilanzen `/gesellschafter`, second tab | Sending needs own ERiC, HerstellerID and an ELSTER certificate. Instead: all six annexes are filled from the books, SE, AVSE and ER per partner with the number from Anlage FB, VAT on special income and costs, and the cap for a partner's car, electric ones included. Entry aid for Mein ELSTER |
| Separate and joint assessment (Feststellung) | outside | Steuererklärungen `/steuern` | Sending needs own ERiC, HerstellerID and an ELSTER certificate. Instead: several kinds of income in one return, partners, shares, special and supplementary items one by one (also from the special balance sheets), § 15a account carried over the years, income of a subsidiary in a tax group, hand-over to the partners' returns, farm partnerships by calendar year (§ 4a Abs. 2 Nr. 1 EStG). For one person with a trade, a farm or a free profession and two tax offices (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO) ESt 1 D with FG, FG-L, FG-G and FG-S; the income tax takes the assessed profit. For 2025 and 2026 the ELSTER help leaves out the line of the current profit of a trade or profession. Entry aid with ESt 1 B, FB, FE 1, FE 3, FE 5 and the FE-K annexes per partner; lines from the ELSTER help for 2024 to 2026, about half of the entries (names, shares, tax paid) have none there |
| Corporation tax (KSt) | outside | Steuererklärungen `/steuern` | Sending needs own ERiC, HerstellerID and an ELSTER certificate. Instead: KSt 1 for every legal form: charities pay only for their taxable business above the limit of § 64 Abs. 3 AO, with the figures of the four spheres and the notice of exemption, and the page asks when there is no notice; §§ 22, 24, 25 KStG, a taxed club or foundation without its ideal side, partnerships after the option of § 1a KStG; § 27 account, § 8b with disposals and write-downs from the books, losses, §§ 8c, 8d KStG with group clause, hidden reserves, restructuring and the bound loss (also for trade tax and interest carried forward), tax group (§§ 14 to 17 KStG, parent a company, partnership or sole trader) and interest barrier with both carry-forwards (§ 4h EStG, § 8a KStG). Entry aid with KSt 1 and annexes GK, ZVE, Z, Verluste, Zinsschranke, WA, AESt, OG, OT, KSt 1 F; lines for 2024 and 2025, three quarters of them known only from a software maker's handbook and marked. No lines for 2026 yet. Typed in: the taxable part of bodies exempt under another number than 9 (professional associations, housing cooperatives), book values after the option. The 15 % capital gains tax on the profit of a public business is pointed out, not calculated |
| Trade tax (GewSt) | outside | Steuererklärungen `/steuern` | Sending needs the ERiC schema. Instead: full calculation with §§ 8, 9, the loss of § 10a only as far as it stays after an option, a change of the legal form or of the partners (shares in the profit that differ from the register are typed in), only for trade income (farms, free professions, letting and capital are left out, by legal form, pack, books or an entry per client), the allowance of each legal form (24,500, 5,000 or none), clubs and foundations only with their commercial business (§ 2 Abs. 3) and charities above the limit of § 64 Abs. 3 AO, apportionment, tax group (§ 2 Abs. 2 Satz 2) and provision. Entry aid with GewSt 1 A, BEG and GewSt 1 D; lines for 2024 and 2025, most from a software maker's handbook and marked. Municipal rates are typed in |
| VAT annual return (USt) | outside | Umsatzsteuererklärung `/ust-erklaerung` | Sending needs own ERiC and HerstellerID. Instead: ready return and reconciliation with the advance returns; figures typed into Mein ELSTER |
| Inheritance and gift tax | outside | Weitere Steuern `/weitere-steuern`, tab Erbschaft und Schenkung; planning in Schenkung und Erbe `/nachfolge`, Unternehmenswert `/bewertung` | Sending needs the official interface; the return is typed in. Everything before that works for cases from 2023: assets, debts, tax per acquirer with §§ 14, 19a, 21, 27, limited tax liability, Vor- und Nacherbschaft and § 15 Abs. 3, family foundations (founding, tax every 30 years, § 24, dissolution), test of need § 28a against § 13c, later loss of a relief with new tax and notice, valuation of land and farms, deadlines, return as page, PDF and CSV. Farms with side businesses, special crops and quarries from five years of results (§ 163 BewG), joint livestock with the minimum value and its livestock limits, shared farms divided among the partners (§ 168 BewG). Foreign land goes in as a typed value: the BewG gives no method for it, only the market value |
| Property tax | outside | Weitere Steuern `/weitere-steuern`, tab Grundsteuer | Declarations are typed in at Mein ELSTER. Before that: register, value, Messbetrag and tax from 2025 for all states, farms with fish ponds, splitting among municipalities (§ 22 GrStG with the 25 euro rule), changes, notices compared, due dates, remission with the hardship rules of Bayern (Art. 8 BayGrStG) and Hamburg (§ 8 HmbGrStG). Municipal rates of all municipalities by year from the list of a statistics office that the firm reads in (the Regionalstatistik forbids programs to fetch it), offered for property and trade tax; the trade tax rates of 2024 come with the program (Destatis). Land values by parcel from the open services of BE, BB, HH, NI, NW, SN and TH; typed elsewhere: Hessen forbids programs, Rheinland-Pfalz refuses them, no open service with values found for the others |
| Capital gains tax, § 50a, construction tax | outside | Steuererklärungen `/steuern`, tab Ausschüttungen und Einlagekonto; Weitere Steuern `/weitere-steuern`, tab Steuerabzug | Registration needs the portal of the BZSt or Mein ELSTER. Before that: distributions with KapSt, § 50a with expenses of EU residents, second stage (Abs. 4) and orders of the tax office (Abs. 7), §§ 48 to 48d; payees, exemption certificates, limits, registration as page, PDF and CSV, certificate for the payee, deadlines. Cultural orchestras exempt under § 50 Abs. 4 EStG by certificate, also in the import file; suppliers abroad paid for rights, performances or a board seat are pointed out from the books. The import file for the BZSt portal is not tested there. Second-stage payments (§ 50a Abs. 4) stay out of it: neither the template nor the data set of the BZSt has a field for them |
| Payroll tax registration | outside | Meldungen `/lohn-meldungen` | See 5.1, wage tax |
| Country-by-country, DAC6, plastic etc. | outside | Weitere Steuern `/weitere-steuern`, tab Meldepflichten, reports `/weitere-steuern/meldung/...` | Uploading or typing in needs an account at the authority. Before that: ten duties by threshold with date; minimum tax in full: income and covered taxes from the books of the group with typed corrections, effective rate, substance allowance, top-up tax, national and secondary tax, safe harbours, distribution among the parents, Mindeststeuer-Bericht as XML (GIR schema 1.0) with corrections; sellers of a platform (PStTG) from a list, with exemptions, DPI-XML for the BZSt with corrections, additions and deletions, and the notice for each seller; events abroad (§ 138 Abs. 2 AO) and beneficial owners (Transparenzregister) checked and filled as sheets, because the first go with the return through ELSTER and the register takes no file; country report (BZSt schema with CbC-XML 2.0, corrections) and DAC6 (DAC6DE 1.07) as XML; Intrastat from the EU goods postings as INSTAT 6.2, .CORE and IDEV CSV; transaction matrix from postings with partners abroad as PDF and CSV; Gruppenträgermeldung as a sheet, tests of §§ 83, 84 MinStG; register of packaging and single-use plastic with yearly sheet and levy. No upload tried at a portal. Amounts in euro only. In the Mindeststeuer-Bericht changes of ownership within the year are left out, and the side-by-side rule has no field in schema 1.0. For platforms one operator per report |
| Supplementary forms | outside | Steuererklärungen `/steuern`, Neue Erklärung, Antrag oder Fragebogen; Steuerplanung `/steuerplanung` | Sending needs own ERiC, HerstellerID and an ELSTER certificate. NV and exemption certificates go by post. Instead: registration questionnaires (sole trader, partnership, company, association, foreign company), wage tax relief with estimated allowance, change of tax class with comparison of the classes, NV certificates (NV 1 A, 2 A, 3 A) with check of the income, exemption certificate § 48b, clearance certificate, lower prepayments. Filled from master data, onboarding form, owners and the last income tax return. Everything else is a file with deadline and status |
| Research allowance, energy tax | outside | Weitere Steuern `/weitere-steuern`, tabs Forschungszulage, Strom- und Energiesteuer | Research: projects, wages, time sheets, caps, rate and effect on the tax; the answers for the BSFZ certificate with character limits, work plan and checks as a filled sheet. Energy: relief under §§ 9a, 9b, 9c StromStG and §§ 46 to 49, 51 to 54, 56, 57 EnergieStG for 2024 to 2027 with the lower fuel rates of 2026 (§ 68), by year, half, quarter or month; buses by vehicle, electric or with fuel; self-declaration 1139 and the reports under §§ 4, 5 EnSTransV as filled sheets. Outside: sending, because the customs portal wants the certificate of the firm and the BSFZ publishes no data format. Left out: § 53 EnergieStG before 2026, for which no application is possible after 31.12.2026, and the refunds for foreign forces, diplomats and unpaid fuel bills (§§ 58 to 60 EnergieStG) |

### 4.2 Around the return

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Pre-filled return (VaSt) | outside | Steuererklärung `/steuern/:id` | Fetching needs ELSTER access and a registered power of attorney. Instead: the PDF files the client saves in Mein ELSTER are read into the fields (tab Unterlagen, „Bescheinigungen einlesen“): wages, pensions, health and care insurance, Basisrente, Riester, wage replacement and interest covered by an exemption order. The printed wage tax certificate and scans work too. A preview shows what is new, equal or different, nothing is overwritten unasked, and each field names its certificate and keeps the file. Tested with invented texts: of the layout in Mein ELSTER only the first page of a wage tax certificate is published, so amounts with other wording are listed and typed by hand. The same certificate in a second download is recognised and not counted twice. No field for capital-forming benefits (Arbeitnehmer-Sparzulage), none for contributions of children |
| Power of attorney | outside | Mandanten `/mandanten` (firm), client sheet, tab Verträge; import file under Ausgeben | Sending and status need access to the Vollmachtsdatenbank of the chambers. Instead: the official form (BMF, 27 March 2025) filled from the client's data as PDF, one for each spouse, validity, scope, warning before it ends, and the import file 2.1 of the database for signed ones. By its format the file carries the people only; date and extent are filled in there. The import is not tested at the database |
| Tax account query | outside | Steuerkonto `/steuerkonto` | Query needs ELSTER. Instead: own account from assessments, filed VAT and wage tax returns, prepayments and payments, with due dates and late payment penalties; payments of VAT and wage tax come from the books. The statement of the tax office, a reminder, a list of late payment penalties, a prepayment or an interest notice is read from PDF or scan, set against the own account line by line and saved after a look; what only the own account knows is listed. One real layout was at hand (Bremen); others are read by their words, rows that leave a doubt are listed instead of guessed. Trade tax of several towns stands side by side, each with its own payee |
| Take over last year, client data | done | Steuererklärungen `/steuern` | – |
| Bank and broker certificates | done | Steuererklärung `/steuern/:id`, Anlage KAP | Values are typed in; certificates are not read automatically |
| Rent (annex V), pensions | done | Steuererklärung `/steuern/:id` | – |
| Send digital documents with the return (NACHDIGAL, RABE) | outside | Steuererklärung `/steuern/:id` | NACHDIGAL and RABE need ERiC. Instead: documents attached to each field, upload by hand in Mein ELSTER |
| Release by client | done | Freigaben `/freigaben` | – |
| Assessment check (Bescheidprüfung) | outside | Bescheide `/bescheide`; for VAT and wage tax Übermittlungen `/uebermittlungen`, inside the filing | Fetching the data needs ELSTER. Instead: reads the scan or PDF and compares the amounts with the return. VAT and wage tax notices are read line by line too, by number or wording of the field. Trade tax notices of towns are read when base amount times rate gives the tax, digital ones from the data inside the PDF (versions 1.2 and 1.3); several years, prepayments and surcharges in one notice go into the tax account. Checked with the published sample notices of North Rhine-Westphalia and five cities; for VAT, wage tax and reminders no sample is published, the tests use invented ones. Amounts that contradict each other or are damaged by the scan stay empty and have to be typed; twenty invented letters for each reader, spoiled in nearly 10,000 ways, check that |
| Digital administrative act | outside | Übermittlungen `/uebermittlungen`, Bescheide `/bescheide` | Receiving needs ELSTER. Instead: upload the file from Mein ELSTER at the filing it belongs to; the deadline follows the four-day rule |
| Objection | done | Bescheide `/bescheide`, Fristen `/fristen` (firm) | Letter as PDF. Sent by hand |
| Prepayments | done | Steuerplanung `/steuerplanung` | The application is a letter |
| Deadlines and extensions | done | Fristen `/fristen` (firm), tab Erklärungsfristen | Extended deadlines per tax year, early demands with their own deadline, quota agreement with its steps, extension requests with letter and answer (§§ 109, 149 AO). The request goes out as a letter, not through ELSTER |
| Interest § 233a AO, late fees | done | Weitere Steuern `/weitere-steuern`, tab Zinsen und Zuschläge; Bescheide `/bescheide`, Steuerkonto `/steuerkonto` | §§ 152, 233a, 234 to 237 and 240 AO, compared with the amount of the office. Letters as PDF, sent by hand |
| Tax planning | done | Steuerplanung `/steuerplanung` with prepayments, the next three years of the income tax and comparison, Rechtsformvergleich `/rechtsform`, Rechner `/rechner` | – |

## 5. Payroll and staff

### 5.1 Payroll

The program may not send anything to social security. That needs the system test of the ITSG. All figures are typed into the SV-Meldeportal.

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Client and staff master data | done | Mitarbeiter `/mitarbeiter`, Lohn-Einstellungen `/lohn-einstellungen` | Pay from other employers counts for ceilings, one-time pay, midijob, Minijob limit and health subsidy (§ 22 Abs. 2 SGB IV); the answer of the health insurer replaces it and leads to a correction |
| Pay run | done | Lohnabrechnung `/lohn`, Lohn aller Mandanten `/lohn-monat` (firm) | – |
| Special forms | done | Mitarbeiter `/mitarbeiter`, tab Steuer for work abroad, tab Vertrag for net pay; one-off net pay in Bewegungsdaten `/bewegungsdaten` | Minijob, midijob, short-term, students, pensioners, managers. Net pay agreements monthly and as a one-off. Staff sent abroad (183 days per treaty, split by working days, data for A1), staff sent to Germany, cross-border commuters to France, Switzerland (4.5 %) and Austria. Hypothetical tax is kept back as a wage type; contributions stay unreduced, no rule for them is published. Seafarers with the average pay of the BG Verkehr, for a year after 2026 typed in, and the wage tax the shipping company keeps (§ 41a Abs. 4 EStG). Marked as not checked: Belarus (treaty suspended) and the start of the tax year in Jamaica, Kuwait and Moldova |
| Wage types | done | Lohn-Einstellungen `/lohn-einstellungen`, Bewegungsdaten `/bewegungsdaten` | – |
| Short-time work | outside | Bewegungsdaten `/bewegungsdaten`, Meldungen `/lohn-meldungen`, tab Kurzarbeit | Sending the claim (KEA) needs the ITSG test. Instead: Kug and Saison-Kug at 60 and 67 %, sick pay at the level of Kug (§ 47b SGB V) with the claim on the insurer, winter allowances, claim and settlement list to hand in, deadline, check against the ledger, the claim and its correction as checked records (KEA 1.0.2) |
| Garnishment | done | Mitarbeiter `/mitarbeiter`, tab Bezüge und Abzüge | Table, support claims, several creditors, debtor statement (§ 840 ZPO) as a letter with its deadline |
| Company pension | done | Mitarbeiter `/mitarbeiter` | – |
| Partial retirement, pension payments | outside | Mitarbeiter `/mitarbeiter`, Lohnauswertungen `/lohn-auswertungen`, tab Altersteilzeit, Meldungen `/lohn-meldungen`, tab Betriebsrenten | Sending needs the ITSG test. Instead: block and continuous model, credit account, provision, early end; other working-time accounts (Wertguthaben) with SV-Luft, leave and payout; company pensions with allowance and contributions, notices to the insurers and contributions of the payer of pensions as sheets to type in and as checked records |
| Construction pay | outside | Meldungen `/lohn-meldungen`, tab Sozialkasse, Lohn-Einstellungen `/lohn-einstellungen` | From January 2027 SOKA-BAU takes reports only from programs it has certified. Instead: contributions, holiday accounts by the rules of SOKA-BAU, Bavaria, scaffolders and painters, winter levy and allowances, minimum wages of the trades, monthly sheet, training refunds of SOKA-BAU, the Berlin fund, roofers and scaffolders. Stonemasons and gardeners type in their rates, the funds name them only by letter |
| Public service | outside | Lohn-Einstellungen `/lohn-einstellungen`, tab Tarif, Lohnauswertungen `/lohn-auswertungen`, tab Öffentlicher Dienst | The yearly notice file (DATÜV-ZVE) needs the admission of the fund and a test run (VBL: form VL20). Instead: the file and a list. TVöD VKA and Bund, TV-L with SuE and care, trainees, doctors (VKA), yearly bonus, performance pay, Krankengeldzuschuss, VBL, ZVK with typed rates. The levy above the limits (§ 82 VBL statutes) with its tax and contributions, steps put back by long leave. Registrations go through the portal of the fund. The Bund has no SuE table of its own |
| Pay tables | done | Lohn-Einstellungen `/lohn-einstellungen`, tab Tarif, Mitarbeiter `/mitarbeiter` | Own tables with groups, steps, versions, hours and allowances, pasted from Excel; steps rise by themselves, later after unpaid leave. Piecework stays a wage type |
| Wage tax | outside | Meldungen `/lohn-meldungen`, Lohnauswertungen `/lohn-auswertungen` | Sending needs own ERiC and HerstellerID. ELStAM and the tax certificates always go by hand through Mein ELSTER. Instead: ready registration, monthly comparison list, certificate values and PDF |
| Social security | outside | Meldungen `/lohn-meldungen` | Sending needs the ITSG test. Instead: contribution statements, DEÜV notices with corrections (also reason 57), U1/U2 claims, sheets for all pay certificates of EEL (01 to 31), earlier illness, several jobs, pay data for Elterngeld and rehabilitation (rvBEA), A1 and exception agreements, to type in. The tab Dateien writes all of them as records and checks them against the published field rules; the official check programs accept them, only the numbers of the ITSG stay empty. It reads the answers of insurers, Bundesagentur and Datenstelle from their files, each with a proposal |
| euBP | outside | Lohnauswertungen `/lohn-auswertungen`, tab Betriebsprüfung | Sending needs the ITSG test, which also gives the two numbers that stay empty in the file. Instead: the wage file and the file of the books for a year in version 3.5.0, checked against the published field rules with their error numbers; the business asks for an exemption |
| Accident insurance | outside | Lohnauswertungen `/lohn-auswertungen`, tab Jahresende, Meldungen `/lohn-meldungen`, tab Dateien | Sending needs the ITSG test. Instead: pay up to the yearly limit, hours and people per class, the single list as Excel, the master data query and the Lohnnachweis as checked files, yearly notice as a sheet to type in |
| Disability levy, statistics | done | Lohnauswertungen `/lohn-auswertungen`, tabs Jahresende and Verdiensterhebung | Levy, register of persons and import files for IW-Elan; monthly earnings survey as CSV for CORE. Both files are uploaded by hand |
| Payments and posting | done | Lohnabrechnung `/lohn`, Zahlungen `/zahlungen` | SEPA file; direct sending see 1.3 |
| Reports | done | Lohnauswertungen `/lohn-auswertungen`, tab Frauen und Männer for the pay gap | Journal, accounts, cost, minimum wage check, pay gap report after Art. 9 of Directive (EU) 2023/970 (not yet German law) and the answer to a request under the EntgTranspG |
| Certificates | outside | Mitarbeiter `/mitarbeiter`, Meldungen `/lohn-meldungen`, tab Bescheinigungen | §§ 312 and 313 SGB III go only through BEA (ITSG test). Instead: Arbeitsbescheinigung and Nebeneinkommen as sheets for the SV-Meldeportal and as checked files, income statement as PDF |
| Audit support | done | Betriebsprüfung `/betriebspruefung` | Pay slips and the Digitale LohnSchnittstelle (DLS). Driving logs from 2027 on the page Fahrtenbuch `/fahrtenbuch`, without costs and fuel per vehicle |

### 5.2 HR and employee services

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Data entry by the client (DATEV Personal) | done | Bewegungsdaten `/bewegungsdaten`, Mitarbeiter `/mitarbeiter` for client users | – |
| Joiner form | done | Eintritte `/eintritte` | – |
| Digital personnel file | done | Personalakten `/personalakte`, tab „Löschfristen“ | Retention period per folder (adjustable, with legal basis), list of what is due, deletion only after a second person agrees, permanent log as PDF, holds of the archive and of the client are respected. Payroll papers wait for the date of the last social security audit, which is typed in by hand |
| Arbeitnehmer online | done | Employee access: Lohn und Dokumente `/lohn` | Pay slips, tax certificate and social security certificates (Meldebescheinigung, § 25 DEÜV) |
| Leave, sickness, time (DATEV Personal plus) | done | Urlaub und Krankheit `/abwesenheiten`, Arbeitszeiten `/zeiten` | eAU is looked up by hand in the SV-Meldeportal; the request and its withdrawal are there as checked records, the answer can be read from a file |
| Travel expenses | done | Reisekosten `/reisekosten`, Fahrtenbuch `/fahrtenbuch` | – |
| HR management | done | Bewerber und Eintritte `/eintritte`, Schulungen in `/personalakte`, Personalplanung `/personalplanung` | Applicants with stages, notes, letters and automatic deletion; training with expiry; talks, targets and bonus into payroll; staff plan against payroll cost; organisation chart. No job adverts to portals and no online application form |
