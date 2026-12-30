import type { Part } from '../../../../core/industry/developer/plan.ts'
import { addDays } from '../../../../core/dates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { round, sum } from '../../../../core/money.ts'
import { getClient } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { demoEnd, demoIban, demoYear } from '../../../demo.ts'
import { addFiscalYear, createClient, fiscalYears } from '../../clients/index.ts'
import { finalize } from '../../invoicing/finish.ts'
import { post, savePartner } from '../../ledger/service.ts'
import type { Activate } from '../types.ts'
import { devAccount } from './accounts.ts'
import { draftFinal, draftStage } from './billing.ts'
import { saveSite, saveUnit, unitSheets } from './sites.ts'
import { bookStock } from './stock.ts'

/** Kocherblick Wohnbau GmbH: one house almost finished with three of four flats sold, and two houses that have just begun. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const y = demoYear()
  const end = demoEnd()
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const past = (day: string) => (day <= end ? day : null)
  const { client, invoices } = db.tx(() => {
    const id = createClient(db, {
      number: 10060, name: 'Kocherblick Wohnbau GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'quarter', fiscalYearStart: `${y - 1}-01-01`, state: 'BW', street: 'Salinenstraße 22', zip: '74523', city: 'Schwäbisch Hall',
      email: 'info@kocherblick-wohnbau.example', phone: '0791 5550770', contact: 'Miriam Falk', industry: 'Bauträger für Wohnungen', taxNumber: '9198011310071', taxOffice: '9198', registerCourt: 'Stuttgart', registerNumber: 'HRB 742310', tradeTaxRate: 380,
      bankName: 'Sparkasse', iban: demoIban('62250030', 5550770), bic: 'SOLADES1SHA', since: `${y - 3}-09-01`,
    })
    addFiscalYear(db, id, `${y}-01-01`)
    const c = getClient(db, id)
    activatePack(db, c, 'developer', userId)
    const start = `${y - 1}-01-01`
    const open = (account: string, amount: number, side: 'S' | 'H'): EntryInput => ({ date: start, amount: amount * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })
    post(db, id, [open('1200', 640_000, 'S'), open('0800', 100_000, 'H'), open('0840', 240_000, 'H'), open('0650', 300_000, 'H')], { userId, origin: 'opening' })

    const supplier = (name: string, account: string, city: string) => (savePartner(db, c, { kind: 'supplier', account, name, street: 'Gewerbepark 3', zip: '74523', city, termDays: 14 }), account)
    const builder = supplier('Hoch- und Tiefbau Rapp GmbH', '70101', 'Schwäbisch Hall')
    const trades = supplier('Haustechnik Merz GmbH & Co. KG', '70102', 'Ilshofen')
    const planner = supplier('Architekturbüro Winter', '70103', 'Schwäbisch Hall')
    const buyer = (name: string, street: string) => savePartner(db, c, { kind: 'customer', name, street, zip: '74523', city: 'Schwäbisch Hall', termDays: 14 })

    let openTax = 0
    const entries: EntryInput[] = []
    /** Paid with its full amount: the flats are sold exempt, so there is no input tax. */
    const cost = (date: string, site: string, account: string, contra: string, doc1: string, euro: number, text: string, taxed = true) => {
      if (date > end) return
      const amount = euro * 100
      if (taxed && site === 'BV-01') openTax += round((amount * 19) / 119)
      entries.push({ date, amount, side: 'S', account, contra, doc1, text, cost2: site, taxKey: '40', dueDate: addDays(date, 14) })
      if (addDays(date, 12) <= end) entries.push({ date: addDays(date, 12), amount, side: 'H', account: '1200', contra, doc1, text: `Zahlung ${text}` })
    }
    const land = devAccount(c, 'land')
    const direct = (date: string, site: string, account: string, euro: number, text: string) => void (date <= end && entries.push({ date, amount: euro * 100, side: 'S', account, contra: '1200', text, cost2: site, taxKey: '40' }))
    direct(`${y - 1}-02-03`, 'BV-01', land, 310_000, 'Grundstück Uferweg 12')
    direct(`${y - 1}-02-20`, 'BV-01', land, 22_500, 'Grunderwerbsteuer und Notar Uferweg 12')
    cost(`${y - 1}-03-12`, 'BV-01', '3100', planner, 'AW-114', 38_080, 'Planung Uferweg 12')
    cost(`${y - 1}-06-15`, 'BV-01', '3100', builder, 'R-2041', 142_800, 'Erdarbeiten und Keller')
    cost(`${y - 1}-10-08`, 'BV-01', '3100', builder, 'R-2077', 214_200, 'Rohbau Uferweg 12')
    cost(`${y - 1}-12-10`, 'BV-01', '3100', trades, 'M-618', 95_200, 'Dach und Rohinstallation')
    cost(`${y}-02-24`, 'BV-01', '3100', trades, 'M-655', 83_300, 'Fenster und Heizung')
    cost(`${y}-05-12`, 'BV-01', '3100', builder, 'R-2160', 101_150, 'Innenputz und Estrich')
    cost(`${y}-07-09`, 'BV-01', '3100', trades, 'M-702', 77_350, 'Fliesen und Endmontage')
    cost(`${y}-09-10`, 'BV-01', '3100', builder, 'R-2214', 53_550, 'Fassade Uferweg 12')
    direct(`${y - 1}-04-02`, 'BV-01', '4600', 4_800, 'Exposé und Anzeigen Uferweg 12')
    direct(`${y}-03-05`, 'BV-02', land, 236_000, 'Grundstück Gartenstraße 5')
    cost(`${y}-04-16`, 'BV-02', '3100', planner, 'AW-131', 29_750, 'Planung Gartenstraße 5')
    cost(`${y}-10-06`, 'BV-02', '3100', builder, 'R-2231', 118_405, 'Erdarbeiten Gartenstraße 5')
    for (let q = 0; q < 8; q++) {
      const day = `${y - 1 + Math.floor(q / 4)}-${String((q % 4) * 3 + 3).padStart(2, '0')}-28`
      if (day <= end) entries.push({ date: day, amount: 3_375_00, side: 'S', account: '2120', contra: '1200', text: 'Zinsen Baukredit', taxKey: '40' }, { date: day, amount: 7_900_00, side: 'S', account: '4120', contra: '1200', text: 'Gehälter Büro', taxKey: '40' })
    }

    const progress = (days: [Part, string][]) => JSON.stringify(Object.fromEntries(days.filter(([, d]) => d <= end)))
    const river = saveSite(db, c, { nr: 'BV-01', name: 'Vier Wohnungen am Uferweg', street: 'Uferweg 12', zip: '74523', city: 'Schwäbisch Hall', leasehold: false, missing: [], permitOn: `${y - 1}-02-14`, estimate: 1_185_000_00, openTax: 0, costBefore: 0, escrow: null, note: null })
    db.update('devSites', river, { openTax, progress: progress([['start', `${y - 1}-04-14`], ['shell', `${y - 1}-10-02`], ['roof', `${y - 1}-11-18`], ['heating', `${y - 1}-12-04`], ['sanitary', `${y - 1}-12-04`], ['electric', `${y - 1}-12-08`], ['windows', `${y}-02-12`], ['plaster', `${y}-04-20`], ['screed', `${y}-05-06`], ['tiles', `${y}-06-24`], ['ready', `${y}-07-14`], ['facade', `${y}-09-04`]]) })
    const garden = saveSite(db, c, { nr: 'BV-02', name: 'Doppelhaus Gartenstraße', street: 'Gartenstraße 5', zip: '74523', city: 'Schwäbisch Hall', leasehold: false, missing: ['facade'], permitOn: `${y}-06-10`, estimate: 948_000_00, openTax: 0, costBefore: 0, escrow: null, note: null })
    db.update('devSites', garden, { progress: progress([['start', `${y}-09-15`]]) })

    const plain = { partnerId: null, consumer: true, contractOn: null, notaryOn: null, noticeOn: null, releaseOn: null, guaranteed: false, security: 'kept' as const, planned: 'exempt' as const, sale: 'exempt' as const, handoverOn: null, registeredOn: null }
    const contract = (day: string) => (day <= end ? { contractOn: day, notaryOn: past(addDays(day, 21)), noticeOn: past(addDays(day, 30)), releaseOn: past(addDays(day, 32)) } : {})
    const unit = (siteId: number, nr: string, name: string, share: number, euro: number, more: Partial<Parameters<typeof saveUnit>[2]> = {}) => saveUnit(db, c, { ...plain, siteId, nr, name, share, price: euro * 100, ...more })
    const handed = past(`${y}-07-24`)
    const family = unit(river, '1', 'Wohnung im Erdgeschoss links', 92, 398_000, { partnerId: buyer('Familie Berger', 'Hofweg 2'), ...contract(`${y - 1}-03-18`), handoverOn: handed })
    const couple = unit(river, '2', 'Wohnung im Erdgeschoss rechts', 78, 339_000, { partnerId: buyer('Jana und Till Hofmann', 'Bergstraße 40'), ...contract(`${y - 1}-06-03`) })
    unit(river, '3', 'Büro im Obergeschoss', 74, 322_000, { partnerId: buyer('Lindner Ingenieure GmbH', 'Am Kai 8'), consumer: false, sale: 'option', ...contract(`${y}-08-19`) })
    unit(river, '4', 'Wohnung im Dachgeschoss', 64, 296_000)
    unit(garden, 'A', 'Haushälfte links', 128, 458_000, { ...(past(`${y}-10-14`) ? { partnerId: buyer('Familie Yilmaz', 'Kirchgasse 9'), contractOn: `${y}-10-14`, notaryOn: past(`${y}-11-05`) } : {}) })
    unit(garden, 'B', 'Haushälfte rechts', 128, 458_000)
    post(db, id, entries.sort((a, b) => a.date.localeCompare(b.date)), { userId, origin: 'manual' })
    return { client: c, invoices: [family, couple] }
  })

  // Each instalment is billed ten days after its part of the house was finished, and paid two weeks later.
  const bank = (date: string, amount: number, contra: string, doc1: string, text: string) => post(db, client.id, [{ date, amount, side: 'S', account: '1200', contra, doc1, text }], { userId, origin: 'bank' })
  const accountOf = (partnerId: number) => db.value<string>('SELECT account FROM partners WHERE id = ?', [partnerId])!
  // More than 10 % on top of the price: the buyers get a further security, § 650m Abs. 2 BGB.
  const wishes = { date: `${y}-03-20`, text: 'Parkett, Kamin und Einbauküche', amount: 36_500_00 }
  for (const unitId of invoices) {
    const last = unitId === invoices[1] ? 5 : 7
    for (let n = 0; n < last; n++) {
      if (unitId === invoices[1] && wishes.date <= end && (unitSheets(db, client).find((x) => x.id === unitId)!.stages[n]!.reachedOn ?? '9999-12-31') >= wishes.date) db.update('devUnits', unitId, { extras: JSON.stringify([wishes]) })
      const u = unitSheets(db, client).find((x) => x.id === unitId)!
      const stage = u.stages[n]!
      const ready = stage.reachedOn && [stage.reachedOn, u.releaseOn ?? '9999-12-31'].sort().at(-1)!
      const day = ready && addDays(ready, 10)
      if (!day || day > end || u.open.length || (u.handoverOn && day >= u.handoverOn)) break
      const doc = await finalize(db, client, draftStage({ db, client, day, userId }, stage.id), userId)
      if (addDays(day, 14) <= end) bank(addDays(day, 14), doc.gross, accountOf(u.partnerId!), doc.number!, `${n + 1}. Rate ${u.buyer}`)
    }
  }
  // The last instalment and the security follow when everything is finished.
  const first = unitSheets(db, client).find((x) => x.id === invoices[0])!
  if (first.handoverOn && addDays(first.handoverOn, 6) <= end && !first.stages.some((s) => ['open', 'partial'].includes(s.bill.state))) {
    const doc = await finalize(db, client, draftFinal({ db, client, day: addDays(first.handoverOn, 6), userId }, first.id), userId)
    const rest = doc.gross - doc.prepaid - sum(first.stages.map((s) => s.kept)) - first.stages.at(-1)!.amount
    if (addDays(doc.date, 20) <= end && rest > 0) bank(addDays(doc.date, 20), rest, accountOf(first.partnerId!), doc.number!, 'Restzahlung Familie Berger')
  }
  bookStock(db, client, fiscalYears(db, client.id).find((f) => f.start === `${y - 1}-01-01`)!, userId)
}
