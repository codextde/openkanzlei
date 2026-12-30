/**
 * Arbeitsbescheinigung for the law between states (§ 312a SGB III). Expected values: record DSEU of 01.01.2025 and
 * Verfahrensbeschreibung BEA of 01.09.2026, sections DBEZ, DBEE, DBFZ and DBKU, counted by hand.
 */
import { beforeAll, expect, test } from 'bun:test'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { agencyPerson, all, only } from './bea.ts'

let w: World
beforeAll(async () => void (w = await world()))
const months = (p: ReturnType<typeof agencyPerson>, from: number, to: number) => {
  for (let m = from; m <= to; m++) p.lock(`2026-${String(m).padStart(2, '0')}`, m === 11 ? [{ nr: '2000', amount: 4_000_00 }] : [])
}

test('dismissed, with vacation paid out: gross pay of the months in the letter, average hours, the end', async () => {
  const p = agencyPerson(w, { start: '2026-01-01', end: '2026-12-31' })
  await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-07-01', patch: { week: [8, 8, 8, 8, 0, 0, 0], salary: 3_200_00 } })
  setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-03-16', end: '2026-03-20' })
  months(p, 1, 11)
  p.lock('2026-12', [{ nr: '2060', amount: 700_00 }])
  const v = await p.written('workAbroad', '2026-03-01', '2026-12-31', {
    left: '2026-12-31', endedBy: '1', givenOn: '2026-10-28', lawsuit: 'U', notice: 4, noticeUnit: '3', noticeTo: '3', limited: 'N', offer: false, conduct: false,
    benefits: 'J', severance: 'N', paidOn: 'N', vacationPaid: 'J', vacationUntil: '2027-01-07', vacationDays: 5, waived: '0',
  })
  expect(v).toMatchObject({ ke: 'DSEU', vernr: '04', avbeg: '20260101', mmab: 'N', mmsa: 'J', mmku: 'J' })
  // 22 working days in March, five without pay: two spells, as in the example of the DBEE; 4,000.00 less 5 of 22 days.
  const pays = all(v, 'DBEE').map((x) => [x.monatbegeu, x.monatendeu, x.gsbreglfeu, x.gsbregsoeu])
  expect(pays.slice(0, 3)).toEqual([['20260301', '20260315', '0000181818', '0000000000'], ['20260321', '20260331', '0000127273', '0000000000'], ['20260401', '20260430', '0000400000', '0000000000']])
  expect(pays.slice(-2)).toEqual([['20261101', '20261130', '0000320000', '0000400000'], ['20261201', '20261231', '0000320000', '0000000000']])
  expect(all(v, 'DBFZ')).toMatchObject([{ fehlbeg: '20260316', fehlart: '09', fehlend: '20260320' }])
  // Neither the miners' insurance nor its beginning belongs into this certificate (DBSA027).
  expect(only(v, 'DBSA')).toMatchObject({ knapprv: '', knapprvbeg: '00000000' })
  // March to June are 122 days with 40 hours on five days, July to December 184 days with 32 hours on four.
  expect(all(v, 'DBEZ')).toMatchObject([
    { azwoech: '4000', azaegr: '00', azduwoech: '3519', atduwoe: '440' }, { azwoech: '3200', azaegr: '05', azaebeg: '20260701', azduwoech: '0000', atduwoe: '000' },
  ])
  expect(only(v, 'DBKU')).toMatchObject({
    avend: '20261231', bvend: '20261231', avbfr: 'N', avkueam: '20261028', avkuedu: '1', avkuebetr: 'N', avkueschukl: 'U', avkueal: 'N', avenlz: 'J', abf: 'N', abfhoe: '0000000000',
    bvegen: 'N', avenuag: 'J', urltageav: '005', avenur: '20270107', uaghoe: '0000070000', avverz: '0', kf: '004', kfze: '3', kfbz: '3',
  })
})
test('the letter ends before the job does', async () => {
  const p = agencyPerson(w, { start: '2026-01-01', end: '2026-12-31' })
  months(p, 1, 12)
  const v = await p.written('workAbroad', '2026-02-01', '2026-06-30', { left: '2026-12-31', endedBy: '0', limited: 'J', limitedFirst: '2026-12-31', benefits: 'N', waived: '0' })
  expect(all(v, 'DBEE').map((x) => x.monatbegeu)).toEqual(['20260201', '20260301', '20260401', '20260501', '20260601'])
  expect(only(v, 'DBKU')).toMatchObject({ avend: '20261231', avbfr: 'J', avbfursp: '20261231', avkueam: '00000000', avkuedu: '0' })
})
test('months an earlier program settled are asked for', async () => {
  const p = agencyPerson(w, { start: '2024-01-01', end: '2026-03-31' })
  months(p, 1, 3)
  await p.saved('workAbroad', '2025-11-01', '2026-03-31', { left: '2026-03-31', endedBy: '0', limited: 'J', limitedFirst: '2026-03-31', benefits: 'N', waived: '0' })
  expect(await p.open('2025-11')).toEqual(['Entgelt aus dem früheren Lohnprogramm, November 2025 bis Dezember 2025'])
})
