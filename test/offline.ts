// Loaded before every test: no test talks to anybody outside this computer.
import { afterAll } from 'bun:test'
import dns from 'node:dns'
import { readdirSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'

// A database in memory still keeps its files in a folder named after this process, see src/server/db.ts.
afterAll(() => {
  const temp = process.env.TMPDIR ?? '/tmp'
  for (const name of readdirSync(temp)) if (name.startsWith(`openkanzlei-${process.pid}-`)) rmSync(join(temp, name), { recursive: true, force: true })
})

const near = (host: string) => /^(localhost|127\.|\[?::1\]?$|0\.0\.0\.0)/.test(host) || host === ''
const refuse = (host: string): Error => Object.assign(new Error(`Im Test ist ${host} nicht erreichbar.`), { code: 'ENOTFOUND' })

const real = globalThis.fetch
globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
  const { hostname, protocol } = new URL(input instanceof Request ? input.url : input)
  if (/^https?:$/.test(protocol) && !near(hostname)) throw refuse(hostname)
  return real(input, init)
}, real)

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const target = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string } | number | string
  const host = typeof target === 'object' && target !== null ? (target.host ?? '') : typeof args[1] === 'string' ? args[1] : ''
  if (!near(host)) {
    queueMicrotask(() => this.destroy(refuse(host)))
    return this
  }
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args)
} as typeof connect

const lookup = dns.promises.lookup
dns.promises.lookup = (async (host: string, options?: object) => {
  if (!near(host)) throw refuse(host)
  return lookup(host, options as never)
}) as typeof lookup
