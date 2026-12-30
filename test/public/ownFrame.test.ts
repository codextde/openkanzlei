import { describe, expect, test } from 'bun:test'
import { readCsv } from '../../src/core/exchange/text.ts'
import { frameOf, frameProblems, type OwnFrame, profileFrom } from '../../src/core/public/frame.ts'
import { reminderFee } from '../../src/core/public/dunning.ts'
import { frameSheets, readFrame } from '../../src/core/public/frameTables.ts'
import { type StateProfile, states } from '../../src/core/public/state.ts'
import { xlsx } from '../../src/core/xlsx.ts'
import { readWorkbook } from '../../src/core/xlsxRead.ts'
import { getClient } from '../../src/server/access.ts'
import { booksOf } from '../../src/server/modules/public/base.ts'
import { requireBudget } from '../../src/server/modules/public/budget.ts'
import { statuteContent } from '../../src/server/modules/public/statute.ts'
import { world, type World } from '../helpers.ts'
import { accountsCsv, formsCsv, productsCsv, values } from './frameSample.ts'
import { order, town } from './town.ts'

const again = (f: OwnFrame): OwnFrame => {
  const file = readFrame(readWorkbook(xlsx(frameSheets(f)))!)
  expect([file.errors, file.loaded]).toEqual([[], ['accounts', 'products', 'forms', 'keys', 'texts']])
  return { state: f.state, name: f.name, accounts: file.parts.accounts!, products: file.parts.products!, forms: file.parts.forms!, values: file.parts.values! }
}
/** Without what a town cannot say in the workbook: life tables, and what the program derives or adds itself. */
const plain = (p: StateProfile) => ({
  ...p, missing: 0, lives: 0, livesSource: 0, own: 0, vat: 0, payroll: 0, ownAccounts: p.ownAccounts.toSorted(), rows: { ...p.rows, currentBeside: p.rows.currentBeside ?? [] },
  finance: p.finance.map((r) => ({ ...r, accounts: r.accounts?.length ? r.accounts : undefined })), areas: p.areas.map((a) => ({ ...a, groups: a.groups.toSorted((x, y) => x.nr.localeCompare(y.nr)) })).toSorted((a, b) => a.nr.localeCompare(b.nr)),
  frame: p.frame.map(({ nr, name, bank, cash }) => ({ nr, name: name.slice(0, 1000), bank, cash })).toSorted((a, b) => a.nr.localeCompare(b.nr)),
})

