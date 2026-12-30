import { expect, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { modules } from '../../src/server/modules/index.ts'
import { world } from '../helpers.ts'

test('the list of all functions needs a login, answers are never guessed at by the browser', async () => {
  const w = await world()
  const open = await w.fetch('openapi.json', { headers: { cookie: '' } })
  expect(open.status).toBe(401)
  expect(open.headers.get('x-content-type-options')).toBe('nosniff')
  expect((await w.fetch('openapi.json')).status).toBe(200)
})

test('the session cookie is for HTTPS only when the visitor came over HTTPS', async () => {
  const app = createApp({ db: new Db(':memory:'), modules, secure: (req) => req.headers.get('x-forwarded-proto') === 'https' })
  const login = (proto: string) => app(new Request('http://localhost/api/system.setup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': proto }, body: JSON.stringify({ firmName: 'Testkanzlei', name: 'Test Admin', email: 'admin@test.example', password: 'sehr-geheim-1' }) }))
  expect((await login('https')).headers.get('set-cookie')).toContain('; Secure')
})

test('everybody sees when the data was last checked and with which result', async () => {
  const w = await world()
  expect((await w.call('system.info')).checked).toBeNull()
  await w.call('system.checkSystem')
  expect((await w.call('system.info')).checked).toEqual({ at: expect.any(String), ok: true })
})
