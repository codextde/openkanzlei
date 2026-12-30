import { expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { checkFiling, fileByHand } from '../../src/server/modules/elster/sending.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { fileWageTax, wageTaxReturnOf } from '../../src/server/modules/payroll/authorities.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// The amtliche Muster of 21.10.2026 has Kz 41 and 47; where they stand in the message of 2027 is not known here (src/data/lsta.json).
test('a return with flat-rate tax for 2027 cannot be sent, but it can be filed by hand', async () => {
  const w = await world()
  const p = person(w.db, { year: 2027, settings: { since: '2027-01' } })
  p.lock('2027-01', [{ nr: '3021', amount: 40_00 }])
  const r = wageTaxReturnOf(w.db, p.client, '2027-01')
  expect(r.byHand).toEqual(['41', '47'])
  const id = fileWageTax(w.db, p.client, '2027-01', 1)
  expect(getFiling(w.db, p.client.id, id)).toMatchObject({ type: 'LStA', period: '2027-01', status: 'draft', amount: r.total })
  const { problems } = await checkFiling(w.db, p.client.id, id, 1)
  expect(problems.map((x) => x.text).join()).toContain('Mein ELSTER')
  expect(getFiling(w.db, p.client.id, id).status).toBe('checked')
  fileByHand(w.db, p.client.id, id, { date: today(), ticket: '' }, 1)
  expect(getFiling(w.db, p.client.id, id).status).toBe('manual')

  const plain = person(w.db, { year: 2027, settings: { since: '2027-01' } })
  plain.lock('2027-01')
  expect(wageTaxReturnOf(w.db, plain.client, '2027-01').byHand).toEqual([])
})
