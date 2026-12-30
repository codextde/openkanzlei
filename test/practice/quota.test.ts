import { beforeAll, describe, expect, test } from 'bun:test'
import { berlinToUtc, calendar, foldLine } from '../../src/core/practice/ics.ts'
import { demandDue, quotaProgress } from '../../src/core/practice/quota.ts'
import { addDays, today } from '../../src/core/dates.ts'
import { deadlineFeed, setDeadline } from '../../src/server/modules/practice/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => {
  w = await world()
})

describe('early demand of a return', () => {
  test('§ 149 Abs. 4 Satz 2, § 122 Abs. 2 AO: four months from the fourth day after posting', () => expect(demandDue(2025, '2026-08-03', 'BW')).toEqual({ served: '2026-08-07', due: '2026-12-07' }))
  test('§ 108 Abs. 3 AO: a Saturday becomes the Monday after', () => expect(demandDue(2025, '2026-08-12', 'BW', { delivery: 'served' }).due).toBe('2026-12-14'))
  test('§ 149 Abs. 4 Satz 6 AO: not before 31 July, the date for people without an adviser', () => expect(demandDue(2025, '2026-02-02', 'BW').due).toBe('2026-07-31'))
  // 28 February 2027 is a Sunday.
  test('§ 149 Abs. 3 AO: an order never lengthens the usual time', () => expect(demandDue(2025, '2026-12-21', 'BW').due).toBe('2027-03-01'))
})

test('§ 149 Abs. 6 AO: shares are rounded up to whole returns and counted on their date', () => {
  const filed = ['2026-07-10', '2026-09-30', '2026-10-01', '2026-12-29', ...Array<null>(6).fill(null)]
  expect(quotaProgress(filed, [{ date: '2026-12-31', percent: 75 }, { date: '2026-09-30', percent: 25 }, { date: '2026-06-30', percent: 10 }], '2026-12-30')).toEqual([
    { date: '2026-06-30', percent: 10, needed: 1, filed: 0, missing: 1, state: 'missed' },
    { date: '2026-09-30', percent: 25, needed: 3, filed: 2, missing: 1, state: 'missed' },
    { date: '2026-12-31', percent: 75, needed: 8, filed: 4, missing: 4, state: 'open' },
  ])
})

describe('returns of a tax year', () => {
  const year = Number(today().slice(0, 4)) - 1
  const usual = `${year + 2}-02-26`
  const book = (clientId: number, kind: string) => setDeadline(w.db, { clientId, kind: 'return', title: `${kind} ${year}`, due: usual, ref: `return:${clientId}:${kind}:${year}` })

  test('§ 149 Abs. 4 Satz 7 AO: an order moves every return of the client for that year, taking it back restores the date', async () => {
    const client = testClient(w.db)
    const other = testClient(w.db)
    const ids = [book(client.id, 'kst'), book(client.id, 'gewst'), book(other.id, 'kst')]
    const before = setDeadline(w.db, { clientId: client.id, kind: 'return', title: 'früher', due: usual, ref: `return:${client.id}:kst:${year - 1}` })
    const notice = addDays(today(), -150)
    const { id, due } = await w.call('practice.saveDemand', { clientId: client.id, taxYear: year, notice, delivery: 'served', reason: 'late' })
    const days = () => [...ids, before].map((x) => w.db.value<string>('SELECT due FROM deadlines WHERE id = ?', [x]))
    expect(due < usual).toBe(true)
    expect(days()).toEqual([due, due, usual, usual])
    const board = await w.call('practice.returnsBoard', { taxYear: year })
    expect(board.returns.find((r: { id: number }) => r.id === ids[0])).toMatchObject({ demandId: id })
    // The taxes module repeats the usual date; the order stays.
    book(client.id, 'kst')
    expect(days()[0]).toBe(due)
    await w.call('practice.removeDemand', { id, reason: 'Anordnung aufgehoben' })
    expect(days()).toEqual([usual, usual, usual, usual])
  })

  test('§ 149 Abs. 6 Satz 2 AO: no random selection where a quota is agreed', async () => {
    await w.call('practice.saveQuota', { taxYear: year, milestones: [{ date: `${year + 1}-09-30`, percent: 40 }, { date: usual, percent: 100 }] })
    const client = testClient(w.db)
    book(client.id, 'kst')
    await expect(w.call('practice.saveDemand', { clientId: client.id, taxYear: year, notice: addDays(today(), -10), delivery: 'post', reason: 'random' })).rejects.toThrow('Satz 2')
    await expect(w.call('practice.saveQuota', { taxYear: year, milestones: [{ date: usual, percent: 40 }, { date: `${year + 1}-09-30`, percent: 80 }] })).rejects.toThrow('steigen')
  })

  test('§ 109 Abs. 2 AO: one letter per client for several returns, the answer moves them all', async () => {
    const client = testClient(w.db, { taxNumber: '9198012310012', taxOffice: '9198' })
    const ids = [book(client.id, 'kst'), book(client.id, 'gewst')]
    const until = `${year + 2}-04-30`
    const { letters } = await w.call('practice.extendReturns', { ids, until, reason: 'Der Mandant liegt seit Januar im Krankenhaus.' })
    expect(letters).toHaveLength(1)
    const letter = await w.call('practice.postItem', { id: letters[0] })
    expect(letter.body).toContain('ohne Verschulden')
    expect(letter.body).toContain(`gewst ${year}`)
    await w.call('practice.answerExtensions', { ids, granted: true, until })
    for (const id of ids) expect((await w.call('practice.deadline', { id })).row).toMatchObject({ due: until, extensionState: 'granted' })
  })
})