describe('Rahmen als Datei', () => {
  for (const p of Object.values(states)) test(`${p.name}: aus der Excel-Datei entsteht wieder derselbe Rahmen`, () => {
    expect(frameProblems(p).filter((x) => x.stops)).toEqual([])
    const back = profileFrom(again(frameOf(p)))
    expect(back.problems.filter((x) => x.stops)).toEqual([])
    expect(plain(back.profile)).toEqual(plain(p))
  })
  const nw = frameOf(states.NW!)
  const told = (change: Partial<OwnFrame>) => profileFrom({ ...nw, ...change }).problems.filter((x) => x.stops).map((x) => x.text)
  const row = (form: string, nr: string, change: object) => nw.forms.map((r) => (r.form === form && r.nr === nr ? { ...r, ...change } : r))
  test('die Prüfung findet, was fehlt oder doppelt ist', () => {
    expect(told({ accounts: nw.accounts.filter((a) => a.nr !== '1891') })).toEqual(['Konten mit fester Aufgabe, Bank: Das Konto 1891 gibt es nicht.'])
    expect(told({ forms: row('assets', '2.4', { accounts: [] }) })[0]).toContain('keinen Platz in der Bilanz: 1891, 1892, 1893, 1899')
    expect(told({ forms: row('result', '11', { accounts: ['50', '40'] }) }).join()).toContain('Ergebnis: Diese Kontengruppen stehen in zwei Zeilen: 40')
    expect(told({ forms: row('result', '17', { of: ['11', '12', '13', '14', '16'] }) }).join()).toContain('nicht im Jahresergebnis ankommt: 53')
    expect(told({ forms: row('finance', '9', { of: ['1', '99'] }) }).join()).toContain('Zeile 9: Die Summe nennt die Zeile 99')
    expect(told({ accounts: [...nw.accounts, { nr: '6111', name: 'x' }] }).join()).toContain('Doppelte Kontonummern: 6111')
    expect(told({ values: { ...nw.values, 'classes.asset': '' } }).join()).toContain('„Aktiva“ fehlt')
    expect(told({ values: { ...nw.values, 'fee.kind': 'Stufen', 'fee.steps': 'fünf Euro' } }).join()).toContain('„fünf Euro“ ist nicht lesbar')
  })
  test('jeder übergeordnete Posten muss da sein, auch in der Mitte', () => {
    for (const nr of ['1', '1.2', '1.2.3']) expect(told({ forms: nw.forms.filter((r) => !(r.form === 'assets' && r.nr === nr)) }).join()).toContain(`Aktiva: Diese übergeordneten Posten fehlen: ${nr}.`)
  })
  test('Stufen der Mahngebühr: in jeder Reihenfolge, aber nicht ohne die letzte', () => {
    const made = (steps: string) => profileFrom({ ...nw, values: { ...nw.values, 'fee.kind': 'Stufen', 'fee.steps': steps } })
    for (const [steps, fees] of [['100 = 5; 500 = 9,50; darüber = 20', [5_00, 9_50, 20_00]], ['500 = 9,50; darüber = 20; 100 = 5', [5_00, 9_50, 20_00]], ['darüber = 20; 100 = 5', [5_00, 20_00, 20_00]]] as const) {
      const { profile, problems } = made(steps)
      expect(problems.filter((x) => x.stops)).toEqual([])
      expect([50_00, 300_00, 800_00].map((claim) => reminderFee(claim, profile.dunning, false))).toEqual([...fees])
    }
    const said = (steps: string) => made(steps).problems.filter((x) => x.stops).map((x) => x.text).join()
    expect(said('100 = 5; 500 = 9,50')).toContain('Die letzte Stufe fehlt')
    expect(said('100 = 5; 100 = 6; darüber = 20')).toContain('„100“ steht zweimal')
  })
  test('ohne führende Nullen landet ein Konto unter einer falschen Nummer, das wird gesagt', () => {
    const notes = (nr: (nr: string) => string) => readFrame([{ name: '', rows: [['Konto', 'Bezeichnung'], ...nw.accounts.map((a) => [nr(a.nr), a.name])] }]).notes.join()
    for (const more of ['', '00', '0000']) {
      expect(notes((nr) => String(Number(nr + more)))).toContain('Kein Konto beginnt mit 0')
      expect(notes((nr) => nr + more)).not.toContain('Kein Konto beginnt mit 0')
    }
  })
  test('Kontenliste eines anderen Programms: Unterkonten werden zusammengefasst, Überschriften bleiben draußen', () => {
    const file = readFrame([{ name: '', rows: readCsv(accountsCsv, ';') }])
    expect(file.errors).toEqual([])
    expect(file.parts.accounts!.find((a) => a.nr === '6200')).toEqual({ nr: '6200', name: 'Laufende Kosten' })
    expect(file.parts.accounts!.some((a) => a.nr.length !== 4)).toBe(false)
    expect(file.notes.join()).toContain('Unterkonten')
    expect(readFrame([{ name: '', rows: [['Datum', 'Betrag'], ['1', '2']] }]).notes.join()).toContain('Keine Überschriften')
  })
})

