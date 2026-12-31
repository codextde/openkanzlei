# Roadmap

As of 31 December 2026, version 0.6. This page says what comes next and what waits for others. It names no dates we cannot keep.

## Rules

- No version switches a function off by a date. A function only goes when its replacement works.
- Rates and forms of a new year arrive before they are needed: VAT, payroll and tax returns in December, the E-Bilanz taxonomy in summer.
- Your data stays readable. Every version updates the database by itself, and the Datenauszug keeps its format.

## Next

1. **A real firm beside its present software.** One quarter of bookkeeping, VAT and payroll for a few clients, every figure compared.
2. **Sending through ERiC.** The data sets for VAT, wage tax and E-Bilanz are ready. They need a manufacturer ID and a test with the real library.
3. **Payroll reports.** Everything is built, up to the encrypted message and the answers of the insurers, and the official test tasks have been calculated. The ITSG system test is what lets the files go out. After it, two firms have to pay real wages with the program for three months each (pilot check).
4. **EBICS with a real bank.** The client is written and tested against its own counterpart only.
5. **Municipal books** for Schleswig-Holstein, Thuringia and Saarland with their charts built in. Until then a town reads its own chart from a file.
6. **What the law of 2027 and 2028 still asks for.** The ordinance and the form for the tax on sugared drinks are not published yet, and the payroll changes of 2028 come with the values of that year. A choice stays open in the law: how long the waiver of § 3f UStG binds. The list with paragraphs is in [docs/research/steuern.md](research/steuern.md), section 9.

## Waits for others

| What | Who decides |
|---|---|
| Sending returns, fetching assessments | tax administration: manufacturer ID and certificate |
| Reports to health insurers | ITSG: system test |
| Reports to SOKA-BAU | SOKA-BAU: certificate for programs |
| Receiving e-invoices over Peppol | an accredited access point |
| Filing annual accounts | Unternehmensregister: access for software |
| Mail to courts | Bundesrechtsanwaltskammer: beA interface |

## Not planned

- Books kept in another currency than euro (§ 244 HGB asks for euro). Bookings and accounts in foreign currency work.
- An own online banking app or a cash register. Both have interfaces.
- Any function that sends data to us.
