# Feature inventory: what the DATEV portfolio covers

As of 28 December 2026. Purpose: a checklist for building equivalents in OpenKanzlei.

## How this was made, and its limits

- **DATEV's terms.** The imprint of www.datev.de says that the content "darf ohne vorherige Zustimmung nicht kopiert, verbreitet, verändert oder auf sonstige Art genutzt werden". It does not mention automated reading, and robots.txt permits crawlers on normal pages. We took the strict reading: no DATEV product page was fetched. Everything about DATEV comes from search-result summaries, third-party pages and forum posts. No text was copied.
- **Consequence.** Search summaries can be wrong or out of date. Check a function in the product or with a tax firm before you treat "DATEV does it this way" as a requirement. The law, not DATEV, decides what a function must do.
- **Column "basis".** `S` = the function showed up in a search result (sources at the end). `K` = general knowledge of the profession or a legal duty, not confirmed by a DATEV source.
- **Column "importance".** `core` = nearly every firm needs it every month or every year. `often` = many firms or clients need it. `niche` = special clients or few firms.
- **Column "blocker".** What we cannot solve with code alone. The codes are explained in [Blockers](#blockers). `–` = none known.

## What is changing at DATEV right now

DATEV is moving from desktop programs to cloud products. Copy the job a function does, not the old product.

| Old | New or end | Status found |
|---|---|---|
| Belege online (old) | New version of Belege online | Rollout since Q2 2026, several functions missing until 2027 |
| Eigenorganisation compact/classic/comfort | DATEV Kanzleimanagement (three packages) | First moves planned for autumn 2026; actual start not confirmed |
| Dokumentenablage, DMS | Document functions in Kanzleimanagement | Announced, gradual |
| Kanzlei-Rechnungswesen | DATEV Rechnungswesen (cloud) | Successor confirmed, no date; third parties contradict each other (H2 2026 or 2027 pilot) |
| LODAS, Lohn und Gehalt | DATEV Lohn (one product) | Announced, no date; construction and public-sector pay not from the start |
| EÜR annexes in the income tax program | DATEV EÜR Steuern (cloud) | Cloud only from tax year 2026 |
| Freizeichnung online | Approvals in MyDATEV Kanzlei | Replaced with program version 19.0 |
| Vorerfassung online (payroll) | DATEV Personal | Old one ended 30 Sep 2025 |
| Unternehmensplanung, Unternehmensanalyse | DATEV Analyse und Planung | Old ones ended 31 Dec 2025 |
| Reisekosten classic, Meine Reisen | Marketplace partners (e.g. Circula) | Ended about January 2022 |
| LEXchat stand-alone | Only inside DATEV Copilot | From 1 Feb 2027 |
| Site, network and general licences | Named-user cloud licences | End of 2027 according to third parties |

## 1. Rechnungswesen

### 1.1 Finanzbuchführung (Kanzlei-Rechnungswesen)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Client master data | Set up client, fiscal year, chart of accounts (SKR03/04 and industry charts), account length, tax method (Soll/Ist), currency | core | K | – (own chart data; do not copy DATEV's texts) |
| Fiscal years | Open a year, carry balances forward, short fiscal years, reopen, repeat carry-forward after corrections | core | K | – |
| Posting entry | Enter amount, contra account, tax key, document fields 1 and 2, date, account, cost centre, text in one line; keyboard only | core | K | – |
| Tax keys and automatic accounts | Get VAT split from the key or from the account; reverse charge, intra-community, 7 %, 19 %, 0 % (photovoltaics) | core | K | – |
| Batches and finalising | Collect postings in batches, check, finalise (Festschreibung), reverse instead of delete | core | K | GOBD |
| Recurring postings | Store monthly postings (rent, leasing) and create them with one click | core | S | – |
| Post from digital documents | See document image beside the entry line, link image and posting | core | S | – |
| Bank transactions | Import statements, get posting proposals from rules, confirm | core | S | BANK |
| Learning rules (Lerndatei) | Turn a corrected proposal into a rule (text, IBAN, amount → account, key) | core | S | – |
| Import batches | Import postings and master data in DATEV-Format or ASCII from other software, with an error log | core | S | – |
| Plausibility checks | Run checks: wrong tax key for account, negative cash, open clearing accounts, year comparison | core | S | – |
| Reports | Journal, account sheets, trial balance (SuSa), VAT calculation, open items, all with drill-down to posting and document | core | S | – |
| VAT advance return | Create, check and send UStVA, corrections, special prepayment and extension request | core | K | ELSTER |
| EC sales list (ZM) | Create and send ZM, reconcile with UStVA | often | K | ELSTER/BZSt |
| OSS return | Collect foreign VAT rates, export for the BOP portal | often | K | ELSTER/BZSt |
| VAT ID check | Validate customer VAT IDs in bulk and keep the proof | often | K | BZSt online query, no licence |
| Foreign currency | Post in currency, take rates, revalue at year end | often | K | – (ECB rates are free) |
| Income-surplus accounts (EÜR) | Keep books on cash basis, get annex EÜR and AVEÜR | core | S | ELSTER for filing |
| Kontokorrent interest, private shares | Calculate private car use, benefits in kind, account interest | often | K | – |
| Notes and to-dos on postings | Attach a question to a posting and send it to the client | often | K | – |
| Audit data export (Z3) | Export books in the GoBD description standard for a tax audit, optionally with documents | core | S | – |
| Archive to data centre | Keep closed years and hand over the client to another firm | core | S | RZ |
| Industry solutions | Charts and reports for doctors, hotels, farms, non-profits, construction | often | K | – |

### 1.2 Automation services

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Automatisierungsservice Rechnungen | Get posting proposals for invoice documents; the service learns from confirmed and corrected postings and uses the client's history | core | S | – (own model or rules; training data only with consent) |
| Automatisierungsservice Bank | Get posting proposals for bank transactions that no rule covers (since August 2024; more than 100,000 books by June 2026 according to DATEV) | core | S | BANK for the data |
| Marked proposals | See which proposals come from the service (robot icon) and check them before release | core | S | – |
| Document recognition | Read supplier, date, number, amounts, tax rates, IBAN from scans; take XML fields from e-invoices without OCR | core | K | – |
| Buchungsdatenservice, Rechnungsdatenservice | Receive finished postings or invoices with images from shop, till or ERP software | often | S | DATEV approval only if you want to talk to DATEV |

### 1.3 Open items, dunning, payments

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| OPOS | See open items per customer/supplier, clear automatically by number or amount, partial payments, discount | core | S | – |
| Clearing assistant | Match payments to several invoices, book differences, undo | core | K | – |
| Dunning run | Create proposals, three levels, fees and interest (§ 288 BGB), templates, dunning block, send as PDF or mail | core | S | – |
| Payment run | Get a proposal by due date and discount, choose bank, create SEPA transfers | core | S | BANK (file export pain.001 works without) |
| Direct debits | Keep mandates, create SEPA direct debits (CORE, B2B) with pre-notification | often | S | BANK; client needs a creditor ID |
| Send payments | Approve payments with one or two people and send them over the data centre or EBICS | core | S | BANK |
| Interest and bad-debt rules | Age structure, general and individual value adjustments | often | K | – |
| Credit check, collection | Hand items to a credit agency or debt collector | niche | K | Contract with the agency |

### 1.4 Order processing (Mittelstand Faktura, Auftragswesen online/next)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Sales chain | Quote → order confirmation → delivery note → invoice → correction | core | S | – |
| Item and customer master | Items, item groups, price lists, units, discounts | core | S | – |
| E-invoice output | Write XRechnung and ZUGFeRD according to EN 16931 | core | S | – (PEPPOL only for that channel) |
| Series invoices | Send recurring invoices (Auftragswesen next, since January 2026) | often | S | – |
| Transfer to accounting | Post invoices without re-entry, take payments back | core | S | – |
| Time and project items | Bill hours and services | often | K | – |
| Stock | Stock levels, inventory list. Not found as a full module at DATEV | niche | K | – |
| In-house accounting for companies | Same accounting engine for the client who keeps his own books, firm looks in | often | S | – |

### 1.5 Cost accounting (Kostenrechnung)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Cost centres and units (KOST1/KOST2) | Give each posting up to two cost keys, or split by key | often | S | – |
| Allocations | Umlagen, internal services, distribution keys, account distribution | often | S | – |
| BAB | Cost sheet per centre with drill-down to the posting; own templates | often | S | – |
| Plan and comparison | Plan per centre, target/actual, previous year, time series with charts | often | S | – |
| Condensing | Up to five levels of cost-centre groups | niche | S | – |
| Imputed costs | Imputed rent, wage, interest | niche | K | – |

### 1.6 Controlling and reports

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| BWA | Short-term profit and loss, comparison with previous year, movement balance, static liquidity; own schemes | core | S | – (write own scheme texts) |
| Controllingreport | Monthly report with charts and comments for the client | often | S | – |
| Industry comparison | Compare a client with its industry | often | S | DATA: needs pooled data of many clients |
| Early warning | Get a message when figures move out of line | often | S | – |
| Rating and bank reports | Send annual accounts to banks digitally (Digitaler Finanzbericht, DiFin) | often | K | DATA: DiFin contract and certificate |
| Liquidity preview | Forecast from open items and recurring payments | often | K | – |

### 1.7 Group accounts (Konsolidierung)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Collect group data | Take trial balances of subsidiaries, map to group chart, convert currency (§ 308a HGB) | niche | K | – |
| Consolidate | Capital, debts, expenses/income, interim profits, minority interests, deferred tax | niche | K | – |
| Report | Group balance sheet, P&L, notes, cash flow (DRS 21), equity statement (DRS 22) | niche | K | – |

## 2. Anlagenbuchführung

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Inventory cards | Create asset from posting, with document, serial number, place, cost centre (percentage split) | core | S | – |
| Depreciation | Linear, declining (by year of purchase), units of output, § 7g, § 6 Abs. 2/2a, buildings § 7 Abs. 4/5a, § 7b, extraordinary | core | S | – |
| Several purposes | Keep up to six valuations side by side (HGB, tax, IFRS, cost accounting) | often | S | – |
| Movements | Addition, later cost, transfer, partial disposal, write-up, sale with profit posting | core | K | – |
| Investment allowance § 7g | Form, use and reverse IAB with interest effect | often | K | – |
| Grants and special items | Subsidies, § 6b reserve, Sonderposten | often | K | – |
| Schedule of fixed assets | Anlagenspiegel for the notes and the E-Bilanz, list of assets, preview of depreciation | core | S | – |
| Posting transfer | Send monthly or yearly depreciation to accounting with templates | core | S | – |
| AVEÜR link | Hand over to the annex AVEÜR | core | S | – |
| Physical count | Print inventory lists, labels, record the count | often | S | – |
| Real estate details | Split land/building, components, § 7h/7i | often | K | – |
| Leasing and rent | Keep contracts, future obligations for the notes | often | K | – |

## 3. Annual accounts, audit, E-Bilanz, disclosure

Details for our implementation: [jahresabschluss.md](jahresabschluss.md).

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Year-end postings | Accruals, provisions, value adjustments, tax provision (KSt, SolZ, GewSt) with proof sheets | core | K | – |
| Balance sheet and P&L | By size class, GKV/UKV, legal form, with previous year and account proof | core | S | – |
| Commercial and tax balance | Two valuations, reconciliation (§ 60 EStDV), Sonder-/Ergänzungsbilanzen | often | K | – |
| Partner capital accounts | Capital account development per partner, profit split, interest | often | K | – |
| Notes assistant | Choose text blocks by size and legal form, fill figures automatically | core | S | – (own texts in `src/data/anhang.json`) |
| Report (Bilanzbericht) | Report with explanations, charts, firm layout, certificate; three product levels | core | S | – |
| Audit file for compilation | Document preparation of accounts per IDW S 7 and the statement of the BStBK | often | S | – (standards are copyright IDW; cite, do not copy) |
| E-Bilanz assistant | Map accounts, check mandatory items, send, keep log of transmissions | core | S | ELSTER; licence question of the taxonomy |
| Disclosure assistant | Shorten by size class, send to the Unternehmensregister | core | S | UREG |
| Digital sending to banks | Send accounts to the bank (DiFin) | often | K | DATA |
| Audit planning | Risk assessment, materiality, audit programme by ISA [DE] / IDW PS KMU | often (auditors) | S | CONTENT |
| Audit work papers | Lead sheets, references, sign-off, review notes, cloud documentation | often (auditors) | S | – |
| Sampling, journal testing | Draw samples, project errors, test journals | often (auditors) | K | – |
| Confirmations | Balance confirmations to customers, suppliers, banks, lawyers | often (auditors) | K | – |
| Audit report and opinion | Report and Bestätigungsvermerk with seal | often (auditors) | K | CONTENT, QES |
| Quality assurance | QM manual by WPO and IDW QMS 1/2, internal inspection | often (auditors) | S | CONTENT |

## 4. Steuern

### 4.1 Returns

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Income tax (ESt) | All annexes and assessment types, calculation, preview of following years, advice lists (e.g. cheaper taxation of capital income) | core | S | ELSTER |
| EÜR, AVEÜR, SZ, SE, AVSE, ER | Fill from accounting and send | core | S | ELSTER |
| Separate and joint assessment (Feststellung) | FB, FE annexes, partners, shares, special business income; hand results to the partners' returns | core | S | ELSTER |
| Corporation tax (KSt) | KSt 1 with annexes, § 27 KStG account, loss carry-forward, tax groups | core | S | ELSTER |
| Trade tax (GewSt) | Return, additions and cuts §§ 8, 9, apportionment to municipalities (Zerlegung), provision | core | S | ELSTER; rates per municipality are public data |
| VAT annual return (USt) | Take values from accounting, reconcile with the advance returns | core | K | ELSTER |
| Inheritance and gift tax | Returns, valuation of business assets and land, farm and forestry | often | S | ELSTER (check which forms are accepted electronically) |
| Property tax | Declaration of changes to the property value (federal model and state models) | often | K | ELSTER |
| Capital gains tax, § 50a, construction tax | KapSt registration, withholding taxes | often | K | ELSTER/BZSt |
| Payroll tax registration | See payroll | core | K | ELSTER |
| Country-by-country, DAC6, plastic etc. | Special reports | niche | K | BZSt |
| Supplementary forms | Forms that have no program of their own | often | S | ELSTER |
| Research allowance, energy tax | Application support | niche | K | BSFZ portal, customs portal |

### 4.2 Around the return

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Pre-filled return (VaSt) | Fetch data of the tax office (wages, pensions, insurance) and compare with own values | core | S | ELSTER, VDB |
| Power of attorney | Record, transmit, revoke, watch status | core | S | VDB |
| Tax account query | See balance and postings of the client's tax account | often | S | ELSTER, VDB |
| Take over last year, client data | Copy recurring values, mark changes | core | K | – |
| Bank and broker certificates | Take tax certificates into annex KAP | often | K | – |
| Rent (annex V), pensions | Object lists over years, depreciation, § 23 | core | K | – |
| Send digital documents with the return (NACHDIGAL, RABE) | Attach or announce documents | often | K | ELSTER |
| Release by client | Send return for approval, keep proof, then file | core | S | – (see 7) |
| Assessment check (Bescheidprüfung) | Fetch the assessment data, compare line by line with the return, colour differences | core | S | ELSTER (data return, DIVA) |
| Digital administrative act | Receive the assessment electronically, start deadline (§ 122a AO, four-day rule) | core | K | ELSTER |
| Objection | Deadline, letter, suspension of enforcement, text by AI | core | S | ELSTER for electronic sending |
| Prepayments | Calculate from current accounting, application to adjust ESt, KSt, GewSt | core | S | ELSTER |
| Deadlines and extensions | Filing deadlines, quota procedure, § 149 AO | core | K | ELSTER for collective requests |
| Interest § 233a AO, late fees | Calculate and check | often | K | – |
| Tax planning | Compare variants (assessment types, salary/dividend, partner contracts) | often | K | – |

## 5. Lohn und Personal

### 5.1 Payroll (LODAS in the data centre, Lohn und Gehalt on premises)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Client and staff master data | Company numbers, tax office, funds, U1/U2, employee data, contracts, several jobs | core | K | – |
| Pay run | Gross to net, test run, pay slip, repeat run, retroactive correction to earlier months | core | S | – |
| Special forms | Minijob, midijob, short-term, students, pensioners, managers of a GmbH, seconded staff | core | K | – |
| Wage types | Overtime and night supplements § 3b, benefits in kind, company car, vouchers, job ticket, bonus | core | K | – |
| Short-time work | Kug, seasonal Kug with allowances | often | S | Agentur für Arbeit |
| Garnishment | Table § 850c ZPO, several creditors, third-party debtor statement | often | S | – |
| Company pension | Direct insurance, pension fund, subsidy, limits | core | S | – |
| Partial retirement, pension payments | Altersteilzeit, Versorgungsbezüge | niche | S | – |
| Construction pay | Winter work, SOKA-BAU, holiday account, roofers, scaffolders, painters | often | S | SOKA |
| Public service | TVöD/TV-L, church, ZVK/VBL | niche | S | CONTENT, VBL/ZVK formats |
| Pay tables | Store collective pay tables, piecework | often | S | CONTENT |
| Wage tax | ELStAM request and changes, registration, certificate | core | K | ELSTER |
| Social security | DEÜV reports, contribution statements, eAU, AAG, EEL, A1, rvBEA, BEA, payment office procedure | core | K | ITSG |
| euBP | Send payroll and accounting data for the social security audit | often | K | ITSG |
| Accident insurance | UV annual report, digital pay statement | core | K | ITSG |
| Disability levy, statistics | IW-Elan data, earnings survey | often | K | – |
| Payments and posting | Salary SEPA file, posting batch with cost centres | core | S | BANK for sending |
| Reports | Wage journal, account, costs per employee, pay gap, minimum wage check | core | K | – |
| Certificates | Income statements, § 312 SGB III, parental benefit | often | S | ITSG (BEA) |
| Audit support | Digital wage tax interface (DLS), archive for 6/8/10 years | core | K | GOBD |

### 5.2 HR and employee services

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Data entry by the client (DATEV Personal) | Enter new staff, monthly variable pay, absences in tables | core | S | – |
| Joiner form | Link to the employee, self-entry, upload of documents | often | K | – |
| Digital personnel file | Store contracts and certificates with rights and deletion periods | often | S | – |
| Arbeitnehmer online | Employee sees and loads pay slip, wage tax and social security certificates | core | S | – |
| Leave, sickness, time (DATEV Personal plus) | Requests, approvals, sick notes, time recording (announced for Q3 2026) | often | S | ITSG if eAU is fetched |
| Travel expenses | Trips, lump sums, receipts, approval, transfer to payroll. DATEV stopped its own product and uses partners | often | S | – |
| HR management | Applicants, training, targets, staff planning | niche | K | – |

## 6. DATEV Unternehmen online, e-invoicing, cash

### 6.1 Documents and bank

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Upload | Web, scan software, mobile app, mail address, marketplace interfaces | core | S | – |
| Sort and search | Document types, folders, register, full-text search, keywords | core | S | – |
| Keep originals | Unchangeable storage, history, replacement of paper | core | K | GOBD |
| Edit document data | Three depths: only upload, basic data, extended with posting proposal | core | S | – |
| Questions on documents | Firm marks a missing receipt or a question, client answers | core | K | – |
| Bank | Accounts, transactions, link receipts, pay from the document | core | S | BANK |
| Invoice approval (Belegfreigabe) | Factual and arithmetical check, several levels, limits, substitute, history | often | S | – |
| Order processing online | Invoices, series, transfer to accounting | often | S | – |
| Reports for the client | BWA, SuSa, accounts, open items, payroll reports, dashboards ("Erfolgsübersicht") | core | S | – |
| Cost and storage control | See used storage. Paid storage tiers announced from 2027/2028 | often | S | – |

### 6.2 E-invoice

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Receive | Mailbox for XRechnung/ZUGFeRD via mail, Peppol, TRAFFIQX | core | S | PEPPOL |
| Validate and show | Check against EN 16931, readable view, archive the XML | core | K | – (KoSIT validator is open source) |
| Write and send | Web form for small clients, sending over the networks or by mail | core | S | PEPPOL |
| VAT reporting | Transaction reports to the state, expected from 2028 (not live yet) | core | S | Rules not final |

### 6.3 Cash

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Cash book | Daily entries, up to 99 cash books, stops negative balance, gaps and wrong order; finalise | core | S | GOBD |
| Cash archive | Store DSFinV-K, DFKA and TSE data for ten years; manual upload or interface of the till maker | often | S | Contracts with till makers |
| Till report § 146a AO | Report tills and TSE to the tax office | often | S | ELSTER |
| Till itself | Not a DATEV product; partners | niche | K | TSE |

## 7. Working with clients (MyDATEV Kanzlei, Meine Steuern)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Messages, tasks, documents | One secure place for firm and client instead of e-mail | core | S | – |
| Meine Steuern | Client collects receipts for the private return, by year and category; firm links them to the line of the return | core | S | – |
| Reports back to client | Return, assessment, evaluation in the portal | core | S | – |
| Approval | Send return, EÜR, E-Bilanz for approval; several approvers, reminder, reject with reason, proof | core | S | – (simple click is enough for the client's release; keep a log) |
| Signature | Advanced signature announced for the second half of 2026; qualified for contracts and accounts | often | S | QES |
| App | Mobile app for messages and tasks | often | S | App stores |
| Appointments, video | Book a meeting | niche | K | – |
| Client onboarding | Collect master data, power of attorney, contract, identity check (GwG) | core | K | – |
| Checklists for receipts | Personal list from last year's return, status per item | core | K | – |

## 8. Running the firm (Eigenorganisation, Kanzleimanagement, ProCheck)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Central master data | People, companies, relations, addresses, tax numbers, risk and GwG data | core | S | – |
| Orders | Order types, sub-orders per year, due dates, responsible person, status, automatic yearly renewal | core | S | – |
| Quotes and engagement letters | Offer, fee agreement, general terms | often | S | – |
| Time recording | Start/stop or manual, on orders, also mobile and in branch offices | core | S | – |
| Fees | Invoice by StBVV (tables A–D), hourly, flat, RVG; automatic proposal, advance, expenses | core | S | – (tables are law and free) |
| E-invoice of the firm | Send in EN 16931 | core | S | – |
| Firm open items | Dunning, direct debit, transfer to the firm's own books | core | K | BANK |
| Capacity planning | Plan staff per month and order | often | S | – |
| Firm controlling | Hours, coverage, revenue split, early warning, key figures per client | often | S | – |
| Post book | Incoming and outgoing post, scan, assign | core | S | – |
| Deadlines | Deadline book with double check, reminder, calculation incl. holidays, no deletion without reason | core | S | – |
| Assessments | Register, link electronic assessment to order and deadline | core | S | ELSTER |
| CRM | Contacts, notes, birthdays, mailings, consent | often | K | – |
| Staff | Absences, qualifications, home office | often | K | – |
| QM handbook (ProCheck) | Process model for tax firms, adapt processes, checklists per client, read-only viewer | often | S | CONTENT (write own processes) |
| Money laundering act | Risk analysis, identification, transparency register check | core | K | Transparency register account |
| Practice transfer | Move or merge client files between firms | niche | S | RZ |

## 9. Documents (Dokumentenablage, DMS)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| File by client, year, order | Drop from Office, Outlook, scanner; automatic filing of program output | core | S | – |
| Inbox basket | Digital post tray: assign, forward, open deadline | core | S | – |
| Full-text search | OCR over the whole stock (DMS only, not in the simple filing) | core | S | – |
| Workflow | Assign documents to people, stages, sign off | often | S | – |
| Versions, audit-proof storage | Check in/out, finalise, history | core | S | GOBD |
| Templates and letters | Letters with master data, serial letters, firm layout | core | K | – |
| Retention | Periods by document type, deletion run, legal hold | often | K | – (DATEV source not found) |
| Rights per document | Restrict files (e.g. partners, own staff) | often | K | – |

## 10. Advice to companies and families

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Key figures (Analyse und Planung) | Deviations in balance sheet, income and liquidity | often | S | – |
| Planning | Result, balance sheet and liquidity for several years, scenarios, plan as BWA comparison | often | S | – |
| Legal form comparison | Total tax for sole trader, GmbH & Co. KG, GmbH, § 34a, § 1a KStG | often | K | – |
| Company valuation | Simplified income method, IDW S 1, small firms; DATEV works with the partner wevalue | often | S | CONTENT (base rate, betas) |
| Succession (Vermögensnachfolge) | Estate overview, legal shares, inheritance tax, gift strategies | often | S | – |
| Wealth overview | Private balance sheet, cash flow, pension gap | niche | K | – |
| Financing | Loan comparison, repayment, subsidy search | niche | K | DATA |
| Crisis check | § 102 StaRUG notice, liquidity status, over-indebtedness | often | K | – |
| Annual talk | Presentation of accounts with charts and outlook | often | S | – |

## 11. Digital data analysis

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Import | GoBD/GDPdU data, DSFinV-K, own books, CSV | often | S | – |
| Standard tests | Gaps, duplicates, Benford, chi-square, time series, contra-account analysis | often | S | – |
| Till tests | Test steps on DSFinV-K, comparison with the books | often | S | – |
| Pre-audit check | Run the auditor's usual tests before a tax audit | often | S | – |
| Samples | Random, monetary unit, layered | often (auditors) | K | – |
| Report | Findings with steps that can be repeated | often | K | – |

## 12. AI

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| DATEV Copilot | Chat that bundles the AI tools; free licence, own knowledge ends September 2024 without add-ons | often | S | Model provider with § 203 StGB and GDPR contract, or local model |
| LEXchat | Legal research with citations from LEXinform; paid | often | S | CONTENT |
| KI-Werkstatt | Try new tools early | niche | S | – |
| Objection generator | Draft an objection from assessment and facts, person checks it | often | S | – |
| Service assistant | Answers on program use | often | S | – |
| Booking and receipt AI | See 1.2 | core | S | – |
| Law firm AI | Functions around Anwalt classic announced from Q3 2026 | niche | S | – |

## 13. Lawyers (Anwalt classic)

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| File management | Parties, court, opponent, insurance, value in dispute, conflict check | core (lawyers) | S | – |
| Deadlines and appointments | Pre-deadlines, control by two people, Outlook link | core (lawyers) | S | – |
| beA | Send, receive, eEB receipts, file automatically | core (lawyers) | S | BEA |
| RVG invoice | Fees by value, frame fees, set-off, court costs, time-based invoices, cost application | core (lawyers) | S | – (tables are law) |
| File account | Expenses, third-party money, advance, payments per file | core (lawyers) | S | – |
| Claims account | Interest, costs, § 367 BGB order of payment | often (lawyers) | S | – |
| Court order for payment | Automated Mahnverfahren (EDA file), enforcement notice | often (lawyers) | K | EDA code from the Mahngericht, BEA |
| Enforcement | Bailiff order, attachment forms, instalment plans | often (lawyers) | S | – (official forms) |
| Firm accounting | EÜR, trust account, VAT | core (lawyers) | S | – |
| Dictation, text blocks | Dictate, templates | often (lawyers) | K | – |

## 14. Public sector

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Municipal double-entry books | Budget, product plan, state-specific charts (NKF, NKHR …) | niche | S | State rules; some states certify (e.g. SAKD in Saxony) |
| Budget control | Appropriations, commitments, approval, budget transfer | niche | S | – |
| Assessment of municipal levies | Property tax, trade tax, dog tax, fees; notices | niche | S | ELSTER data of the tax office |
| Municipal cash office | Payments, dunning, administrative enforcement | niche | K | – |
| Assets, cost accounting, payroll | As above, with public rules | niche | S | – |
| Non-profits, church, health care | Four tax spheres, reserves, donations, PBV | often | K | – |

## 15. Users and rights

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| Users and roles | Create staff, assign roles, substitute; DATEV has two separate systems (cloud and local) | core | S | – |
| Rights per client and program | Client groups, read/write, payroll and own-firm data closed off | core | K | – |
| Rights rooms | Group sites and firms into areas with own administrators | often | S | – |
| Client as administrator | Client manages own users | often | S | – |
| Strong login | SmartCard, mIDentity stick, SmartLogin app | core | S | – (we use passkeys/TOTP) |
| Client registration | Create access for a client without paper letters | core | S | – |
| Log | Who saw or changed what, export for data protection | core | K | – |

## 16. Interfaces

| Function | What the user does | Importance | Basis | Blocker |
|---|---|---|---|---|
| DATEV-Format (EXTF CSV) | Import/export postings, accounts, customers, terms, recurring postings, texts. Documentation is public and free | core | S | – (respect the terms of the developer portal) |
| DATEV XML | Invoices with images for Belege online | often | S | – |
| Online APIs (data services) | Postings, documents, invoices, master data, payroll data over OAuth | often | S | Registration, format test and approval by DATEV |
| Desktop APIs (DATEVconnect) | Read master data, documents, orders on the local server | often | S | Runs only in the firm's DATEV system |
| Payroll import | ASCII/DATEV files for master and variable data | often | K | – |
| Marketplace | Certified partner products | often | S | – |
| Bank formats | camt.053/052, MT940, CSV, pain.001/008 | core | K | – |
| E-invoice | XRechnung, ZUGFeRD/Factur-X | core | S | – |
| Migration from DATEV | DATEV-Format, audit export with documents (ZIP with CSV), archive medium | core | S | RZ |

## Blockers

| Code | What is needed | Who | How to live with it |
|---|---|---|---|
| ELSTER | Developer account, manufacturer ID, ERiC library under its own licence (no source code), certificate of each filer | Tax administration (ELSTER, Bavaria coordinates) | Apply early: forum posts report weeks without an answer. Keep ERiC out of the AGPL code and load it as an optional external library; have the licence question checked |
| BZSt | Same, plus the BZSt channels (ZM, OSS, DAC) | Bundeszentralamt für Steuern | CSV/XML export for the portal as first step |
| ITSG | System test of the payroll program under § 20/§ 22 DEÜV before first use, renewed per version; certificates for data exchange with the health funds | ITSG for the GKV-Spitzenverband | Hardest blocker for payroll. Until then: calculate and check, report through sv.net / SV-Meldeportal. Costs and duration were not found |
| BANK | EBICS contract per account holder, or a licensed account information/payment service (PSD2), or a provider that has the licence | Banks, BaFin | Start with file import (camt, MT940, CSV) and pain.001 export; EBICS next, no licence of our own is expected, but have it confirmed |
| UREG | Registration, interface documents of the publisher, trust-service identity | Unternehmensregister (Bundesanzeiger Verlag) | Generate files for the web form first |
| VDB | Access to the power-of-attorney database of the chambers; VaSt retrieval permission per client | BStBK, WPK, BRAK | CSV import is documented; ask the chamber for the interface description |
| BEA | beA interface for law-firm software, certificates | BRAK | – |
| PEPPOL | Certified access point and service metadata entry | OpenPeppol, KoSIT as German authority | Use an existing access point provider; e-mail needs none |
| QES | Qualified trust service provider under eIDAS | e.g. D-Trust and others | Connect a provider; not needed for most releases |
| TSE | Certified security device, only for tills | BSI, makers | Do not build a till |
| SOKA | Report formats of the construction funds | SOKA-BAU and others | Later stage |
| CONTENT | Licensed texts and data: IDW standards, commentaries, collective agreements, valuation data | IDW, publishers | Write own texts; use free sources (gesetze-im-internet.de, BMF, court decisions) |
| DATA | Figures or networks that exist only because of many participants (industry comparison, DiFin) | DATEV, banks, Bundesbank/Destatis | Public statistics; opt-in pool later |
| GOBD | No certificate exists or is required. The firm must have a procedure description; the software must log and lock | – | Ship a template for the procedure description. An IDW PS 880 report is voluntary but helps sales |
| RZ | Data lies only in DATEV's data centre until the firm exports it | DATEV | Build importers for DATEV-Format and the audit export |

## What users complain about: do better

These are single opinions from forums and review sites, not a survey. They were read as search summaries.

1. **Prices rise and are hard to foresee.** Users report +43 % for MyDATEV Kanzlei on 1 Jan 2026 [1], criticise the storage prices from 2027/2028 [2] and the move to per-user licences; a third party notes that no overall price list is public [3]. *Do better:* public prices for hosting, no price per document, storage at cost.
2. **New versions do less than the old ones.** The new Belege online lacks extended editing, CSV export, own document types and search by account; some gaps stay until Q3 2027 [4]. *Do better:* never retire a function before the new one covers it; keep import and export of every table.
3. **Outages, and no honest status.** Threads about white pages, failed uploads and missing documents up to November 2026 [5][6][7]; users say the status page showed nothing at first [5]. *Do better:* self-hosting, offline-safe entry, automatic status from real checks.
4. **Slow programs after updates.** Long start times after service releases, slow opening of clients, slow payment module [8][9][10]. *Do better:* time budgets in tests (open a client in under a second), updates without downtime.
5. **Hard-to-reach support.** The phone hotline ended on 1 Jan 2025; users miss direct help [11]; reviews complain about the AI hotline and paid support appointments [12]. *Do better:* open issue tracker, community forum, paid support with a named person.
6. **Rights and login are complicated.** Two rights systems that do not know each other [13][14], new SmartLogins appear with delay [15], only DATEV can change the stored mail address (older post) [16]. *Do better:* one rights model, invitation by link, passkeys, self-service.
7. **Old and clumsy user interface.** Reviews call it old-fashioned and slow to learn [17][18]; others say it becomes routine with daily use [19]. *Do better:* one web interface, full keyboard control for bookkeepers, simple view for clients.
8. **Payroll tools do not talk to each other.** No automatic sync between LODAS and personnel data online [20]; cost centres and notifications missing in DATEV Personal [21]; fear that DATEV Lohn starts with gaps [22]. *Do better:* one employee record for entry, payroll and self-service.
9. **Dependence on the tax adviser and lock-in.** Clients usually get access only through the firm [19]; not all data can be exported when changing the firm [23]; an audit export is not a full archive [24]. *Do better:* full export in open formats at any time by the client himself, transfer of a client between firms with one consent.
10. **Forced dates.** EÜR annexes only in the cloud from tax year 2026 [25]; no firm timetable for the accounting successor [26]. *Do better:* public roadmap, long overlap.
11. **Quality manual that nobody uses.** One firm found ProCheck impractical [27]. *Do better:* checklists inside the task, not in a separate program.

What users praise, and what we must match: legal correctness, the link between firm and client, employee self-service, and that everybody in the profession knows the workflow [17][18].

## Sources

Complaints:
- [1] https://www.datev-community.de/t5/Office-Management/Preiserh%C3%B6hung-MyDATEV-Kanzlei-zum-01-01-2026-um-43/td-p/541681
- [2] https://www.datev-community.de/t5/Unternehmen-online/neue-Preise-Speichervolumen-ab-2027-bzw-2028/td-p/584677
- [3] https://www.mysoftware.de/buchhaltung-finanzen/datev-cloud-wechsel/
- [4] https://www.datev-community.de/t5/Unternehmen-online/Neue-Version-Belege-online-mit-massiver-Leistungsk%C3%BCrzung-und/td-p/550761
- [5] https://www.datev-community.de/t5/Unternehmen-online/St%C3%B6rungsverdacht-27-11-2026/m-p/587488
- [6] https://www.datev-community.de/t5/Unternehmen-online/Unternehmen-Online-St%C3%B6rung/m-p/584206
- [7] https://www.datev-community.de/t5/Unternehmen-online/Datev-Unternehmen-online-St%C3%B6rung-in-der-Beleganzeige-erneut/td-p/502995
- [8] https://www.datev-community.de/t5/Technisches-zu-Software/Performanceprobleme-nach-Service-Release-vom-30-09-21/td-p/249350
- [9] https://www.datev-community.de/t5/Technisches-zu-Software/Verschlechterung-der-Performance/td-p/399660
- [10] https://www.datev-community.de/t5/Betriebliches-Rechnungswesen/Zahlungsverkehr-on-premise-nach-Upate-extrem-langsam-ZV-Auftr%C3%A4ge/td-p/506882
- [11] https://www.datev-community.de/t5/Installation-DATEV-Programme/Erfahrung-mit-der-Unterst%C3%BCtzung-durch-Datev/td-p/468481
- [12] https://de.trustpilot.com/review/datev.de?page=3
- [13] https://www.datev.de/web/de/berufsgruppenuebergreifend/service-und-support/terminservice/datev-benutzerverwaltung-und-datev-rechteverwaltung
- [14] https://www.datev-community.de/t5/Rechteverwaltung/Rechterverwaltung-Datev/m-p/430775
- [15] https://www.datev-community.de/t5/Technisches-zu-Software/St%C3%B6rungsverdacht-SmartLogin-Administration-Rechteverwaltung/td-p/495144
- [16] https://datev-community.de/t5/Ideen-zu-Meine-Steuern/%C3%84nderungen-der-Daten-f%C3%BCr-Smartlogin/idi-p/158342
- [17] https://at.trustpilot.com/review/datev.de?page=2
- [18] https://www.campixx.de/tool/buchhaltung/datev/ and https://omr.com/en/reviews/product/datev
- [19] https://e-rechnung-ratgeber.de/datev-software-test/ and https://www.omt.de/online-marketing-tools/datev/
- [20] https://datev-community.de/t5/Personalwirtschaft/Synchronisation-Personaldaten-Online-LODAS/m-p/446098
- [21] https://www.datev-community.de/t5/Personalwirtschaft/DATEV-Personal-Funktionsvergleich-mit-LODAS-Lohn-und-Gehalt/td-p/501879
- [22] https://www.datev-community.de/t5/Personalwirtschaft/DATEV-Lohn-Bitte-keine-Wiederholung-von-LODAS-Fehlern/td-p/577997
- [23] https://steuerberater-atlas.de/datev-datenuebergabe-beim-steuerberaterwechsel-erklaert/
- [24] https://www.datev-community.de/t5/Betriebliches-Rechnungswesen/Datensicherung-Steuerberaterwechsel/m-p/540295 ; background: https://fibu-magazin.de/wem-gehoert-eigentlich-die-digitale-buchhaltung-warum-datenportabilitaet-zum-neuen-kanzleirisiko-wird/
- [25] https://www.datev.de/web/de/berufsgruppenuebergreifend/service-und-support/umstellungen/auf-datev-euer-steuern
- [26] https://www.datev.de/web/de/berufsgruppenuebergreifend/nachrichten/themen-im-fokus/der-weg-in-die-cloud/die-wichtigsten-antworten-zum-umzug-in-die-cloud
- [27] https://www.datev-community.de/t5/Office-Management/ProCheck-Tipps-und-Tricks/m-p/449649

Products (seen only as search results, base https://www.datev.de/web/de/): accounting shop/95000, shop/24098, shop/24099; assets shop/99290; annual accounts shop/40684, 40696, 41589, 41319, 77342; order processing shop/96000, 95500, 98000; cost accounting shop/94400; income tax shop/41973, 50013; corporation tax shop/41052; trade tax shop/40919; inheritance tax shop/40499, 41620; prepayments shop/68070; payroll shop/41996, 41877, 41845; firm organisation shop/61400, 96366, 96390; Kanzleimanagement shop/66009; MyDATEV Kanzlei shop/66021; DMS shop/90366; ProCheck shop/96110, 96140, 96324; advice shop/41435; Copilot shop/90431; LEXinform plus shop/65718; lawyers shop/48611; municipalities shop/98676; cash archive shop/97337.

Other: https://steuerberater-tabak.com/datev-unternehmen-online/ (new Unternehmen online) · https://developer.datev.de/datev/platform/en/dtvf (DATEV-Format) · https://nordflux.de/en/insights/datev-e-rechnungsplattform-kosten (e-invoice prices) · https://www.n2f.com/blog/de/ende-reisekostenlosung-datev/ and https://www.circula.com/en/blog/circula-wins-datev-the-software-powerhouse-in-the-tax-consulting-market-as-a-strategic-partner (travel expenses) · https://www.iww.de/kp/kanzleifuehrung/digitalisierung-auch-andere-software-anbieter-sollen-eine-vollmachtsdatenbank-anbieten-duerfen-n125665 (power-of-attorney database) · https://www.elster.de/eportal/infoseite/entwickler (ERiC, manufacturer ID) · https://forum.elster.de/anwenderforum/forum/elster-programme/elster-in-kommerzieller-steuersoftware/469313-hersteller-id-antrag-wer-ist-zust%C3%A4ndig (waiting time) · https://www.informationsportal.de/wp-content/uploads/document__23272__GG-DEUEV-22-082024.pdf and https://www.tk.de/firmenkunden/versicherung/meldeverfahren-faq/maschinelle-datenuebermittlung/entgeltabrechnungsprogramme-pruefen-2030474 (ITSG system test) · https://milia.io/blog/datev-cloud-umstieg-pflicht-oder-strategie and https://ittax.de/datev-cloud-umstieg (cloud timetable, third party)
