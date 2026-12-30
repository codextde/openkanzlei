# How OpenKanzlei is built

One Bun process, one SQLite file, one folder of documents. No other service is needed.

```
src/core/      calculation without IO: money, dates, ledger, VAT, payroll, taxes, depreciation, fees
src/data/      master data as JSON: charts of accounts, forms, rates per year, with their sources in docs/research
src/server/    db.ts, app.ts (HTTP), module.ts (contract), access.ts (rights), pdf.ts, xlsx.ts, mail.ts, secrets.ts
src/server/modules/<name>/   index.ts (API, routes, jobs, migrations), service.ts (functions other modules call)
src/web/       kit/ (UI parts), shell/ (frame, search, sign-in), pages/<name>/index.tsx (registers pages and cards)
test/<area>/   bun:test
```

## Rules

- **Money is integer cents** (`src/core/money.ts`), dates are ISO strings (`src/core/dates.ts`). Never floats for amounts, never `Date` for days.
- **The ledger is the truth.** Everything that belongs in the books goes through `post()` in `modules/ledger/service.ts`. Reports read `balances()`, `monthly()` or the `postings` table. Nobody writes to `entries` or `postings` directly.
- Locked entries (`journalNo` set) never change; corrections are `reverseEntry()`. Triggers enforce it.
- **Every client query filters by `clientId`.** Use `client('area:level', shape, (c, i) => …)`; it checks the right and gives `c.clientId`, `c.client`, `c.db`, `c.user`, `c.audit()`. `:read` for reading, `:write` for changes, `:commit` for what cannot be undone (lock, submit, close). An id from the input is looked up together with `clientId`.
- `firm()` is for staff across clients, `admin()` for administration, `self()` for one's own things, `open()` for people without a session.
- Sites: a firm can split into sites that do not see each other. `c.user.siteId` is null for people of the whole firm. A list across clients takes its clients from `visibleClients()`, a list of colleagues adds `colleague(c.user)` to its SQL, a row without a client `madeHere()` (all in `access.ts`). `admin()` is the whole firm only, `siteAdmin()` also the administrator of one site. `test/admin/sites.test.ts` calls every procedure across clients and fails when one names the other site.
- Handlers are synchronous where possible: they run in one transaction. An `async` handler wraps its writes in `c.db.tx(() => …)`, because the transaction ends at the first `await`.
- Tables and columns are camelCase. Migrations are appended, never edited after a release. Validate all input with zod.
- `throw new AppError('Satz auf Deutsch.', 'field')` for anything the user can fix.
- Other modules react to bookings with `onPosted` / `onRemoved`. Modules call each other's `service.ts`, not each other's tables where a function exists.
- Files go through `saveDocument()` in `modules/files/service.ts` (stored by SHA-256, retention set). Secrets go through `seal()` / `unseal()`.
- Rates, limits and form fields live in `src/data` with the year, not in code. Where a value for a year is a draft, the UI says so.
- Law: name the paragraph in the test name, not in a comment essay.

## Web

- `api.<module>.<proc>.use({ clientId, … })` reads, `.useMutation({ success, onSuccess })` writes and refreshes every query, `upload('/path', files)` sends files. Types come from the server.
- A page is registered in `pages/<name>/index.tsx` as `pages: PageDef[]`, an overview box as `cards: CardDef[]`. Inside a client page: `useClient()`, `usePeriod()` (year and month of the bar on top), `useCan('rewe:write')`.
- The name in the menu, the title of the page and the handbook are the same words. What a role opens every day stands in `daily` in `shell/menu.ts`; everything else is found in its group (`registry.ts`), by search and by address. A page that ignores the bar on top says `bar: 'none'`, one that only takes the year `bar: 'year'` (`test/web/bar.test.ts` finds the ones that forgot).
- Build with the kit (`src/web/kit/index.ts`): `Page`, `Card`, `Table`, `Stats`/`Stat`, `Toolbar`, `Tabs`, `Segmented`, `Field`/`Fields`/`Form`, `MoneyInput`, `DateInput`, `AccountInput`, `TaxKeyInput`, `ParsedInput`, `Combobox`, `Select`, `Switch`, `Dialog`, `Sheet`, `Menu`, `confirm()`, `toast()`, `Callout`, `Empty`, `Badge`, `Money`, `Saldo`, `Chart`, `Shares`, `DropZone`, `Preview`, `Output`. Tailwind only for layout, only with our colour tokens.
- No field changes or drops what somebody typed. Text a field cannot read stays, is marked, says why in one sentence and stops Enter and saving; the page keeps the value from before. All of the kit's fields do this, a field of your own through `ParsedInput` (its reading is a pure function, `src/core/input.ts`). Limits go into `min`/`max`/`digits`/`maxLength`, never into a `Math.min` in `onChange`. Buttons that save, `Form` and `Sheet` wait by themselves; an own key handler asks `stopAtUnread()` first.
- A list or report goes out through `Output` („Ausgeben“); „PDF“ is for a single paper.
- German UI, formal "Sie", real umlauts, short sentences, no jargon where a plain word exists, no exclamation marks, no emoji. Buttons say what happens ("Stapel festschreiben").
- One primary button per view. Tables carry the data; cards do not nest. No gradients, glows, decorative icons or invented statistics. Both themes and a 390 px phone must work.
- Lists open details in a `Sheet`; a decision is a `Dialog`; what cannot be undone asks with `confirm()`.
- Empty states say what the page is for and offer the first step.

## Commands

`bun run demo` builds `data-demo`, `DATA_DIR=./data-demo bun run start` serves it on 4100, `bun tools/shot.ts name /m/1/path [--dark] [--phone]` takes a picture, `bun run check` must pass.
