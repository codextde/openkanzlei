# Coverage, part 2: sections 6 to 16 and the complaints

Checked on 31 December 2026 against `docs/research/feature-inventory.md`, by reading the code and trying pages with demo data. Three separate checks then tried about 230 rows with their own numbers.

- **done**: the whole job can be done on a page of the program and is saved.
- **partial**: something named in the row is missing. The last column says what.
- **missing**: there is no page for it.
- **outside**: only possible with an approval, a contract or closed software of a third party. The last column says what the program offers instead.

Routes that start with `/m/:id` belong to one client, all others to the firm.

| Section | done | partial | missing | outside | Rows |
|---|---|---|---|---|---|
| 6.1 Documents and bank | 10 | 0 | 0 | 0 | 10 |
| 6.2 E-invoice | 2 | 0 | 0 | 2 | 4 |
| 6.3 Cash | 1 | 0 | 0 | 3 | 4 |
| 7 Working with clients | 8 | 0 | 0 | 1 | 9 |
| 8 Running the firm | 16 | 0 | 0 | 1 | 17 |
| 9 Documents | 8 | 0 | 0 | 0 | 8 |
| 10 Advice | 9 | 0 | 0 | 0 | 9 |
| 11 Digital data analysis | 6 | 0 | 0 | 0 | 6 |
| 12 AI | 6 | 0 | 0 | 1 | 7 |
| 13 Lawyers | 8 | 0 | 0 | 2 | 10 |
| 14 Public sector | 7 | 0 | 0 | 0 | 7 |
| 15 Users and rights | 7 | 0 | 0 | 0 | 7 |
| 16 Interfaces | 6 | 0 | 0 | 3 | 9 |
| **Together** | **94** | **0** | **0** | **13** | **107** |

The 11 complaints are counted apart: all done.

## 6. DATEV Unternehmen online, e-invoicing, cash

### 6.1 Documents and bank

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Upload | done | Belege `/m/:id/belege`; mailbox per client in the same page | Nothing essential. Files come by drag and drop, phone camera in the browser (also without a connection), e-mail, ZIP or API. There is no app in the stores; scanners send by e-mail. |
| Sort and search | done | Dokumente `/m/:id/dokumente`, Belege `/m/:id/belege`, Dokumente der Kanzlei `/dokumente` (tab Eigene Arten) | Nothing essential. Own document types with own fields, folders, keywords, filters by field. |
| Keep originals | done | Dokumente `/m/:id/dokumente` (tab Verlauf), Verfahrensdokumentation `/m/:id/verfahrensdoku` | – |
| Edit document data | done | Belege `/m/:id/belege` (menu, Mitarbeit des Mandanten); for the client the same page and `/m/:id/belege/:id` | Three depths per client: upload only, basic data (type, partner, number, dates, amount, payment), or basic data and posting proposal. What the client changes stands as a hint at the document; only the firm posts. |
| Questions on documents | done | Belege, card "Fragen und Antworten"; Fehlende Belege `/m/:id/fehlende-belege` | A file the client answers with is read like every receipt, lands in the inbox and links itself to the bank line or entry it was asked for; the request then closes |
| Bank | done | Bank `/m/:id/bank`, Zahlungen `/m/:id/zahlungen`, Bankkonten `/m/:id/bankkonten` | Nothing essential. Exchange differences, accounts in other currencies, trust accounts, returned debits and an archive import are there. Automatic statements need an EBICS contract with the bank, file import works without. The client pays under Zahlungen, not from the document itself. |
| Invoice approval | done | Rechnungsfreigabe `/m/:id/rechnungsfreigabe`; Vertretung also in `/dokumente?bereich=umlaeufe&ansicht=vertretung` | Levels by amount, four eyes, reminders, history and substitutes with dates. The history names both the substitute and the person replaced. |
| Order processing online | done | Rechnungen `/m/:id/rechnungen`, Angebote und Aufträge `/m/:id/auftrag/angebote`, Wiederkehrende Rechnungen `/m/:id/auftrag/abos` | – |
| Reports for the client | done | Übersicht `/m/:id`, BWA `/m/:id/bwa`, Summen und Salden `/m/:id/susa`, Offene Posten `/m/:id/op`, Lohnauswertungen `/m/:id/lohn-auswertungen`, Berichte `/m/:id/berichte` | – |
| Cost and storage control | done | Systemstatus `/verwaltung/status`, Datenschutz `/verwaltung/datenschutz` (size per client) | – |

### 6.2 E-invoice

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Receive | outside | Belege `/m/:id/belege` | Works by e-mail and upload. Needs a third party: receiving over Peppol or TRAFFIQX takes a certified access point. |
| Validate and show | done | Belege `/m/:id/belege/:id`, Rechnungsdaten | Readable view, checks of sums and of § 14 UStG, and the report of the EN 16931 and XRechnung rules with rule number, for UBL, CII and ZUGFeRD. The rules are our own port, not the official Schematron. |
| Write and send | done | Rechnungen `/m/:id/rechnungen` | Nothing essential. ZUGFeRD and XRechnung (CII) go out by e-mail. Sending over Peppol needs an access point. |
| VAT reporting | outside | – | The state has not fixed the rules yet. The program already keeps every invoice as structured data. |