/** Loads the invented state step by step, as the page does it. */
async function load(w: World, clientId: number, last = true): Promise<void> {
  const send = async (name: string, text: string) => {
    const form = new FormData()
    form.append('file', new File([text], name))
    const response = await w.fetch(`public/${clientId}/frame`, { method: 'POST', body: form })
    const body = (await response.json()) as { error?: string; loaded: string[]; notes: string[] }
    if (!response.ok) throw new Error(body.error)
    return body
  }
  await w.call('public.startFrame', { clientId, state: 'TH', base: 'RP' })
  await expect(w.call('public.setUp', { clientId, state: 'own' })).rejects.toThrow('stammen noch aus der Vorlage')
  expect((await send('konten.csv', accountsCsv)).loaded).toEqual(['Konten'])
  await expect(w.call('public.setUp', { clientId, state: 'own' })).rejects.toThrow('noch nicht vollständig')
  await send('produkte.csv', productsCsv)
  await send('formulare.csv', formsCsv)
  await expect(send('falsch.csv', 'Formular;Nummer;Bezeichnung;Art\nBilanzen;1;x;')).rejects.toThrow('Formular „Bilanzen“ gibt es nicht')
  // The bank has another number here; the program proposes the account by its name.
  await send('zuordnung.csv', ['Schlüssel;Wert', ...Object.entries(values).filter(([key]) => key !== 'accounts.bank').map(([key, value]) => `${key};"${value}"`)].join('\n'))
  const { problems } = await w.call('public.frame', { clientId })
  expect(problems.map((p: { text: string }) => p.text).slice(0, 2)).toEqual(['Konten mit fester Aufgabe, Bank: Das Konto 1831 gibt es nicht.', 'Konten mit fester Aufgabe, Barkasse: Das Konto 2410 gibt es nicht.'])
  await w.call('public.saveFrameValues', { clientId, values: { 'accounts.bank': '2400' } })
  await w.call('public.addFrameAccount', { clientId, nr: '2410', name: 'Barkasse' })
  await expect(w.call('public.saveFrameValues', { clientId, values: { 'budget.years': 'drei' } })).rejects.toThrow('nicht lesbar')
  if (last) {
    await w.call('public.checkFrame', { clientId, part: 'texts' })
    await w.call('public.setUp', { clientId, state: 'own' })
  }
}

