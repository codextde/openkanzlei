import { expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { addEmployeeDocument } from '../../src/server/modules/payroll/service.ts'
import { signIn, staffMember } from '../hr/helpers.ts'
import { testClient, world } from '../helpers.ts'

test('a paper limited to named people does not exist for others: not at the employee, not in the count, not in the reminders', async () => {
  const w = await world()
  const client = testClient(w.db)
  const employeeId = staffMember(w, client)
  const add = (title: string) => addEmployeeDocument(w.db, client.id, { employeeId, folder: 'Sonstiges', expires: addDays(today(), 20), file: { name: `${title}.pdf`, title, mime: 'application/pdf', bytes: new TextEncoder().encode(title) } })
  const [open, limited] = [add('Offen'), add('Vertraulich')]
  const [inside, outside] = ['write', 'write'].map((lohn) => signIn(w, 'client', { client, perms: { lohn } })) as [ReturnType<typeof signIn>, ReturnType<typeof signIn>]
  w.db.update('documents', limited, { limited: 1 })
  w.db.insert('documentAccess', { documentId: limited, kind: 'user', refId: inside.userId })
  const seen = async (p: typeof inside) => ({
    papers: (await p.call('payroll.person', { clientId: client.id, id: employeeId })).documents.map((d: { id: number }) => d.id).sort(),
    count: (await p.call('hr.staff', { clientId: client.id })).find((s: { id: number }) => s.id === employeeId).files,
    reminders: JSON.stringify(await p.call('hr.reminders', { clientId: client.id })).includes('Vertraulich'),
    file: (await p.fetch(`payroll/${client.id}/document/${employeeId}/${limited}`)).status,
  })
  expect(await seen(inside)).toEqual({ papers: [open, limited].sort(), count: 2, reminders: true, file: 200 })
  expect(await seen(outside)).toEqual({ papers: [open], count: 1, reminders: false, file: 404 })
})