### 6.3 Cash

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Cash book | done | Kasse `/m/:id/kasse` | Nothing essential. Payments above 10,000 euro from 10 July 2027 (Art. 80 VO (EU) 2024/1624) are named when typed, booked or read in, parts of one invoice together, and one closing entry makes the costs non-deductible (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Refunds, credit notes and discount are taken off. Payments that share no invoice, receipt number or document are not recognised as linked. The duty to use a till (§ 146b AO) is checked from the books of 2026 on, per client and for the firm in Auswertungen aller Mandanten `/auswertungen`, tab Kassenpflicht, with day, known tills, release and CSV. Turnover counts when paid for clients taxed that way, otherwise when booked. If only exempt cash sales lead over the limit, it says so instead of naming a duty. |
| Cash archive | outside | Kasse `/m/:id/kasse`, tab Kassenarchiv | Reads DSFinV-K 2.0 to 3.0.1 with every receipt, DFKA taxonomy (JSON) and the TAR export of a TSE, keeps the original ten years, checks every signature, counters and transactions, and compares the TSE with the receipts. The certificate chain is followed to the root: roots of the makers that publish them are built in, another one is added by the firm from the maker's page with its fingerprint. Revocation is checked on a click with the list named in the certificate, or with a file. Closings can be booked. DSFinV-K 3.0.1 is tested with the official examples of the Ministry; no export of a real till or TSE was available. The DFKA schema and its examples are only sent after signing terms of use; the reader follows the official mapping table (DSFinV-K annex G). Not read: delta lists and lists that are only offered over LDAP. Needs a third party: direct interfaces of the till makers |
| Till report § 146a AO | outside | Kasse `/m/:id/kasse`, tab Kassensysteme | The program keeps the register with every field of the form, watches the dates, names what the form would refuse (TSE serial number, certificate, missing fields) and prints the notice per place in the order of the form: first report, change, out of use. No XML file for the upload in Mein ELSTER: its schema (`Aufzeichnung146a`) is only in the ELSTER developer area, after registration and under a licence that forbids passing it on. Sending needs the same licence. |
| Till itself | outside | – | A till needs a certified security device. The program reads the closings of other tills. |

## 7. Working with clients

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Messages, tasks, documents | done | Nachrichten `/m/:id/nachrichten`, Fragen und Unterlagen `/m/:id/anfragen`, Dokumente austauschen `/m/:id/austausch` | – |
| Meine Steuern | done | Meine Steuern `/m/:id/meine-steuern` (client view); Steuererklärungen `/m/:id/steuern/:id`, tab Unterlagen; Offene Fragen `/m/:id/anfragen` | Nothing essential. The client starts a tax year, photographs receipts for each point during the year, sees what is missing and tells the firm when all is there; read access to taxes is enough, the calculation stays with the firm, which takes the amounts over. The firm can switch it off per client; it is on for private persons. Amounts are read from the receipt when it has text, otherwise typed. |
| Reports back to client | done | Dokumente `/m/:id/austausch`, Steuererklärungen `/m/:id/steuern`, Bescheide `/m/:id/bescheide`, Berichte `/m/:id/berichte` | – |
| Approval | done | Freigaben `/m/:id/freigaben` | – |
| Signature | outside | Freigaben `/m/:id/freigaben` | Qualified signatures need a trust service provider. The program offers release with password or second factor and a proof as PDF, or records a signature on paper. |
| App | done | All pages in the phone browser, as app on the home screen; Mein Zugang `/ich/zugang`, card Dieses Gerät; Belege `/m/:id/belege` | Nothing essential. Notices ring on the phone with a neutral text (needs https; on iPhones only after adding the app to the home screen). Receipts photographed without a connection wait on the device and go out later. Everything else needs a connection. There is no app in the stores. |
| Appointments, video | done | Termine `/termine` and `/m/:id/termine` | Nothing essential. The firm offers times, the client books, moves and cancels in the portal; both sides get an e-mail with a calendar entry (ICS), a reminder the day before and the calendar feed. No own video: the firm enters the link of its video program. The own calendars of the staff are not read, so the firm must offer only times that are free. |
| Client onboarding | done | Mandanten `/mandanten`, tab Aufnahme; form for the client `/aufnahme` (by link, without a login); Mandant anlegen `/mandanten/neu`; procedure "Neuer Mandant" in Aufgaben `/aufgaben` | Nothing essential. The client enters master data, bank, people and business figures and uploads papers and ID copies; the firm checks and takes over field by field, and gets a sheet for the questionnaire of the tax office. Needs a third party: identity check by video or eID. The questionnaire is not sent to the tax office. |
| Checklists for receipts | done | Steuererklärungen `/m/:id/steuern/:id`, tab Unterlagen | – |

## 8. Running the firm

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Central master data | done | Mandanten `/mandanten`, Stammdaten `/m/:id/stammdaten` | – |
| Orders | done | Aufträge `/auftraege`, tabs Aufträge and Arten und Jahresübernahme | Nothing essential. Sub-orders, own order types with steps, planned hours and fee rules, and the yearly renewal runs by itself in the month the firm sets. |
| Quotes and engagement letters | done | Aufträge `/auftraege`, tab Angebote; Mandanten `/mandanten`, client sheet, tab Verträge | Nothing essential. Offers with StBVV fees, hours or flat fees as PDF, sent by post, e-mail or portal; after the answer they become orders. Engagement letter, general terms, limit of liability (§ 67a StBerG), fee agreement and power of attorney are texts of our own that the firm should check once. Signed on paper or confirmed in the portal in text form; there is no qualified electronic signature. |
| Time recording | done | Zeiten `/zeiten` | – |
| Fees | done | Honorare `/honorare`; RVG in Akten `/akten/:id` | Nothing essential. StBVV in the version that counts on the day of the order (from July 2020), hours, flat fees, advances, proposals. Proposals follow the kind of income of the tax returns: § 39 for farms with hectares and turnover, § 26 or § 27 where they fit, no trade tax return without liability. Expenses have their own tab and can be changed until they are on an invoice. |
| E-invoice of the firm | done | Honorare `/honorare` | – |
| Firm open items | done | Honorare `/honorare` (dunning, direct debit) | – |
| Capacity planning | done | Zeiten `/zeiten`, tab Kapazität | – |
| Firm controlling | done | Kennzahlen der Kanzlei `/auswertung` | Nothing essential. The tab Frühwarnung lists hours over plan, work not billed, overdue invoices, deadlines at risk and thin margins, with limits of the firm, and tells the management in the morning what is new. |
| Post book | done | Post `/post` | – |
| Deadlines | done | Fristen `/fristen` | Nothing essential. Every person can subscribe to the deadlines in Outlook or another calendar with a secret link. |
| Assessments | outside | Bescheide `/m/:id/bescheide`, Übermittlungen `/m/:id/uebermittlungen` (VAT, wage tax), Post `/post` | Register, reading of the PDF line by line (income, corporation, trade, VAT and wage tax, notices of towns), comparison, objection and deadline work. Needs a third party: the electronic assessment comes only through ELSTER, so the file is uploaded by hand. |
| CRM | done | Mandanten `/mandanten`, tabs Notizen and Rundschreiben; client sheet, tab Verlauf | Notes with follow-ups, one history per client, mailings by e-mail to a filtered list. News go only to people who agreed, with a link to unsubscribe and a log. Needs the mail server of the firm. Everybody can connect their own mailbox (IMAP): mail from and to clients and contacts then stands in the history and is stored with the client, the rest is not kept; single mails and addresses can be hidden, and each person switches it on and off. No sign-in to Microsoft 365, which takes no passwords. |
| Staff | done | Zeiten `/zeiten`, tabs Team, Kapazität and Abwesenheit | Nothing essential. Qualifications with expiry, training hours against a goal, home office days, and all of it counts in the capacity planning. |
| QM handbook | done | Aufgaben `/aufgaben`, tabs Handbuch and Nachschau | Nothing essential. Chapters with versions, approval and reading confirmation, ten procedures with steps and proof per client, and the yearly inspection with findings and measures. |
| Money laundering act | done | Mandanten `/mandanten`, tab Geldwäsche; client sheet, tab Geldwäsche | Nothing essential. Risk analysis of the firm with versions, approval and yearly review, internal safeguards, training record, register of suspicions that only the person in charge can read, and the check of each client. Reports to the FIU (goAML) and the look into the transparency register are done by hand on their pages. |
| Practice transfer | done | Datenschutz `/verwaltung/datenschutz` (Datenauszug, tabs Einlesen and Zusammenführen), Umzug `/m/:id/umzug` | Nothing essential. The full export of a client can be read into another installation of the same version, with a preview, and so can the export the client makes itself, which holds only what is its own; locked entries keep their hashes and are checked. People, rights, logins, the old firm's fees, times and trust money and group accounts stay behind. The chain of client approvals can only be recomputed in the old installation. Two clients can be merged as long as nothing is locked, filed or closed at the one that is dissolved. |

## 9. Documents

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| File by client, year, order | done | Dokumente `/m/:id/dokumente`; from the order: Aufträge `/auftraege`, button Dokumente dazu | Folders, years, keywords, own types and the link to an order. Outlook messages (.msg) and .eml are opened: text searchable, attachments become documents. |
| Inbox basket | done | Post `/post`, tab Eingang | – |
| Full-text search | done | Dokumente der Kanzlei `/dokumente`, Dokumente `/m/:id/dokumente` | Over one client or over all clients the user may see, with the place found. The quick search leads there. Limited documents are found only by those who may open them. |
| Workflow | done | Dokumente der Kanzlei `/dokumente?bereich=umlaeufe`; sheet of a document, tab Umlauf; Rechnungsfreigabe | Stages with persons or groups, task or sign-off, deadline, reminder, substitute and history, per type and client, started by hand or by itself. The sign-off is a record with name, time and checksum of the version, not a qualified signature. |
| Versions, audit-proof storage | done | Dokumente, sheet of a document | Versions with a note, check-out lock, finalised versions that the database refuses to change, history and checksums. Files are edited in the own program: download, edit, upload as new version. |
| Templates and letters | done | Post `/post`, tab Vorlagen; Briefe `/m/:id/briefe` | – |
| Retention | done | Dokumente der Kanzlei `/dokumente?bereich=aufbewahrung`, Datenschutz `/verwaltung/datenschutz` | Yearly list, check, release by a second person, deletion log as CSV, legal hold for single documents also in the bin. 8, 10 and 6 years after § 147 AO, 10 years for vouchers of banks and insurers. Backups keep deleted files until the backup itself expires. |
| Rights per document | done | Sheet of a document, menu Zugriff; groups in `/dokumente?bereich=zugriff` | Limited to named people or groups of the firm and the client; holds in lists, search, preview, client export and assistant. Limited documents are left out of the data export for auditors, with a note. |

## 10. Advice to companies and families

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Key figures | done | Kennzahlen `/m/:id/kennzahlen`, BWA `/m/:id/bwa`, Kapitalfluss `/m/:id/kapitalfluss` | – |
| Planning | done | Planung `/m/:id/planung`, Liquidität `/m/:id/liquiditaet` | – |
| Legal form comparison | done | Rechtsformvergleich `/m/:id/rechtsform` | – |
| Company valuation | done | Unternehmenswert `/m/:id/bewertung` | Nothing essential. Base rate and risk premium are given, the beta must be typed in. |
| Succession | done | Schenkung und Erbe `/m/:id/nachfolge` | – |
| Wealth overview | done | Privatvermögen `/m/:id/vermoegen` | – |
| Financing | done | Finanzierung `/m/:id/finanzierung`, tab Förderung | Nothing essential. Subsidies are a list the firm keeps itself (programme, link, conditions, deadline, day of the last look), compared with industry, size, region and age of each client; the search itself stays in the Förderdatenbank des Bundes, which has no interface. |
| Crisis check | done | Finanzierung `/m/:id/finanzierung`, tab Krisencheck | – Liquidity status and three weeks (§ 17 InsO), 13 weeks, 24 months (§ 18 InsO), over-indebtedness (§ 19 InsO), notice under § 102 StaRUG as a letter with log. |
| Annual talk | done | Berichte `/m/:id/berichte`, tab Jahresgespräch; Planung `/m/:id/planung` | – |

## 11. Digital data analysis

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Import | done | Import und Export `/m/:id/datev`, tab Einlesen; Datenanalyse `/m/:id/analyse`; Kasse, tab Kassenarchiv (DSFinV-K) | Audit data sets with an index.xml, DATEV-Format and CSV can be booked or only analysed ("Nur auswerten"). At most 60 MB per upload. |
| Standard tests | done | Datenanalyse `/m/:id/analyse` | – |
| Till tests | done | Datenanalyse `/m/:id/analyse`, tab Kasse | Voids, gaps in numbering, times, zero receipts, discounts, cash count differences and the TSE, from the single receipts in the till archive. |
| Pre-audit check | done | Datenanalyse `/m/:id/analyse`, Betriebsprüfung `/m/:id/betriebspruefung` | – |
| Samples | done | Abschlussprüfung `/m/:id/pruefung`, tab Stichproben | Random, monetary unit and layered samples. |
| Report | done | Datenanalyse, button Bericht | – |

## 12. AI

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| DATEV Copilot (chat) | done | Fragen `/m/:id/fragen`, set-up in KI `/verwaltung/ki` | Nothing essential. Off until the firm enters an own provider or a local model; the contract under § 203 StGB is the firm's job. |
| LEXchat | outside | Gesetze und Urteile `/gesetze`, Fragen `/m/:id/fragen` | Federal laws from gesetze-im-internet.de, asked for changes once a week; when a text changes the old one stays with its dates, any day can be opened, two versions are compared word by word. A quotation with a year (§ 19 UStG 2024) and the chat use the version of that year and say so when the firm has none. State law, decrees and letters come by file (PDF, DOCX, HTML, text) or by a link the server fetches where robots.txt allows it; "BMF v. 15.10.2024, Rz. 12" and "Abschn. 15.2a UStAE" open the place, the chat reads and links them. New BMF letters appear as notices from the ministry's list once switched on (its feeds are closed to programs). A watch list reports changes and names the clients whose notes and letters quote the place. State law: the official portal of each of the 16 states with its link, and an upload of many laws at once (files or a ZIP) that names each law before it is kept. Decisions: hundreds of files at once, also ZIPs inside a ZIP, recognised by court and file number and linked with the paragraphs and decisions they quote. The firm's own commentary: notes on a paragraph, margin number or decision with author, date and versions, for the firm or one site, also from a file; the chat quotes them as the firm's opinion. Works the firm has licensed are kept as their own collection (PDF, DOCX, HTML, EPUB, text) with publisher and edition; the chat reads them only when the firm allows it for that work, at most eight passages per question, and cites page or margin number. Needs a third party: the licence for commentaries and journals. Also open: versions from before the first copy, which nobody publishes in a form programs may read, so the firm adds them from a file; laws of states and full texts of decisions are downloaded by a person, because most portals and rechtsprechung-im-internet.de forbid programs. Tables and pictures of a PDF become plain text. |
| KI-Werkstatt | done | Fragen `/m/:id/fragen`, KI `/verwaltung/ki` | The firm writes own assistants with a task and the figures they may read, tries them on a client and shares them with colleagues. Needs a model of the firm's choice, in its own network or at a provider. |
| Objection generator | done | Bescheide `/m/:id/bescheide/:id`, Briefe `/m/:id/briefe` | – |
| Service assistant | done | Hilfe `/hilfe` | A handbook with a chapter for every page and a search. With a model set up, questions on the use of the program are answered from the handbook, with a link to the chapter. |
| Booking and receipt AI | done | Belege `/m/:id/belege`, Bank `/m/:id/bank` | – |
| Law firm AI | done | Akte `/akten/:id` | Summaries, chronologies and drafts from the documents of a file, only for people with access to it. Needs a model of the firm's choice. |

## 13. Lawyers

These pages appear after switching on Rechtsberatung `/verwaltung/rechtsberatung`.

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| File management | done | Akten `/akten`, `/akten/:id` | – |
| Deadlines and appointments | done | Termine und Fristen `/gerichtstermine`, Akten `/akten/:id`, tab Fristen und Termine; Fristen `/fristen` | – Pre-deadlines, control by a second person, and a calendar feed (ICS) for Outlook, Apple and Google with court dates and deadlines. |
| beA | outside | Akten `/akten/:id`, tab Dokumente und Schreiben | The interface needs the approval of the BRAK, so sending and answering an eEB stay in beA. The program prepares the message as a folder: numbered PDFs and `xjustiz_nachricht.xml` with court, parties, file number and document list, in XJustiz 3.6.2 or 4.0.0 by date, checked against the official schemas. Each PDF is checked against the ERVV and the 2nd ERVB (size, number, name, password, searchable text). Exported messages (ZIP) are read into the file: sender, file number, documents, a request for an eEB, and a proposed deadline a person confirms. Not tried with a real beA or a court. |
| RVG invoice | done | Akten `/akten/:id`, tab Gebühren und Zeiten; Gebühren und Risiko `/kostenrisiko` | Nothing essential. Fees by value and frame fees in euros (VV parts 2, 4, 5, 6), credit of the Geschäftsgebühr and of the Mahnverfahren, cap for parts of the claim (§ 15 Abs. 3 RVG), payment agreements (§ 31b RVG), labour court fees, expenses, invoices, application for cost assessment against the other side (§§ 103 ff. ZPO) and the own client (§ 11 RVG) with interest. |
| File account | done | Akten `/akten/:id`, tab Aktenkonto; Fremdgeld `/fremdgeld` | – Invoices, advances, payments, expenses paid by the firm and third-party money per file with balance. |
| Claims account | done | Akten `/akten/:id`, Forderungen `/forderungen` | – |
| Court order for payment | outside | Akten `/akten/:id`, tab Forderungen, Mahnbescheid beantragen | Data sheets for online-mahnantrag.de (order and enforcement notice) on what is still owed: value, court and lawyer fees follow the rest after payments, VAT follows the client's right to input tax, which can be set per file. With the deadline of § 701 ZPO. A person types the sheet into the court's form. The EDA file asks for the same amounts, follows the published record description 4.0 and needs a code from the court. The courts' printed example application and example receipt come out and are read the same, record by record. Not tested with a court; other claims of the applicant such as postage are in no printed example. A GmbH & Co. KG and the catalogue numbers 38, 70 and 95 are refused with the reason and go through the online form. |
| Enforcement | done | Akten `/akten/:id`, tab Forderungen, Beitreiben | – Order to the bailiff, attachment (application and draft order) and statement of claims on the official forms of the ZVFV (version from 1 October 2026), costs on the claim, instalments, attachable wages. The fee for a disclosure of assets that waits for the seizure to fail (§ 807 ZPO), and the one for information from third parties, goes onto the claim once with one click when it arises. Fees and expenses of the bailiff by the schedule to the GvKostG (since 1 June 2025) for service, settlement, seizure, disclosure and eviction, as an estimate and to enter the real bill, also as money the firm laid out. Orders given before 1 June 2025 are not estimated. |
| Firm accounting | done | Own firm as a client: Einnahmenüberschuss `/m/:id/euer`, Umsatzsteuer; Fremdgeld `/fremdgeld` | – The trust account is posted to the firm's own books and compared with bank statement and files on any day. |
| Dictation, text blocks | done | Akten `/akten/:id`, tab Dokumente und Schreiben | – Own text blocks with figures of the file; dictation in the browser, kept with the file, with a task for the office. A model writes it down only when the firm has set up one that takes sound. |

## 14. Public sector

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Municipal double-entry books | done | Gemeinde `/m/:id/kommunal`, Haushalt `/m/:id/haushalt`, Jahresrechnung `/m/:id/jahresrechnung`, Gesamtabschluss `/m/:id/gesamtabschluss`; only for clients with the legal form municipality | Ten states, chosen from the client's address and changeable until the first posting: North Rhine-Westphalia, Baden-Württemberg, Bavaria, Brandenburg, Hesse, Lower Saxony, Mecklenburg-Vorpommern, Rhineland-Palatinate, Saxony, Saxony-Anhalt. For each: chart and product frame from the official documents, plan and statute with the state's wording, result, finance and balance sheet, use of the result, opening, closing. Per state the page names what is missing: Hesse has only the books, budget and statements (no notice text, reminder fee, interest rule or deadlines of §§ 97, 112 HGO, because the state law portal does not allow automated access); Mecklenburg-Vorpommern, Rhineland-Palatinate and Saxony-Anhalt come from the ministries without notice text, reminder fee, interest on local levies and calculation period; Bavaria and Lower Saxony need their own notice text. Accounts have four digits, sub-accounts of a state with five are left out. Not shipped: Schleswig-Holstein, Thuringia, Saarland and the city states, because their portals refuse programs. A municipality there, or one that wants its own version of a shipped state, loads chart, product frame, statement forms and rules from an Excel or CSV file (template to download, layout in the handbook; the account list of the old program is enough for the chart). The program checks that every account has a place in the result, finance and balance sheet, asks for each part taken from the template to be compared, and then plans, books and closes with it as with a shipped state; deadlines, wording and fees are typed in on the same page. Group accounts: list of bodies with share, influence and tier (full, at equity, at cost, also held through another body), duty and exemption by the rule of each state, HGB positions mapped to the municipal ones, adjustments to common valuation, capital consolidation at the first date with goodwill or negative difference, debts, income and expense, interim profits, minority shares, carried forward every year, group result, balance sheet, cash flow (DRS 21), equity, notes and report, and the report on holdings (Beteiligungsbericht). A body that is consolidated needs its books, or at equity its yearly figures, under a client of the firm. The group rules of Baden-Württemberg, Hesse, Lower Saxony, Rhineland-Palatinate, Saxony-Anhalt and Mecklenburg-Vorpommern were read in private collections of laws, the page says so. No cameral books, no certificate of a state. |
| Budget control | done | Haushalt `/m/:id/haushalt` (tabs Verfügbare Mittel, Vormerkungen und Aufträge, Änderungen) | Nothing essential. Every posting is checked against the budget; reservations, orders, commitment authorisations, budgets that cover each other, transfers, carry-over, locks and supplements. A second person approves changes to the budget. |
| Assessment of municipal levies | done | Veranlagung `/m/:id/abgaben` | Nothing essential; outside North Rhine-Westphalia, Baden-Württemberg, Brandenburg and Saxony the municipality types in its own text on legal remedies first. Property tax A, B and C, trade tax with prepayments and interest, dog tax, water, waste and other fees, yearly run, change notices, PDF. Amounts set by the tax office are typed in; the electronic way needs ELSTER. Letters are printed, not sent. |
| Municipal cash office | done | Gemeindekasse `/m/:id/gemeindekasse` | Orders with four eyes, bank statement, payment runs (SEPA file), open items, daily closing, reminders with the fee of the state (outside North Rhine-Westphalia, Baden-Württemberg, Brandenburg and Lower Saxony the municipality sets it) and late payment penalties, deferral, write-off and waiver. Enforcement: attachment and collection orders against bank, employer or others with the notice to the debtor, service, answer and release; orders for the officer with route list, result, record and cash; instalments; requests from and to other authorities typed in or as CSV, with money of others kept apart. Seized goods with value, seal and minimum bid, written order and public notice, auction on site, online or private sale, fee, settlement, surplus and release. Asset disclosure (Vermögensauskunft) with summons, two-year block, appointment, record, or the order to the bailiff (small municipalities in Bavaria), then the order to enter the debtor in the list of debtors with its waiting period. Request for a compulsory mortgage over 750 euros, split over several plots, conditional for public charges, answer of the land registry and consent to delete it. Arrest order or application to the court, whichever the state knows, with the sum that stops it, service, seizure or mortgage within a month, and the way back into ordinary enforcement with the old rank. Application for forced sale and receivership of land, joining a running case and registration of public charges, each claim with its class under § 10 ZVG, updates for the hearing, withdrawal. List of assets and entry order as the XJustiz message for the central enforcement court (checked against the schemas 3.6.2 and 4.0.0), and its answer read back. Service of any letter by deed, registered mail, hand, receipt, abroad or public notice with the form for it, the day it counts and the scan of the proof. Law and fees of North Rhine-Westphalia, Brandenburg, Lower Saxony and Baden-Württemberg (law as of 2017, fees as of 2013) are in the program, for Saxony without travel money, for Bavaria without fees; in Hesse, Mecklenburg-Vorpommern, Rhineland-Palatinate and Saxony-Anhalt the municipality types in the law of each measure and the amounts, and the program uses the waiting periods of the federal tax code (AO); for the arrest also in Bavaria. Only with a contract or registration of the municipality: sending the file to the court (EGVP or beBPo) and electronic service (De-Mail, BundID, eBO); the program writes the file and keeps the proof. Requests between authorities go as CSV. The forms of the post for service by deed are not printed. |
| Municipality as taxpayer | done | Gemeinde `/m/:id/kommunal` (tabs Betriebe und Steuern, Umsatzsteuer), Umsatzsteuer `/m/:id/umsatzsteuer`, Umsatzsteuererklärung `/m/:id/ust-erklaerung`; the business as a client of its own with Steuererklärungen `/m/:id/steuern` and E-Bilanz `/m/:id/e-bilanz` | Nothing essential. With an own chart the VAT accounts are typed in there. Each activity is judged by § 4 KStG and § 2b UStG on the booked income accounts, income nobody has judged is listed, the old law can be kept until the end of 2026. One VAT return for the municipality and all its businesses (§ 2 UStG): orders and levies split off the tax, input tax by a key per product (§ 15 Abs. 4 UStG) with the final share in the annual return and the correction of § 15a UStG, advance and annual returns through the VAT module, settlement and payment by order, tax lines in the finance statement. A business gets its own books, with a balance sheet or on a cash basis: monthly sums of its products come over by an account table the user fills in, again and again without doubling; corporation tax with the allowance of § 24 KStG, trade tax and E-Bilanz follow from the existing modules. Withholding tax on the profit that leaves a business (§ 20 Abs. 1 Nr. 10 Buchst. b EStG) with reserves, limits, contribution account and deadline; the figures are an entry aid for the ELSTER form, the program does not send that return. Permanent losses are judged by the reasons of § 8 Abs. 7 KStG and proposed as a hidden distribution where none applies. The municipality itself has no E-Bilanz, no trade tax return and no fee for one. |
| Assets, cost accounting, payroll with public rules | done | Vermögen und Gebühren `/m/:id/gemeindevermoegen`, Kostenstellen `/m/:id/kostenstellen`, Lohnabrechnung `/m/:id/lohn`, Gemeindekasse `/m/:id/gemeindekasse` | Assets with the life tables of North Rhine-Westphalia, Baden-Württemberg, Lower Saxony, Mecklenburg-Vorpommern, Saxony and Saxony-Anhalt (2006) (Bavaria, Brandenburg, Hesse and Rhineland-Palatinate by CSV), grants and contributions, register and annex, calculation of fees with the costs of the cost accounting. Payroll runs in the same client: TVöD and TV-L with yearly bonus and supplementary pension (VBL, ZVK), booked by product on the personnel accounts of all ten state charts (with an own chart typed in there), ordered to the cash office as one sum without names, paid with two signatures, shown by account and product in the finance statement. Civil servants: tables A and B of the federation and seven states (not Mecklenburg-Vorpommern, Rhineland-Palatinate and Saxony-Anhalt) from 2025 on with steps, family, structural and post supplements, special payments, part-time, limited capacity and candidates; wage tax without pension and unemployment insurance, flat Beihilfe, levy to the pension association, own accounts, payslip, certificate, one official in the demo town. By hand: limited capacity in Baden-Württemberg, post supplements in Lower Saxony, transitional steps in Hesse, supplements by the income of the spouse; pension provisions are booked from the association's report. |
| Non-profits, church, health care | done | Branche `/m/:id/branche`, packs Verein und Gemeinnützigkeit, Kirche und Stiftung, Gesundheit und Pflege | Nothing essential. Offered: four tax spheres with split keys, limits of §§ 64 and 67a AO, use of funds and reserves (§ 62 AO), donations with single, collective and in-kind receipts, members with a SEPA dues run, allowances for trainers and volunteers; capital of foundations; balance sheet and income statement under the PBV with the schedules of assets and grants (annexes 3a and 3b) and the cost accounting of § 7; its default shares are a proposal, and the service units of outpatient care stay in the billing program. KSt 1 with annex Gem is an entry aid with values to copy, it is not sent. The charts SKR 42 and 49 and the own bookkeeping rules of the churches are not offered. |

## 15. Users and rights

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| Users and roles | done | Personen und Rechte `/verwaltung/personen`; substitutes in Mein Zugang `/ich/zugang`, tab Vertretung | – |
| Rights per client and program | done | Personen und Rechte `/verwaltung/personen`, tab Mandantengruppen; Stammdaten `/m/:id/stammdaten` | Nothing essential. Rights per area, for all clients, for a group of clients or for one client; the closer one counts. The administrator of a client makes groups for the own colleagues at `/m/:id/zugaenge`, never with more than the own rights; the firm sees and changes them in the master data. A person of a client is in one group at most. |
| Rights rooms | done | Personen und Rechte `/verwaltung/personen`, tab Standorte | Nothing essential. Sites with own clients, people and administrators in one installation; nobody of one site sees clients, people, tasks, reports, log or search results of another. Letterhead, outgoing mail, backup, fee rules and quality rules are shared by all sites. |
| Client as administrator | done | Zugänge `/m/:id/zugaenge`; number of places in Stammdaten `/m/:id/stammdaten` | Nothing essential. The client invites colleagues up to the number the firm allows, with no more rights than the own ones, changes and ends their access. The firm is told of every invitation. |
| Strong login | done | Mein Zugang `/ich/zugang`, sign-in page | Nothing essential. Passkeys (without a password, or as second factor), codes from an authenticator app, recovery codes and a duty for all work. Passkeys need https and a host name. Whoever must set up a second factor while signing in does it with the app; approvals ask for the password or a code, not for a passkey. |
| Client registration | done | Personen und Rechte `/verwaltung/personen` (invitation by link or e-mail) | – |
| Log | done | Protokoll `/verwaltung/protokoll`, tabs Änderungen and Einsicht | Nothing essential. Changes, logins and exports; and who opened which document, payslip or report, once per person and day, kept for a year. Other pages that are only looked at are not logged. |

## 16. Interfaces

| Function | Status | Where in the app | What is missing |
|---|---|---|---|
| DATEV-Format (EXTF CSV) | done | Import und Export `/m/:id/datev`; posting texts are used as templates with a short code on Vorlagen `/m/:id/vorlagen` | Buchungstextkonstanten (category 67) and Textschlüssel (44) are read. They are written as a plain table, because the columns of category 67 are not published. |
| DATEV XML | done | Import und Export `/m/:id/datev` (ZIP with document.xml and posting proposals) | – |
| Online APIs | outside | Import und Export `/m/:id/datev`, tab Schnittstelle; API und Webhooks `/verwaltung/schnittstellen` | Needs registration, a test and approval by DATEV. The program offers DATEV files, an open interface for shops, tills and ERP with OpenAPI description, and webhooks. |
| Desktop APIs (DATEVconnect) | outside | Import und Export `/m/:id/datev` | Runs only inside a DATEV system. The program reads and writes the DATEV files instead. |
| Payroll import | done | Bewegungsdaten `/m/:id/bewegungsdaten`, Mitarbeiter `/m/:id/mitarbeiter` | – |
| Marketplace | outside | Import und Export `/m/:id/datev`, tab Schnittstelle; API und Webhooks `/verwaltung/schnittstellen` | The marketplace belongs to DATEV. Other programs can connect through the open interface. |
| Bank formats | done | Bank `/m/:id/bank`, Zahlungen `/m/:id/zahlungen` | – |
| E-invoice | done | Belege `/m/:id/belege`, Rechnungen `/m/:id/rechnungen` | Nothing essential. Reads UBL and CII, writes CII. |
| Migration from DATEV | done | Umzug `/m/:id/umzug` | Step by step: what to export in the old program and where to read it in. DATEV-Format, audit exports by their index.xml, balance lists and documents with a list (archive media as ZIP, at most 60 MB each) are read, and all balances are compared. |

## What users complain about: do better

| Point | Status | Where in the app | What is missing |
|---|---|---|---|
| 1. Prices | done | – | The program is free (AGPL) and runs on an own server, without a price per user, client or document. There is no hosting offer. |
| 2. New versions do less | done | Every longer table (from ten rows on): button at its top right, Excel or CSV with all rows, filtered and sorted as shown; Datenauszug in Stammdaten `/m/:id/stammdaten` | Views made of cards, e.g. open bank transactions, have no such button; they are in the full export. None on phones. A journal of more than 5,000 entries is saved with the button of its page. |
| 3. Outages, no honest status | done | Systemstatus `/verwaltung/status`, Mein Zugang `/ich/zugang`, tab Über das Programm, Sicherung `/verwaltung/sicherung` | Own server; database, postings and documents are checked every week, backups are tested. Everybody sees when that was and with which result. Without a connection receipts can be handed in and go out later; bookings and messages need the server. |
| 4. Slow after updates | done | `tools/load.ts` | Tried with a client of 80,000 postings and 320 clients: every page of that client answers within three seconds on a busy computer, most in well under one. An update needs a restart of a few seconds. |
| 5. Hard-to-reach support | done | Hilfe `/hilfe`, Mein Zugang `/ich/zugang`, tab Über das Programm | A handbook in the program, and a page with version, licence, contact, source and the project's public list of errors and questions. The firm can enter its own contact. Nobody sells paid support. |
| 6. Rights and login | done | Personen und Rechte `/verwaltung/personen`, Mein Zugang `/ich/zugang`, Zugänge `/m/:id/zugaenge` | One rights model with groups of clients and separate sites, invitation by link, passkeys, own change of e-mail and password. The administrator of a client invites colleagues without asking the firm and puts them into groups. |
| 7. Old user interface | done | Buchen `/m/:id/buchen`, client view | One web interface, booking by keyboard, dark mode, phone. Short menus per role: a company sees ten entries, everything else is under „Alle Bereiche“ and in the search. |
| 8. Payroll tools do not talk | done | Mitarbeiter `/m/:id/mitarbeiter`, Personal heute `/m/:id/personal`, self-service | – |
| 9. Lock-in | done | Stammdaten `/m/:id/stammdaten` (tab Datenauszug), Datenschutz `/verwaltung/datenschutz` (tab Einlesen) | The client downloads its data in open formats at any time, and another firm that runs the same version of OpenKanzlei reads that file in without help from the old one: books with their hash chain, documents, payroll, filed returns, assessments, contracts. Notes, deadlines, drafts and working papers of the old firm stay there, and the import says so. The check number shows a changed file, but only as long as the client can open the portal of the old firm. |
| 10. Forced dates | done | [roadmap.md](roadmap.md) | What comes next, what waits for others, and that no version switches anything off by a date. |
| 11. Quality manual nobody uses | done | Aufgaben `/aufgaben` | – |
