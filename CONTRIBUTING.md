# Contributing

Bug reports from people who work in tax firms are worth as much as code. Tell us the client setup (chart, VAT method, year), what you entered, what came out and what the law or the form says it should be.

For code: read [docs/architecture.md](docs/architecture.md) first, run `bun install` and `bun run demo`, and keep `bun run check` green. Calculations need a test whose expected values come from the law, an official form or an official example, with the paragraph in the test name. Rates and limits go into `src/data` with their year and source.

Do not add texts, tables or account descriptions copied from commercial products. Do not use real client data in issues, tests or screenshots.

By contributing you agree that your work is published under AGPL-3.0.
