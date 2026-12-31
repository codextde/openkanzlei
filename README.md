# OpenKanzlei

Accounting, taxes, payroll and practice management for German tax firms and their clients. Free software, on your own server.

![Overview of a firm](docs/images/start.png)

One program covers the work a Steuerkanzlei does for its clients: booking from documents and bank statements, VAT returns, year-end with E-Bilanz, tax returns, payroll, fixed assets, dunning, cost accounting and the firm's own deadlines, hours and invoices. Clients and their employees sign in to the same program and see only what is theirs.

The user interface is German. This page is English because the code is.

## Try it

You need [Bun](https://bun.sh) 1.5 or newer.

```sh
git clone https://github.com/codextde/openkanzlei.git
cd openkanzlei
bun install
bun run build
bun run demo                          # fills ./data-demo with an invented firm
DATA_DIR=./data-demo bun run start    # http://localhost:4100
```

Sign in with the password `demo-openkanzlei`:

| Who | E-mail |
|---|---|
| Head of the firm | demo@openkanzlei.example |
| Payroll clerk | mehmet@openkanzlei.example |
| Client | brandt@openkanzlei.example |

All names, figures and tax numbers in the demo are invented or official test numbers.

## Run it for real

```sh
docker compose up -d
```

Open http://localhost:4100 and set up your firm. Put a proxy with HTTPS in front before anyone else signs in, and set `HTTPS=1` and `TRUST_PROXY=1`. Everything lives in one folder: a SQLite file, the documents and `secret.key`. Keep a copy of the key apart from the backups; without it, stored bank keys and passwords cannot be read again.

| Variable | Meaning |
|---|---|
| `DATA_DIR` | folder for database and documents |
| `HOST`, `PORT` | where the server listens, `127.0.0.1:4100` by default |
| `HTTPS=1` | cookies only over HTTPS; with `TRUST_PROXY=1` and `X-Forwarded-Proto` this happens by itself |
| `TRUST_PROXY=1` | read the visitor's address from the proxy |
| `BACKUP_PASSWORD` | encrypts the backups |
| `OPENKANZLEI_KEY` | the key itself instead of the file `secret.key` |
| `OPENKANZLEI_ERIC` | folder of the ERiC library, for sending to ELSTER |

## What it does

| Area | What you can do |
|---|---|
| Documents and bank | Hand in receipts by phone, mail or upload, have them read, book them. Bank statements as CAMT, MT940, CSV, Excel and PDF with rules that learn, payment files in Germany, the SEPA area and abroad, taking debits back, cash book, till archive |
| Accounting | Post by keyboard, SKR 03 and SKR 04 or your own chart, open items, dunning with interest, recurring entries, accruals, loans, leasing, currencies, locking with a hash chain |
| VAT | Advance return, annual return, EC sales list, One-Stop-Shop with import scheme, margin scheme (§ 25a, § 25), § 13b, § 15a, partial deduction |
| Reports | BWA in several schemes, trial balance, balance sheet, cash flow, ratios, early warnings, cost centres and cost objects, planning, liquidity |
| Year-end | Checklist with helpers, HGB accounts with notes and reports, E-Bilanz, disclosure, audit, group accounts |
| Fixed assets | All methods from 2020 on, several valuations side by side, special depreciation, grants, stocktaking, IFRS |
| Taxes | Income, corporation and trade tax, partnerships, EÜR, inheritance and gift tax, property tax, § 50a, minimum tax, research allowance, energy tax, tax on sugared drinks from 2028, reporting duties |
| Payroll | Monthly payroll, certificates, short-time work, garnishments, company pensions, construction, public service, transfer companies, jobs by the day, staff abroad, employee access with leave, times and travel costs. Notices to the insurers as files that pass their official check programs |
| Firm | Clients, deadlines, tasks, hours, fee invoices by StBVV, letters, mail in and out with own mailboxes, document archive, quality marks, job openings with a public page, analyses of the firm |
| Clients | Own access on phone and computer: receipts, questions, approvals, messages, reports, invoices as ZUGFeRD and XRechnung, projects by the hour or at a fixed price |
| Lawyers | Files, conflicts, court dates, RVG and court fees, client money, claims up to enforcement, laws with earlier versions, decisions and the firm's own commentary, messages for beA with XJustiz |
| Municipalities | Double-entry budget, books, group accounts and VAT: ten federal states ready to use, any other with its own chart from a file. Cash office, enforcement, fees and charges |
| Industries | Doctors, care homes, hotels, farms, construction, property developers, retail and online shops, property management, churches, non-profits |
| Assistant | Questions about the books, drafts of letters, summaries. Only with a model you choose, in your own network if you like, with names masked before anything is sent |

| | |
|---|---|
| ![Receipts, sorted by what still needs a look](docs/images/receipts.png) | ![Monthly report with the reasons for each change](docs/images/report.png) |
| ![Balance sheet with last year's figures](docs/images/balance-sheet.png) | ![Bank statement with proposals, dark](docs/images/bank-dark.png) |

<img src="docs/images/phone.png" width="260" alt="What a client sees on the phone">

We compared OpenKanzlei with a list of 249 functions that tax firms use today: 198 work completely, 51 work up to a last step that needs an authority, a contract or a licence. Row by row and with what is missing: [part 1](docs/coverage-1.md), [part 2](docs/coverage-2.md). What comes next is in the [roadmap](docs/roadmap.md).

## What it cannot do alone

Some last steps belong to authorities or other companies. The program prepares everything up to that point and says so on the page.

- **Sending to ELSTER** needs the ERiC library, a manufacturer ID and a certificate from the tax administration. ERiC is not free software, so it is not part of this repository. VAT returns, EC sales list, wage tax return and E-Bilanz are built for it, but have not been sent through a real ERiC yet.
- **Income, corporation and trade tax returns** come out as an entry aid (PDF and CSV) laid out like the official form. The field codes for sending them are not public.
- **Payroll reports to the health insurers** need the ITSG system test and a certificate. Signing, encrypting, sending and fetching answers are built, but have never reached a real server. Until then you enter the reports in the SV-Meldeportal; the program gives you the figures.
- **Bank access by EBICS** needs a contract with your bank. Statements as CAMT, MT940, CSV, Excel or PDF and payment files work without one. The EBICS client has not been tested with a real bank.
- **Unternehmensregister, beA and Peppol** need your own registration or an access point.

## Before you rely on it

This is version 0.6, and nobody has used it in a real firm yet. The calculations are tested against official figures where they exist: the wage tax tables of the BMF, the BMF calculators for income tax and inheritance tax, the KoSIT validator for e-invoices, the public taxonomy for the E-Bilanz. Run it beside your present software first and compare.

**Payroll** was compared with the full requirements the social insurance sets for payroll programs (version 2027.1), and the 63 official test tasks for 2025 and 2026 were entered and calculated month by month. Contributions agree with our own calculation from the law in 411 of 414 months, and all 291 expected notices come out right; the official solutions are not public. Three months depend on how the subsidy to private insurance is divided in part of a month. The program is not certified, so it may not send anything to the insurers yet. Mining firms are not covered; the program stops and says so.

Texts for contracts, letters and notices are templates and no legal advice.

## Moving from other software

Import and export of the DATEV format (postings, accounts, partners, document images), audit data in the GoBD description standard, CSV with your own column mapping. The page "Datenaustausch" leads through a move step by step. Every client can take all their data along at any time.

OpenKanzlei is not connected with DATEV eG. The name is used only to say which file formats work.

## Work on it

One Bun process, one SQLite file, no other service. [docs/architecture.md](docs/architecture.md) explains the structure in five minutes, [CONTRIBUTING.md](CONTRIBUTING.md) says what we need. Questions go to [Discussions](https://github.com/codextde/openkanzlei/discussions), errors to [Issues](https://github.com/codextde/openkanzlei/issues), without data of real clients. The sources for law, rates and formats are in [docs/research](docs/research).

```sh
bun run dev      # server and web with reload
bun run check    # types, tests, build
```

## Licence

[AGPL-3.0](LICENSE). If you run a changed version for others, give them your source code.