describe('calendar', () => {
  test('RFC 5545, 3.1: lines of at most 75 octets, umlauts stay whole', () => {
    const line = `SUMMARY:${'Prüfung für Müller & Söhne '.repeat(6)}`
    const folded = foldLine(line)
    for (const part of folded.split('\r\n')) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75)
    expect(folded.replaceAll('\r\n ', '')).toBe(line)
  })
  test('RFC 5545, 3.3.11: commas, semicolons, backslashes and line breaks are escaped', () => {
    const text = calendar('Fristen', [{ uid: 'a@x', at: '2026-12-31', title: 'Einspruch, Kern; Teil 1\\2', text: 'eins\nzwei' }], '2026-12-29T10:00:00.000Z')
    expect(text).toContain('SUMMARY:Einspruch\\, Kern\\; Teil 1\\\\2\r\nDESCRIPTION:eins\\nzwei\r\n')
    expect(text).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n')
  })
  test('Berlin is one hour ahead in winter and two in summer', () => expect([berlinToUtc('2026-12-31T10:30'), berlinToUtc('2026-07-01T10:30'), berlinToUtc('2026-03-29T03:30')]).toEqual(['2026-12-31T09:30:00', '2026-07-01T08:30:00', '2026-03-29T01:30:00']))

  test('the link works without signing in, shows only what the person may see, and dies with a new one', async () => {
    const client = testClient(w.db, { name: 'Geheim & Co. GmbH' })
    setDeadline(w.db, { clientId: client.id, kind: 'zm', title: 'ZM Probe', due: addDays(today(), 5), ref: 'feed:1' })
    deadlineFeed(() => [{ uid: 'hearing-1', at: `${addDays(today(), 3)}T10:30`, title: 'Verhandlung', place: 'Saal 2' }])
    const read = async (path: string) => {
      const r = await w.fetch(path.replace(/^\/api\//, ''), { headers: { cookie: '' } })
      return { status: r.status, text: await r.text() }
    }
    const { path } = await w.call('practice.renewCalendar', { scope: 'all', names: true })
    const first = await read(path)
    expect(first.text).toContain('ZM Probe')
    expect(first.text.replaceAll('\r\n ', '')).toContain('Geheim & Co. GmbH')
    expect(first.text).toContain('LOCATION:Saal 2')
    // The token itself is not in the database.
    expect(JSON.stringify(w.db.all('SELECT * FROM calendarFeeds'))).not.toContain(path.split('/').at(-1)!.replace('.ics', ''))
    const next = await w.call('practice.renewCalendar', { scope: 'all', names: false })
    expect((await read(path)).status).toBe(404)
    expect((await read(next.path)).text).not.toContain('Geheim')
    w.db.run('UPDATE users SET active = 0 WHERE id = 1')
    expect((await read(next.path)).status).toBe(404)
    w.db.run('UPDATE users SET active = 1 WHERE id = 1')
    await w.call('practice.stopCalendar')
    expect((await read(next.path)).status).toBe(404)
  })
})
