import { endOfMonth, makeDate } from '../../../../core/dates.ts'
import { at, churchNr } from '../../../../core/industry/church/accounts.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { getClient } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { demoEnd, demoIban, demoYear, random } from '../../../demo.ts'
import { addFiscalYear, createClient, fiscalYears } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { savePackSettings } from '../store.ts'
import type { Activate } from '../types.ts'
import { takeAssets } from './assets.ts'
import { bookMovement } from './capital.ts'
import { bookShifts } from './shifts.ts'

/** A small invented foundation: a rented house and securities, one gift to the Grundstock, two regroupings. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  db.tx(() => {
    const y = demoYear()
    const end = demoEnd()
    const r = random(29)
    const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
    const start = `${y - 1}-01-01`
    const id = createClient(db, {
      number: 10008, name: 'Jugendstiftung Kocherwiesen', legalForm: 'stiftung', chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: start, state: 'BW',
      street: 'Mühlgasse 4', zip: '74523', city: 'Schwäbisch Hall', email: 'vorstand@jugendstiftung-kocherwiesen.example', contact: 'Ruth Ebner', industry: 'Rechtsfähige Stiftung', taxNumber: '9198011310061', taxOffice: '9198', bankName: 'Sparkasse', iban: demoIban('62250030', 5550880), bic: 'SOLADES1SHA', since: `${y - 6}-05-04`,
    })
    addFiscalYear(db, id, `${y}-01-01`)
    const client = getClient(db, id)
    activatePack(db, client, 'church', userId)
    savePackSettings(db, id, 'church', { body: 'stiftung', foundedOn: `${y - 6}-05-04`, until: null, shiftsExcluded: false, goal: 'real', index: {} })
    const nr = (n: number) => churchNr('skr04', n)
    const move = (date: string, kind: string, euro: number, giver: string | null, note: string | null = null) => ({ id: db.insert('churchCapital', { clientId: id, date, kind, amount: euro * 100, giver, note }), date, kind, amount: euro * 100, giver, note })
    move(`${y - 6}-05-04`, 'stiftung', 500_000, 'Eheleute Ebner', 'Mietshaus Mühlgasse und Bankguthaben')
    move(`${y - 4}-11-18`, 'zustiftung', 60_000, 'Nachlass Kübler')
    move(`${y - 3}-12-31`, 'zufuehrung', 15_000, null, 'Überschuss der Vermögensverwaltung')

    const opening = ([['0240', 330_000, 'S'], ['0900', 265_000, 'S'], ['1800', 38_400, 'S'], [nr(at.founding), 500_000, 'H'], [nr(at.additions), 60_000, 'H'], [nr(at.allotted), 15_000, 'H'], [nr(at.preservation), 48_000, 'H'], ['2970', 10_400, 'H']] as const).map(([account, euro, side]): EntryInput => ({ date: start, amount: euro * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' }))
    post(db, id, opening, { userId, origin: 'opening' })

    const entries: EntryInput[] = []
    const add = (date: string, side: 'S' | 'H', contra: string, euro: number, text: string) => void (date <= end && entries.push({ date, amount: Math.round(euro * 100), side, account: '1800', contra, text }))
    for (let m = 0; m < 24; m++) {
      const day = (d: number) => makeDate(y - 1 + Math.floor(m / 12), (m % 12) + 1, d)
      add(day(3), 'S', nr(22), 2_150, 'Miete Mühlgasse')
      add(day(15), 'H', nr(27), 180 + r.int(0, 60), 'Geschäftsstelle')
      if (m % 3 === 2) add(day(28), 'S', nr(20), 1_780 + r.int(0, 260), 'Ausschüttung Fonds')
      if (m % 6 === 4) add(day(20), 'H', nr(25), 7_500, 'Förderung Jugendwerkstatt')
      if (m % 4 === 1) add(day(11), 'H', nr(26), 1_200, 'Stipendium')
      if (m % 12 === 10) add(endOfMonth(day(1)), 'H', nr(28), 940, 'Depotgebühren')
    }
    const shift = (date: string, name: string, book: number, proceeds: number, costs: number) => {
      if (date > end) return
      db.insert('churchShifts', { clientId: id, date, name, book: book * 100, proceeds: proceeds * 100, costs: costs * 100 })
      add(date, 'S', '0900', book, `Verkauf ${name}`)
      const gain = proceeds - costs - book
      add(date, gain > 0 ? 'S' : 'H', nr(gain > 0 ? at.shiftGain : at.shiftLoss), Math.abs(gain), `Ergebnis ${name}`)
      add(date, 'H', '0900', book, 'Kauf Fonds für Anleihen')
    }
    shift(`${y - 1}-09-16`, 'Aktienfonds Welt', 62_000, 74_350, 120)
    shift(`${y}-03-10`, 'Unternehmensanleihe', 25_000, 23_200, 40)
    post(db, id, entries, { userId, origin: 'bank' })
    const gift = { ...move(`${y}-06-22`, 'zustiftung', 20_000, 'Bürgergabe Sommerfest'), kind: 'zustiftung' as const }
    if (gift.date <= end) bookMovement(db, client, gift, '1800', userId)
    const last = fiscalYears(db, id).find((fy) => fy.start === start)!
    bookShifts(db, client, last, userId)
    takeAssets(db, client, last)
    db.run("UPDATE churchAssets SET market = 610000 * 100, name = 'Mietshaus Mühlgasse 4' WHERE clientId = ? AND kind = 'land'", [id])
    db.run("UPDATE churchAssets SET market = 281300 * 100, name = 'Wertpapierdepot' WHERE clientId = ? AND kind = 'securities'", [id])
  })
}
