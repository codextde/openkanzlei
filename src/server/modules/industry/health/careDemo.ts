import { addMonths, daysInMonth, endOfMonth } from '../../../../core/dates.ts'
import { careOffset, extraOffset, healthNr } from '../../../../core/industry/health/accounts.ts'
import { centersFor } from '../../../../core/industry/health/costing.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { getClient } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { demoEnd, demoIban, demoYear, random } from '../../../demo.ts'
import { captureEntry } from '../../assets/capture.ts'
import { saveGrant } from '../../assets/grants.ts'
import { saveAsset } from '../../assets/register.ts'
import { bookDepreciation } from '../../assets/service.ts'
import type { AssetInput } from '../../assets/types.ts'
import { addFiscalYear, createClient, fiscalYears } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { savePackSettings } from '../store.ts'
import type { Activate } from '../types.ts'
import { healthSettings } from './settings.ts'

/** Pflegehaus Lindenhof: a home with 34 places, beds paid in part by the state and a bus by a foundation, costs on the centres of annex 5. */
export function careDemo(db: Db, activatePack: Activate): void {
  db.tx(() => {
    const y = demoYear()
    const end = demoEnd()
    const r = random(47)
    const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
    const start = `${y - 1}-01-01`
    const id = createClient(db, {
      number: 10061, name: 'Pflegehaus Lindenhof, Inh. Sabine Krug', legalForm: 'einzelunternehmen', chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: start, state: 'BW', street: 'Lindenallee 14', zip: '74523', city: 'Schwäbisch Hall',
      email: 'verwaltung@pflegehaus-lindenhof.example', phone: '0791 5550660', contact: 'Sabine Krug', industry: 'Pflegeheim', taxNumber: '9198011310088', taxOffice: '9198', bankName: 'Sparkasse', iban: demoIban('62250030', 5550990), bic: 'SOLADES1SHA', since: `${y - 7}-01-01`,
    })
    addFiscalYear(db, id, `${y}-01-01`)
    const c = getClient(db, id)
    activatePack(db, c, 'health', userId)
    savePackSettings(db, id, 'health', { ...healthSettings(db, c), care: 'voll', places: 34, otherGivers: ['Bürgerstiftung Kochertal'], weights: [1, 1.3, 1.8, 2.3, 2.6] })
    for (const x of centersFor(['voll'])) db.insert('costCenters', { clientId: id, dimension: 1, nr: x.nr, name: x.name })

    const nr = (n: number) => healthNr('skr04', n)
    const open = (account: string, euro: number, side: 'S' | 'H'): EntryInput => ({ date: start, amount: euro * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })
    post(db, id, [open('0240', 1_320_000, 'S'), open('1800', 148_000, 'S'), open('3160', 760_000, 'H'), open('2010', 630_000, 'H'), open('3300', 26_000, 'H'), open(nr(103), 52_000, 'H')], { userId, origin: 'opening' })

    const days = [2, 212, 388, 251, 104]
    const rates = [52, 71, 88, 106, 114]
    const entries: EntryInput[] = []
    for (let m = 0; m < 24; m++) {
      const month = `${y - 1 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`
      const last = endOfMonth(`${month}-01`)
      if (last > end) break
      const share = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5))) / 31
      const stay = days.map((d) => Math.max(0, Math.round((d + r.int(-6, 6)) * share)))
      db.insert('healthDays', { clientId: id, month, places: 34, days: JSON.stringify(stay) })
      const all = stay.reduce((a, b) => a + b, 0)
      const earn = (n: number, amount: number, text: string) => void (amount > 0 && entries.push({ date: last, amount, side: 'S', account: '1800', contra: nr(n), text }))
      stay.forEach((d, g) => earn(careOffset('voll', g + 1), d * rates[g]! * 100, `Pflegeleistungen Pflegegrad ${g + 1}`))
      earn(extraOffset('betreuung', 'voll'), all * 6_10, 'Zusätzliche Betreuung')
      earn(extraOffset('unterkunft', 'voll'), all * 31_40, 'Unterkunft und Verpflegung')
      earn(extraOffset('investition', 'voll'), all * 15_20, 'Investitionskosten')
      const spend = (account: string, euro: number, text: string, cost1: string) => entries.push({ date: last, amount: Math.round(euro * (0.96 + r.next() * 0.08)) * 100, side: 'S', account, contra: '1800', text, cost1 })
      ;([[2, 9_800], [3, 24_600], [4, 20_100], [5, 9_700]] as const).forEach(([g, euro]) => spend('6020', euro, `Gehälter Wohnbereich, Pflegegrad ${g}`, `95${g - 1}`))
      spend('6020', 5_900, 'Gehälter Betreuung', '970')
      spend('6020', 9_300, 'Gehälter Leitung und Verwaltung', '902')
      spend('6110', 15_800, 'Sozialabgaben', '902')
      spend('6090', 640, 'Fahrtkosten Mitarbeiter', '905')
      spend('6020', 7_400, 'Gehälter Küche', '911')
      spend(nr(85), 9_600, 'Lebensmittel', '911')
      spend('5900', 5_200, 'Reinigungsdienst', '914')
      spend('5900', 3_100, 'Wäscherei', '910')
      spend(nr(87), 3_900, 'Pflegebedarf', '952')
      spend('6325', 5_700, 'Strom, Gas und Wasser', '915')
      spend('7320', 2_700, 'Zinsen Hausdarlehen', '900')
      spend('6400', 1_150, 'Versicherungen', '902')
    }
    entries.push({ date: `${y - 1}-04-02`, amount: 40_000_00, side: 'S', account: '1800', contra: '2180', text: 'Einlage Sabine Krug' })
    post(db, id, entries.sort((a, b) => a.date.localeCompare(b.date)), { userId, origin: 'manual' })

    saveAsset(db, id, { number: '1', name: 'Haus Lindenallee 14', account: '0240', acquired: `${y - 7}-01-01`, cost: 1_500_000_00, cost1: '900', takeoverDate: start, plans: { hgb: { method: { kind: 'linear', months: 600 }, takeover: { value: 1_320_000_00 } } } })
    const paid = (date: string, euro: number, account: string, text: string): EntryInput => ({ date, amount: euro * 100, side: 'S', account, contra: '1800', text })
    const [bedsPaid, busPaid] = post(db, id, [paid(`${y - 1}-03-01`, 85_000, '0635', '34 Pflegebetten'), paid(`${y - 1}-09-01`, 54_000, '0520', 'Bus mit Rampe')], { userId, origin: 'manual' })
    const bought = (entryId: number, input: AssetInput) => captureEntry(db, c, { entryId, account: input.account, assets: [input] }, userId).assetIds[0]!
    const beds = bought(bedsPaid!, { number: '2', name: '34 Pflegebetten', account: '0635', acquired: `${y - 1}-03-01`, cost: 85_000_00, cost1: '900', plans: { hgb: { method: { kind: 'linear', months: 120 } } } })
    const bus = bought(busPaid!, { number: '3', name: 'Bus mit Rampe', account: '0520', acquired: `${y - 1}-09-01`, cost: 54_000_00, cost1: '912', plans: { hgb: { method: { kind: 'linear', months: 72 } } } })
    saveGrant(db, c, { assetId: beds, date: `${y - 1}-03-01`, amount: 34_000_00, method: 'special', giver: 'Landesförderung Pflege', note: '40 % der Anschaffungskosten', contra: '1800' }, userId)
    saveGrant(db, c, { assetId: bus, date: `${y - 1}-09-01`, amount: 18_000_00, method: 'special', giver: 'Bürgerstiftung Kochertal', note: null, contra: '1800' }, userId)
    const full = endOfMonth(end) === end ? end : endOfMonth(addMonths(`${end.slice(0, 7)}-01`, -1))
    for (const fy of fiscalYears(db, id)) if (full > fy.start) bookDepreciation(db, id, fy.id, fy.end <= full ? { userId } : { mode: 'month', to: full, userId })
  })
}
