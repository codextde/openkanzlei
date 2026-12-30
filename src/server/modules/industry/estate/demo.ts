import { addMonths, makeDate } from '../../../../core/dates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { demoClient, demoEnd, demoIban, demoYear } from '../../../demo.ts'
import { type Batch, commitBatch, post, savePartner } from '../../ledger/service.ts'
import { costAccount, estateAccount } from './accounts.ts'
import { duesOf, postDues } from './dues.ts'
import { saveStatement } from './statements.ts'
import type { Activate } from '../types.ts'

/** The Kern family lets a house with four flats. Thomas also keeps the papers of the small owners' association they live next to. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const c = demoClient(db, 'kern')
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const y = demoYear()
  const end = demoEnd()
  db.tx(() => {
    activatePack(db, c, 'estate', userId)
    let account = 10101
    const person = (name: string, street: string, more: Record<string, string> = {}) => savePartner(db, c, { kind: 'customer', account: String(account++), name, street, zip: '74564', city: 'Crailsheim', ...more })
    const object = (row: Record<string, string | number | null>) => {
      db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, 1, ?, ?) ON CONFLICT DO NOTHING', [c.id, row.cost1, row.name])
      return db.insert('estateObjects', { clientId: c.id, zip: '74564', city: 'Crailsheim', ...row })
    }
    const unit = (objectId: number, nr: string, name: string, area: number, mea: number) => db.insert('estateUnits', { clientId: c.id, objectId, nr, name, area, mea })
    const lease = (unitId: number, partnerId: number, start: string, terms: [rent: number, costs: number, heating: number, parking: number, reserve: number], more: Record<string, string | number | null> = {}) => {
      const id = db.insert('estateLeases', { clientId: c.id, unitId, partnerId, start, ...more })
      const [rent, costs, heating, parking, reserve] = terms
      db.insert('estateTerms', { clientId: c.id, leaseId: id, from: start, rent, costs, heating, parking, reserve })
      return id
    }

    // The house came with the turn of the year, with its tenants.
    const bank = '1220'
    const house = object({ kind: 'house', name: 'Lindenstraße 8', street: 'Lindenstraße 8', cost1: 'L8', bank, heatShare: 70, since: makeDate(y, 1, 1) })
    const [ground, first, left, right] = [unit(house, 'EG', 'Erdgeschoss mit Garten', 82, 0), unit(house, 'OG', 'Obergeschoss', 78, 0), unit(house, 'DG links', 'Dachgeschoss', 52, 0), unit(house, 'DG rechts', 'Dachgeschoss', 48, 0)] as const
    const mandate = (n: number) => ({ iban: demoIban('62250030', 8800 + n), mandateRef: `L8-${n}`, mandateDate: makeDate(y - 1, 12, 15) })
    const address = 'Lindenstraße 8'
    const family = lease(ground, person('Familie Demirci', address, mandate(1)), makeDate(y - 6, 4, 1), [82_000, 14_500, 9_500, 4_500, 0], { persons: 4, collect: 1, deposit: 246_000 })
    lease(first, person('Hanna Weidner', address, mandate(2)), makeDate(y - 3, 10, 1), [78_000, 12_500, 9_000, 0, 0], { persons: 2, collect: 1, deposit: 234_000 })
    lease(left, person('Oskar Pfau', address), makeDate(y - 8, 7, 1), [49_500, 8_500, 6_000, 0, 0], { persons: 1, end: makeDate(y, 5, 31), deposit: 148_500 })
    lease(left, person('Mira Sauter und Jan Beck', address), makeDate(y, 7, 1), [56_000, 9_500, 6_500, 0, 0], { persons: 2, deposit: 168_000 })
    const slow = lease(right, person('Rolf Zeitler', address), makeDate(y - 4, 2, 1), [46_000, 8_000, 5_500, 0, 0], { persons: 1, deposit: 138_000 })

    const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`).filter((m) => `${m}-01` <= end)
    const book = (entries: EntryInput[], batchName: string) => {
      const list = entries.filter((e) => e.date <= end)
      if (list.length) post(db, c.id, list, { userId, origin: 'manual', batchName })
    }
    const accounts = new Map(db.all<{ id: number; account: string; name: string }>('SELECT l.id, p.account, p.name FROM estateLeases l JOIN partners p ON p.id = l.partnerId WHERE l.clientId = ?', [c.id]).map((r) => [r.id, r]))
    for (const [i, month] of months.entries()) {
      postDues(db, c, month, userId, house)
      const paid = duesOf(db, c.id, month, month).filter((d) => !(d.leaseId === slow && i >= months.length - 2))
      book(paid.map((d) => ({ date: `${month}-0${d.leaseId === family ? 2 : 3}`, account: bank, contra: accounts.get(d.leaseId)!.account, side: 'S', amount: sum([d.rent, d.costs, d.heating, d.parking]), doc1: d.doc1, text: `Miete ${accounts.get(d.leaseId)!.name}`.slice(0, 60) })), `Hauskonto ${month.slice(5)}/${y}`)
    }
    const cost = (m: number, day: number, kind: number, amount: number, text: string): EntryInput => ({ date: makeDate(y, m, day), account: costAccount(c, kind), contra: bank, side: 'S', amount, cost1: 'L8', doc1: `H${m}-${kind}`, text })
    const own = (m: number, day: number, key: 'repairs' | 'administration', amount: number, text: string): EntryInput => ({ date: makeDate(y, m, day), account: estateAccount(c, key), contra: bank, side: 'S', amount, cost1: 'L8', doc1: `H${m}-${key === 'repairs' ? 'I' : 'V'}`, text })
    const bills = [
      ...[2, 5, 8, 11].flatMap((m) => [cost(m, 15, 1, 14_850, `Grundsteuer ${m / 3 + 1 | 0}. Quartal`), cost(m, 20, 8, 11_480, 'Müllabfuhr und Kehrwoche')]),
      cost(1, 18, 13, 118_600, 'Gebäudeversicherung und Haftpflicht'), cost(3, 9, 4, 236_400, 'Erdgas, Abschlag'), cost(6, 9, 4, 98_200, 'Erdgas, Abschlag'), cost(9, 9, 4, 121_500, 'Erdgas, Abschlag'), cost(12, 9, 4, 208_700, 'Erdgas, Schlussrechnung'),
      cost(4, 22, 12, 9_860, 'Schornsteinfeger'), cost(7, 12, 2, 61_300, 'Stadtwerke, Wasser'), cost(7, 12, 3, 74_900, 'Stadtwerke, Abwasser'), cost(10, 26, 10, 48_000, 'Gartenpflege im Jahr'), cost(12, 3, 11, 17_640, 'Allgemeinstrom'),
      own(6, 14, 'repairs', 142_800, 'Dachgeschoss gestrichen'), own(12, 18, 'administration', 9_600, 'Porto und Ordner'),
    ]
    for (const [month, list] of Map.groupBy(bills, (b) => b.date.slice(0, 7))) book(list, `Hauskonto ${month.slice(5)}/${y}`)

    const meter = (unitId: number, kind: string, nr: string, readings: [string, number][]) => {
      const meterId = db.insert('estateMeters', { clientId: c.id, unitId, kind, nr })
      for (const [date, value] of readings) if (date <= end) db.insert('estateReadings', { clientId: c.id, meterId, date, value })
    }
    // The last reading is taken in December; before that the year is still open.
    const [start, out, moved, close] = [makeDate(y - 1, 12, 31), makeDate(y, 5, 31), makeDate(y, 6, 30), end >= makeDate(y, 12, 1) ? end : makeDate(y, 12, 31)]
    meter(ground, 'heat', 'WMZ 4401', [[start, 41_200], [close, 52_850]])
    meter(first, 'heat', 'WMZ 4402', [[start, 38_450], [close, 47_380]])
    meter(left, 'heat', 'WMZ 4403', [[start, 21_900], [out, 24_720], [moved, 24_720], [close, 27_960]])
    meter(right, 'heat', 'WMZ 4404', [[start, 18_300], [close, 24_140]])
    meter(ground, 'water', 'WZ 71', [[start, 612], [close, 748]])
    meter(first, 'water', 'WZ 72', [[start, 420], [close, 497]])
    meter(left, 'water', 'WZ 73', [[start, 301], [out, 316], [moved, 316], [close, 351]])
    meter(right, 'water', 'WZ 74', [[start, 288], [close, 323]])

    const total = (kind: number) => sum(bills.filter((b) => b.date <= end && b.account === costAccount(c, kind)).map((b) => b.amount))
    const line = (kind: number, text: string, key: 'area' | 'persons' | 'heat' | 'water' | 'units', labour: Partial<Record<'services' | 'craftsmen', number>> = {}) => ({ id: `k${kind}`, kind, text, amount: total(kind), key, unitId: null, services: 0, craftsmen: 0, ...labour })
    const sheet = [
      line(1, 'Grundsteuer', 'area'), line(2, 'Wasser', 'water'), line(3, 'Abwasser', 'water'), line(4, 'Heizung, Erdgas', 'heat'), line(8, 'Müll und Kehrwoche', 'persons'), line(10, 'Gartenpflege', 'area', { services: 42_000 }), line(11, 'Allgemeinstrom', 'area'),
      line(12, 'Schornsteinfeger', 'area', { craftsmen: 9_860 }), line(13, 'Versicherungen', 'area'),
    ].filter((l) => l.amount > 0).map((l) => ({ ...l, services: Math.min(l.services, l.amount), craftsmen: Math.min(l.craftsmen, l.amount) }))
    if (sheet.length) saveStatement(db, c, { objectId: house, from: makeDate(y, 1, 1), to: makeDate(y, 12, 31), data: { lines: sheet, co2: { kg: 7_280, cost: 47_600 }, advances: {}, reserve: { opening: 0, interest: 0, spent: 0 }, assets: [] } })

    const weg = object({ kind: 'weg', name: 'WEG Gartenweg 5', street: 'Gartenweg 5', cost1: 'G5', bank: null, books: 0, heatShare: 70, since: makeDate(y, 1, 1) })
    const owners = ([['Wohnung 1', 'Erdgeschoss', 96, 380, 'Petra Lindner'], ['Wohnung 2', 'Obergeschoss', 84, 330, 'Kern, Thomas und Lena'], ['Wohnung 3', 'Dachgeschoss', 73, 290, 'Dr. Yusuf Aksoy']] as const).map(([nr, name, area, mea, who]) => ({ id: unit(weg, nr, name, area, mea), mea, who }))
    for (const o of owners) lease(o.id, person(o.who, 'Gartenweg 5'), makeDate(y - 5, 1, 1), [0, Math.round((o.mea * 4_540_00) / 12_000), 0, 0, Math.round((o.mea * 3_000_00) / 12_000)], { persons: 2 })
    for (const month of months) postDues(db, c, month, userId, weg)
    const plan = (factor: number) => JSON.stringify([['Gebäudeversicherung', 1_480_00], ['Wasser und Abwasser', 1_260_00], ['Müllabfuhr', 420_00], ['Hausreinigung', 960_00], ['Kontoführung', 120_00], ['Kleine Instandhaltung', 300_00]].map(([text, amount]) => ({ text, amount: Math.round((Number(amount) * factor) / 1_000) * 1_000, key: 'mea', unitId: null })))
    db.insert('estatePlans', { clientId: c.id, objectId: weg, year: y, lines: plan(1), reserve: 3_000_00, decidedOn: makeDate(y - 1, 11, 18) })
    db.insert('estatePlans', { clientId: c.id, objectId: weg, year: y + 1, lines: plan(1.04), reserve: 3_600_00, decidedOn: null })
    const wegLine = (id: string, kind: number | null, text: string, amount: number, labour = 0) => ({ id, kind, text, amount, key: 'mea' as const, unitId: null, services: kind === 9 ? labour : 0, craftsmen: kind === null ? labour : 0 })
    saveStatement(db, c, {
      objectId: weg, from: makeDate(y, 1, 1), to: makeDate(y, 12, 31),
      data: {
        lines: [wegLine('a', 13, 'Gebäudeversicherung', 1_524_80), wegLine('b', 2, 'Wasser und Abwasser', 1_318_40), wegLine('d', 8, 'Müllabfuhr', 431_60), wegLine('e', 9, 'Hausreinigung', 960_00, 960_00), wegLine('f', null, 'Kontoführung', 118_80), wegLine('g', null, 'Kleine Instandhaltung', 342_70, 205_00)],
        co2: null, advances: {}, reserve: { opening: 18_460_00, interest: 92_30, spent: 1_785_00 }, assets: [{ text: 'Girokonto der Gemeinschaft', amount: 1_214_60 }, { text: 'Offene Rechnung der Stadtwerke', amount: -286_40 }],
      },
    })
    const lock = addMonths(`${end.slice(0, 7)}-01`, -1)
    for (const b of db.all<Batch>(`SELECT * FROM batches WHERE clientId = ? AND status = 'open' AND origin IN ('manual', 'invoices') AND "end" < ? ORDER BY start, id`, [c.id, lock])) commitBatch(db, c.id, b.id, userId)
  })
}
