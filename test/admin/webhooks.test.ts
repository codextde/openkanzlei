import { beforeAll, describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { checkTarget, isPublicAddress, publicAddress } from '../../src/server/modules/system/outside.ts'
import { sendWebhooks } from '../../src/server/modules/system/webhooks.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let a: Client
beforeAll(async () => {
  w = await world()
  a = testClient(w.db)
})
interface Call {
  url: string
  body: any
  raw: string
  headers: Record<string, string>
}
const receiver = (status: number | Error) => {
  const calls: Call[] = []
  return { calls, send: async (url: URL, raw: string, headers: Record<string, string>) => (calls.push({ url: url.href, body: JSON.parse(raw), raw, headers }), status instanceof Error ? Promise.reject(status) : status) }
}
const sale = (text: string) => ({ date: '2026-03-05', amount: 11_900, side: 'S' as const, account: '1200', contra: '8400', text })
const soon = () => w.db.run('UPDATE webhookDeliveries SET nextAt = 0')

describe('webhooks', () => {
  let secret = ''
  let hookId = 0
  test('one message for many entries, signed over time and body, without amounts or texts', async () => {
    const hook = await w.call('system.saveWebhook', { name: 'Archiv', url: 'https://hooks.example.com/ok', events: ['entry.posted'] })
    secret = hook.secret
    hookId = hook.id
    post(w.db, a.id, [sale('geheimer Kunde'), sale('noch einer')])
    const r = receiver(204)
    expect(await sendWebhooks(w.db, r.send)).toBe(1)
    expect(r.calls).toHaveLength(1)
    const [call] = r.calls as [Call]
    expect(call.body).toMatchObject({ event: 'entry.posted', clientId: a.id, clientNumber: a.number })
    expect(call.body.data.entryIds).toHaveLength(2)
    expect(call.raw).not.toContain('geheimer')
    const [, time, given] = call.headers['X-OpenKanzlei-Signature']!.match(/^t=(\d+),v1=([0-9a-f]{64})$/)!
    expect(given).toBe(createHmac('sha256', secret).update(`${time}.${call.raw}`).digest('hex'))
    expect(Math.abs(Date.now() / 1000 - Number(time))).toBeLessThan(5)
    expect(await sendWebhooks(w.db, r.send)).toBe(0)
  })
  test('the secret is stored sealed and never shown again', async () => {
    expect(w.db.value<string>('SELECT secret FROM webhooks')).not.toContain(secret)
    expect(JSON.stringify(await w.call('system.webhooks'))).not.toContain(secret.slice(6))
  })
  test('failures are repeated with pauses and given up after eight tries', async () => {
    post(w.db, a.id, [sale('x')])
    const down = receiver(new Error('Verbindung abgelehnt'))
    expect(await sendWebhooks(w.db, down.send)).toBe(0)
    expect(await sendWebhooks(w.db, down.send)).toBe(0)
    expect(down.calls).toHaveLength(1)
    for (let i = 0; i < 10; i++) {
      soon()
      await sendWebhooks(w.db, down.send)
    }
    expect(down.calls).toHaveLength(8)
    const [last] = await w.call('system.deliveries', { id: hookId })
    expect(last).toMatchObject({ status: 'failed', attempts: 8, answer: 'Verbindung abgelehnt' })
    expect(await w.call('system.retryDelivery', { id: last.id })).toBe(true)
    expect(await sendWebhooks(w.db, receiver(200).send)).toBe(1)
  })
  test('a redirect is not followed and counts as failure', async () => {
    post(w.db, a.id, [sale('y')])
    expect(await sendWebhooks(w.db, receiver(302).send)).toBe(0)
  })
})

describe('only public servers', () => {
  test.each(['http://hooks.example.com', 'https://localhost/x', 'https://127.0.0.1', 'https://10.1.2.3', 'https://192.168.0.1', 'https://172.20.0.1', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://[fd00::1]/', 'https://[::ffff:10.0.0.1]/', 'https://2130706433/', 'https://nas.local', 'https://user:pass@example.com', 'file:///etc/passwd', 'x'])('refuses %s', async (url) => {
    expect(() => checkTarget(url)).toThrow()
    await expect(w.call('system.saveWebhook', { name: 'x', url, events: ['entry.posted'] })).rejects.toThrow()
  })
  test('addresses', () => {
    expect(['93.184.215.14', '2606:4700::1111'].map(isPublicAddress)).toEqual([true, true])
    expect(['100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', 'fe80::1', '2001:db8::1', '64:ff9b::a00:1', '2002:a00:1::'].map(isPublicAddress)).toEqual(Array(8).fill(false))
  })
  test('a public name that points into the own network is refused, also when only one of its addresses does', async () => {
    await expect(publicAddress('evil.example.com', async () => [{ address: '127.0.0.1' }])).rejects.toThrow('eigenen Netz')
    await expect(publicAddress('evil.example.com', async () => [{ address: '93.184.215.14' }, { address: '10.0.0.5' }])).rejects.toThrow('eigenen Netz')
    expect(await publicAddress('good.example.com', async () => [{ address: '93.184.215.14' }])).toBe('93.184.215.14')
  })
})