describe('Eine Gemeinde mit eigenem Rahmen', () => {
  test('ein nicht verglichener Teil der Vorlage hält das Einrichten auf', async () => {
    const w = await world()
    await town(w, { state: 'TH', setUp: async (clientId) => {
      await load(w, clientId, false)
      expect((await w.call('public.frame', { clientId })).problems.filter((p: { stops: boolean }) => p.stops)).toEqual([])
      await w.call('public.checkFrame', { clientId, part: 'texts' })
      await w.call('public.setUp', { clientId, state: 'own' })
      expect((await w.call('public.frame', { clientId })).inUse).toBe(true)
    } })
  })

  test('das Recht des Musterlandes bleibt draußen, außer es ist das eigene', async () => {
    const w = await world()
    await town(w, { state: 'HE', setUp: async (clientId) => {
      const laws = async (state: string) => {
        await w.call('public.startFrame', { clientId, state, base: 'NW' })
        return (await w.call('public.frame', { clientId })).fields.find((f: { key: string }) => f.key === 'law')?.value
      }
      expect(await laws('HE')).toBe('')
      expect(await laws('NW')).not.toBe('')
      await w.call('public.setUp', { clientId, state: 'HE' })
    } })
  })

  test('plant, beschließt, bucht, mahnt, schließt ab und trägt vor, von Hand gerechnet', async () => {
    const w = await world()
    const t = await town(w, { state: 'TH', setUp: (clientId) => load(w, clientId), opening: { 1200: 100_000_00, 2400: 50_000_00, 3000: -110_000_00, 3300: -40_000_00 } })
    const { clientId } = t
    const info = await w.call('public.info', { clientId })
    expect([info.own, info.stateName, info.deadlines, info.missing.length > 3]).toEqual([true, 'Thüringen', [], true])
    // Deadlines, wording and fees come from the town.
    await w.call('public.saveFrameValues', { clientId, values: { deadlines: 'Haushaltssatzung vorlegen | Einen Monat vor Beginn des Jahres | § 57 Musterordnung', 'statuteForm.intro': 'Nach § 55 der Musterordnung hat die Gemeindeversammlung {{gemeinde}} am {{tag}} beschlossen:', 'remedy.text': 'Gegen diesen Bescheid können Sie innerhalb eines Monats Widerspruch erheben.', 'fee.kind': 'Stufen', 'fee.steps': '100 = 5; 500 = 9,50; darüber = 20', 'dunning.deadlineDays': '10' } })
    expect((await w.call('public.info', { clientId })).deadlines).toEqual([{ what: 'Haushaltssatzung vorlegen', when: 'Einen Monat vor Beginn des Jahres', law: '§ 57 Musterordnung' }])

    const { id } = await t.clerk.call('public.createBudget', { clientId, year: 2026 })
    await t.clerk.call('public.saveMeasure', { clientId, nr: 'S1', name: 'Ausbau Bachstraße', product: '541', total: 20_000_00 })
    const line = (product: string, account: string, amount: number, measure = '') => ({ product, account, amount, measure })
    await t.clerk.call('public.saveLines', { clientId, budgetId: id, lines: [line('611', '5100', 10_000_00), line('111', '6200', 3_000_00), line('541', '8710', 20_000_00, 'S1'), line('611', '7800', 15_000_00)] })
    expect((await t.clerk.call('public.budget', { clientId, year: 2026 })).totals).toMatchObject({ income: 10_000_00, expenses: 3_000_00, result: 7_000_00, currentIn: 10_000_00, currentOut: 3_000_00, investOut: 20_000_00, loansIn: 15_000_00, change: 2_000_00 })
    await t.chief.call('public.adoptBudget', { clientId, id, adoptedOn: '2026-01-15' })
    const books = booksOf(w.db, getClient(w.db, clientId))
    const text = JSON.stringify(statuteContent(books, requireBudget(books, id)))
    for (const part of ['§ 55 der Musterordnung', 'Laufende Einzahlungen', '10.000,00', '20.000,00', '15.000,00', '15.01.2026']) expect(text).toContain(part)
    expect(text).not.toContain('{{')

    // Taxes of 1,000 paid; costs of 300 paid, 200 still open; road works of 5,000 with a loan of 4,000. The budget stops what it does not cover.
    await order(t, { direction: 'in', date: '2026-02-01', amount: 1_000_00, product: '611', account: '5100' })
    await order(t, { direction: 'out', date: '2026-02-01', amount: 300_00, product: '111', account: '6200' })
    await order(t, { direction: 'out', date: '2026-02-01', due: '2026-12-01', amount: 200_00, product: '111', account: '6200' })
    await order(t, { direction: 'out', date: '2026-03-01', amount: 5_000_00, product: '541', account: '1200', measure: 'S1' })
    await order(t, { direction: 'in', date: '2026-03-01', amount: 4_000_00, product: '611', account: '3300' })
    await expect(order(t, { direction: 'out', date: '2026-04-01', amount: 9_000_00, product: '111', account: '6200' })).rejects.toThrow('Es fehlen')
    for (const i of await t.cashA.call('public.items', { clientId, direction: 'in' })) await t.cashA.call('public.receive', { clientId, date: '2026-03-10', account: '2400', amount: i.open, reference: i.reference })
    const due = (await t.cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-03-31' })) as { id: number }[]
    const run = await t.cashA.call('public.prepareRun', { clientId, direction: 'out', date: '2026-03-31', account: '2400', itemIds: due.map((d) => d.id) })
    await t.cashB.call('public.releaseRun', { clientId, id: run.id })

    const read = async (kind: 'result' | 'finance') => {
      const r = await w.call('public.report', { clientId, year: 2026, kind })
      return (nr: string) => r.rows.find((y: { nr: string }) => y.nr === nr)!.values[3] as number
    }
    const [result, finance] = [await read('result'), await read('finance')]
    expect(['E1', 'E5', 'E7', 'E13'].map(result)).toEqual([1_000_00, 1_000_00, 500_00, 500_00])
    // 1,000 - 300 - 5,000 + 4,000
    expect(['F5', 'F10', 'F14', 'F15', 'F17'].map(finance)).toEqual([1_000_00, 300_00, 5_000_00, 4_000_00, -300_00])
    const sheet = await w.call('public.balanceSheet', { clientId, year: 2026 })
    const value = (side: 'assets' | 'liabilities', place: string) => sheet[side].find((y: { id: string }) => y.id === place).value as number
    expect([value('assets', '1.2'), value('assets', '2.3'), value('liabilities', '1'), value('liabilities', '4.1'), value('liabilities', '4.2'), sheet.gap]).toEqual([105_000_00, 49_700_00, 110_500_00, 44_000_00, 200_00, 0])

    // Reminder with the fee of the town: 120 euros open, 9.50 by the steps.
    await order(t, { direction: 'in', date: '2026-05-01', due: '2026-05-15', amount: 120_00, product: '611', account: '5120' })
    const reminders = await t.cashA.call('public.dueReminders', { clientId, date: '2026-07-01' })
    expect(reminders.map((x: { fee: number }) => x.fee)).toEqual([9_50])

    const { checks } = await w.call('public.closing', { clientId, year: 2026 })
    expect(checks.filter((c: { state: string; key: string }) => c.state === 'error' && !['assets', 'days', 'batches'].includes(c.key))).toEqual([])
    await w.call('clients.addYear', { clientId })
    await w.call('public.carryForward', { clientId, year: 2026 })
    const { balances } = await w.call('public.opening', { clientId, year: 2027 })
    const of = (account: string) => 0 - (balances.find((x: { account: string }) => x.account === account)?.amount ?? 0)
    // Result 500 and the 120 of the dog tax wait for the council.
    expect(['3000', '3030', '3300', '1200'].map(of)).toEqual([110_000_00, 620_00, 44_000_00, -105_000_00])
    const { suggestion } = await w.call('public.closing', { clientId, year: 2027 })
    await t.chief.call('public.useResult', { clientId, date: '2027-06-30', ...suggestion })
    expect((await w.call('public.closing', { clientId, year: 2027 })).waiting).toBe(0)
  })

  test('im Betrieb bleibt der Rahmen vollständig: Konten mit Buchungen lassen sich nicht herausnehmen, neue kommen dazu', async () => {
    const w = await world()
    const t = await town(w, { state: 'TH', setUp: (clientId) => load(w, clientId) })
    const { clientId } = t
    await order(t, { direction: 'out', date: '2026-02-01', amount: 10_00, product: '111', account: '6400' })
    const send = async (text: string) => {
      const form = new FormData()
      form.append('file', new File([text], 'konten.csv'))
      const response = await w.fetch(`public/${clientId}/frame`, { method: 'POST', body: form })
      return (await response.json()) as { error?: string; loaded?: string[] }
    }
    expect((await send(accountsCsv.replace(/64000000;[^\r]*\r\n/, ''))).error).toContain('6400')
    expect((await send(accountsCsv.replace('66000000;Zinsen;0', '66000000;Zinsen für Darlehen;0\r\n66100000;Bankgebühren;0'))).loaded).toEqual(['Konten'])
    expect(w.db.one('SELECT name FROM accountOverrides WHERE clientId = ? AND nr = ?', [clientId, '6610'])).toEqual({ name: 'Bankgebühren' })
    // What the town added itself is still there.
    expect((await w.call('public.frame', { clientId })).extra).toEqual([{ nr: '2410', name: 'Barkasse', mark: 'Zusatz' }])
    await expect(w.call('public.dropFrame', { clientId })).rejects.toThrow('in Gebrauch')
    const file = await w.fetch(`public/${clientId}/frame.xlsx`)
    expect(readWorkbook(new Uint8Array(await file.arrayBuffer()))!.map((s) => s.name)).toEqual(['Konten', 'Produkte', 'Formulare', 'Zuordnung', 'Wortlaut'])
    await w.call('public.setUpVat', { clientId, method: 'soll', period: 'quarter', extension: false, product: '111', received: '7510', refunded: '7510', paid: '8200', remitted: '8200' })
    expect((await w.call('public.townVat', { clientId, year: 2026 })).accounts.map((a: { nr: string }) => a.nr)).toEqual(['2280', '3430', '3431', '3432', '2281'])
  })
  test('im Betrieb behält ein benutztes Konto seine Gruppe, und abgeschlossene Jahre bleiben, wie sie sind', async () => {
    const w = await world()
    const t = await town(w, { state: 'TH', setUp: (clientId) => load(w, clientId) })
    const { clientId } = t
    await order(t, { direction: 'out', date: '2026-02-01', amount: 10_00, product: '111', account: '6400' })
    await order(t, { direction: 'in', date: '2026-02-01', amount: 30_00, product: '111', account: '5300' })
    /** Loads the workbook again with changed cells: [sheet, first cells of the row, column, new value]. */
    const change = async (...cells: [string, string[], number, string][]) => {
      const sheets = readWorkbook(new Uint8Array(await (await w.fetch(`public/${clientId}/frame.xlsx`)).arrayBuffer()))!
      for (const [sheet, start, column, value] of cells) sheets.find((s) => s.name === sheet)!.rows.find((r) => start.every((cell, i) => r[i] === cell))![column] = value
      const form = new FormData()
      form.append('file', new File([xlsx(sheets.map(({ name, rows: [head, ...rows] }) => ({ name, columns: head!.map((label) => ({ label })), rows }))) as BlobPart], 'rahmen.xlsx'))
      return (await (await w.fetch(`public/${clientId}/frame`, { method: 'POST', body: form })).json()) as { error?: string; loaded?: string[] }
    }
    const value = async (nr: string) => (await w.call('public.report', { clientId, year: 2026, kind: 'result' })).rows.find((r: { nr: string }) => r.nr === nr).values[3]
    // An account for receivables with bookings becomes a debt.
    const claims = w.db.value<string>("SELECT account FROM postings WHERE clientId = ? AND account LIKE '21%' LIMIT 1", [clientId])!
    expect((await change(['Zuordnung', ['classes.liability'], 2, `3, ${claims}`], ['Formulare', ['Passiva', '4.2'], 4, `34, ${claims}`], ['Formulare', ['Aktiva', '2.1'], 4, ['2100', '2110', '2120', '2130', '2140', '2190'].filter((nr) => nr !== claims).join(', ')])).error).toContain(`andere Kontengruppe legen: ${claims}`)

    // Another row of the same statement is fine while the year is open.
    const moved: Parameters<typeof change> = [['Formulare', ['Ergebnis', 'E9'], 4, ''], ['Formulare', ['Ergebnis', 'E10'], 4, '64, 65']]
    expect((await change(...moved)).error).toBeUndefined()
    expect([await value('E9'), await value('E10')]).toEqual([0, 10_00])
    w.db.run("UPDATE fiscalYears SET status = 'closed' WHERE clientId = ?", [clientId])
    expect((await change(['Formulare', ['Ergebnis', 'E9'], 4, '64'], ['Formulare', ['Ergebnis', 'E10'], 4, '65'])).error).toContain('Das abgeschlossene Jahr 2026 würde sich ändern: Ergebnisrechnung, Zeile E10; Ergebnisrechnung, Zeile E9')
    expect([await value('E9'), await value('E10')]).toEqual([0, 10_00])
    // Words and accounts nobody has used may still change.
    expect((await change(['Formulare', ['Ergebnis', 'E10'], 2, 'Zuschüsse und Sonstiges'], ['Formulare', ['Ergebnis', 'E11'], 4, ''], ['Formulare', ['Ergebnis', 'E6'], 4, '61, 66'])).error).toBeUndefined()
  })
  test('ohne Recht kommt niemand an den Rahmen', async () => {
    const w = await world()
    const t = await town(w)
    w.db.run('UPDATE clientAccess SET perms = ? WHERE userId = ?', [JSON.stringify({ rewe: 'write' }), t.clerk.id])
    await expect(t.clerk.call('public.startFrame', { clientId: t.clientId, state: 'TH', base: 'NW' })).rejects.toThrow()
    expect((await t.clerk.fetch(`public/${t.clientId}/frame.xlsx`)).status).toBe(400)
  })
})
