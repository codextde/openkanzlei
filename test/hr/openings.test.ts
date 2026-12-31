import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, addMonths, today } from '../../src/core/dates.ts'
import { type Opening, jobFeedXml, jobPosting, toHtml } from '../../src/core/hr/openings.ts'
import { createApp } from '../../src/server/app.ts'
import type { Client } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'
import { limits } from '../../src/server/modules/hr/openings.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn } from './helpers.ts'

const sample: Opening = {
  id: 7, title: 'Tischler (m/w/d)', text: 'Sie bauen Möbel.\nUnd Türen.\n\nWir bieten:\n- 30 Tage Urlaub\n- <b>Obst</b> & Kaffee', employment: 'fullOrPart', street: 'Werkstr. 4', zip: '74523', city: 'Schwäbisch Hall', remote: false,
  salaryFrom: 320_000, salaryTo: 380_000, salaryUnit: 'month', start: '2027-02-01', until: '2027-01-31', publishedAt: '2026-12-31T09:00:00.000Z', employer: 'Test GmbH',
}

describe('Stellenanzeige für Suchmaschinen und Börsen', () => {
  // schema.org/JobPosting; required by Google: title, description, datePosted, hiringOrganization, jobLocation.
  test('JobPosting mit allen Pflichtangaben', () => {
    expect(jobPosting(sample, 'https://kanzlei.example/stelle/abc')).toEqual({
      '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Tischler (m/w/d)', description: '<p>Sie bauen Möbel.<br>Und Türen.</p><p>Wir bieten:</p><ul><li>30 Tage Urlaub</li><li>&lt;b&gt;Obst&lt;/b&gt; &amp; Kaffee</li></ul>',
      datePosted: '2026-12-31', validThrough: '2027-01-31T23:59:59', employmentType: ['FULL_TIME', 'PART_TIME'], hiringOrganization: { '@type': 'Organization', name: 'Test GmbH' }, identifier: { '@type': 'PropertyValue', name: 'Test GmbH', value: '7' },
      jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', streetAddress: 'Werkstr. 4', postalCode: '74523', addressLocality: 'Schwäbisch Hall', addressCountry: 'DE' } },
      baseSalary: { '@type': 'MonetaryAmount', currency: 'EUR', value: { '@type': 'QuantitativeValue', minValue: 3200, maxValue: 3800, unitText: 'MONTH' } }, jobStartDate: '2027-02-01', directApply: true, url: 'https://kanzlei.example/stelle/abc',
    })
  })
  test('nur von zu Hause: TELECOMMUTE und das Land statt eines Ortes', () => {
    const p = jobPosting({ ...sample, remote: true, city: null, zip: null, street: null, salaryTo: null }, null)
    expect(p).toMatchObject({ jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'DE' }, baseSalary: { value: { value: 3200 } } })
    expect(p).not.toHaveProperty('jobLocation')
    expect(p).not.toHaveProperty('url')
  })
  test('XML: kein Zeichen aus dem Text wird zu einem Element', () => {
    const xml = jobFeedXml('Test & Söhne', [{ ...sample, title: 'A </title><script>', url: 'https://x.example/stelle/a?b=1&c=2' }], '2026-12-31T10:00:00.000Z')
    expect(xml).toStartWith('<?xml version="1.0" encoding="utf-8"?>')
    expect(xml).toContain('<title>A &lt;/title&gt;&lt;script&gt;</title>')
    expect(xml).toContain('<url>https://x.example/stelle/a?b=1&amp;c=2</url>')
    expect(xml).toContain('<publisher>Test &amp; Söhne</publisher>')
  })
  test('Text wird nie zu HTML von außen', () => expect(toHtml('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>'))
})

let w: World
let c: Client
const pdf = Buffer.from('%PDF-1.4 Lebenslauf').toString('base64')
const call = <T = any>(name: string, input: object = {}, clientId = c.id) => w.call<T>(`hr.${name}`, { clientId, ...input })
/** Somebody without an account, at an address of the net. */
let visitor: (name: string, input: object, ip?: string) => Promise<any>
const fields = { title: 'Tischler (m/w/d)', text: 'Sie bauen Möbel und Türen in unserer Werkstatt und montieren beim Kunden.', employment: 'full', city: 'Schwäbisch Hall', zip: '74523' }
const person = { name: 'Ida Kessler', email: 'ida@post.example', phone: '', message: 'Ich kann im März anfangen.', keep: false, privacy: true, files: [{ name: 'Lebenslauf.pdf', body: pdf }] }
const publish = async (more: object = {}) => {
  const { id } = await call('saveOpening', { ...fields, ...more })
  const { token } = await call('publishOpening', { id, open: true })
  return { id, token } as { id: number; token: string }
}
beforeEach(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Tischlerei Nordwind GmbH', email: 'post@nordwind.example' })
  const app = createApp({ db: w.db, modules })
  visitor = async (name, input, ip = '203.0.113.7') => {
    const r = await app(new Request(`http://localhost/api/hr.${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }), ip)
    const body = await r.json()
    if (!r.ok) throw new Error(body.error)
    return body
  }
})

describe('Bewerbung über die Stellenseite', () => {
  test('kommt mit Unterlagen, Nachricht und Einverständnis bei den Bewerbern an', async () => {
    const { id, token } = await publish()
    expect(await visitor('jobOpen', { token })).toMatchObject({ title: 'Tischler (m/w/d)', employer: 'Tischlerei Nordwind GmbH', months: 6 })
    expect(await visitor('jobApply', { token, ...person, keep: true })).toBe(true)
    const [a] = (await call('applicants')).list
    expect(a).toMatchObject({ name: 'Ida Kessler', job: 'Tischler (m/w/d)', email: 'ida@post.example', stage: 'new', received: today(), files: 1, consentUntil: addMonths(today(), 12), source: 'Stellenseite' })
    const full = await call('applicant', { id: a.id })
    expect(full.files).toMatchObject([{ name: 'Lebenslauf.pdf' }])
    expect(full.events.map((e: any) => e.text).join('\n')).toContain('Ich kann im März anfangen.')
    expect((await call('openings')).list[0]).toMatchObject({ id, applicants: 1 })
    // The papers lie sealed in the database, not readable on the disk.
    expect(w.db.value<string>('SELECT body FROM hrApplicantFiles')).not.toContain(pdf.slice(0, 12))
  })
  test('ohne Einverständnis gilt die gewöhnliche Frist', async () => {
    const { token } = await publish()
    await visitor('jobApply', { token, ...person })
    expect((await call('applicants')).list[0].consentUntil).toBeNull()
  })
  test('Entwurf, beendet und abgelaufen: die Seite zeigt nichts und nimmt nichts an', async () => {
    const { id, token } = await publish()
    await call('publishOpening', { id, open: false })
    await expect(visitor('jobOpen', { token })).rejects.toThrow('nicht mehr ausgeschrieben')
    await expect(visitor('jobApply', { token, ...person })).rejects.toThrow('nicht mehr ausgeschrieben')
    const again = await publish({ until: today() })
    expect(await visitor('jobOpen', { token: again.token })).toBeTruthy()
    w.db.run('UPDATE hrOpenings SET until = ? WHERE id = ?', [addDays(today(), -1), again.id])
    await expect(visitor('jobOpen', { token: again.token })).rejects.toThrow('nicht mehr ausgeschrieben')
    await expect(visitor('jobOpen', { token: 'x'.repeat(43) })).rejects.toThrow('nicht mehr ausgeschrieben')
  })
  test('die Adresse ist nicht zu raten und bleibt beim Ändern gleich', async () => {
    const { id, token } = await publish()
    expect(token).toMatch(/^[\w-]{43}$/)
    await call('saveOpening', { id, ...fields, title: 'Tischlermeister (m/w/d)' })
    expect(await visitor('jobOpen', { token })).toMatchObject({ title: 'Tischlermeister (m/w/d)' })
  })
  test('wer sich bewirbt, bekommt nichts zurück: keine Nummer, keine Datei, kein Unterschied beim zweiten Mal', async () => {
    const { token } = await publish()
    expect(await visitor('jobApply', { token, ...person })).toBe(true)
    expect(await visitor('jobApply', { token, ...person })).toBe(true)
    expect(Object.keys(await visitor('jobOpen', { token })).sort()).toEqual(['city', 'contact', 'email', 'employer', 'employment', 'firm', 'months', 'phone', 'place', 'remote', 'salaryFrom', 'salaryTo', 'salaryUnit', 'start', 'street', 'text', 'title', 'until', 'zip'])
  })
})

describe('Schutz vor Fremden', () => {
  test('nur PDF, JPG und PNG nach dem Inhalt, nicht nach dem Namen', async () => {
    const { token } = await publish()
    await expect(visitor('jobApply', { token, ...person, files: [{ name: 'lebenslauf.pdf', body: Buffer.from('<script>alert(1)</script>').toString('base64') }] })).rejects.toThrow('PDF')
    expect((await call('applicants')).list).toEqual([])
  })
  test('ein Dateiname kann keinen Pfad und kein HTML tragen', async () => {
    const { token } = await publish()
    await visitor('jobApply', { token, ...person, files: [{ name: '../../etc/<img src=x>.pdf', body: pdf }] })
    expect(w.db.value<string>('SELECT name FROM hrApplicantFiles')).toBe('.._.._etc__img src_x_.pdf')
  })
  test('zu viele und zu große Dateien', async () => {
    const { token } = await publish()
    await expect(visitor('jobApply', { token, ...person, files: Array(limits.files + 1).fill(person.files[0]) })).rejects.toThrow('fünf')
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(8 * 1024 * 1024)]).toString('base64')
    await expect(visitor('jobApply', { token, ...person, files: [{ name: 'a.pdf', body: big }, { name: 'b.pdf', body: big }] })).rejects.toThrow('15 MB')
    expect((await call('applicants')).list).toEqual([])
  })
  test('das versteckte Feld: der Automat hört „danke“, gespeichert wird nichts', async () => {
    const { token } = await publish()
    expect(await visitor('jobApply', { token, ...person, website: 'http://spam.example' })).toBe(true)
    expect((await call('applicants')).list).toEqual([])
  })
  test('eine Adresse darf nur wenige Bewerbungen in 15 Minuten schicken, auch mit wechselnder IPv6-Adresse im selben Netz', async () => {
    const { token } = await publish()
    for (let n = 0; n < limits.perAddress; n++) await visitor('jobApply', { token, ...person, files: [] }, `2001:db8:1:2::${n + 1}`)
    await expect(visitor('jobApply', { token, ...person, files: [] }, '2001:db8:1:2:ffff::1')).rejects.toThrow('15 Minuten')
    // A line at home gets a /56, that is 256 of the smallest networks.
    await expect(visitor('jobApply', { token, ...person, files: [] }, '2001:db8:1:ff::1')).rejects.toThrow('15 Minuten')
    expect(await visitor('jobApply', { token, ...person, files: [] }, '2001:db8:1:100::1')).toBe(true)
  })
  test('eine Adresse sperrt die Stelle für niemanden: nach zehn Bewerbungen am Tag ist nur für sie Schluss', async () => {
    const { token } = await publish()
    let [sent, clock] = [0, Date.now()]
    const now = spyOn(Date, 'now').mockImplementation(() => clock)
    const refused: string[] = []
    try {
      for (let n = 0; n < 60; n++, clock += 4 * 60_000) await visitor('jobApply', { token, ...person, files: [] }, '198.51.100.9').then(() => sent++, (e: Error) => refused.push(e.message))
      expect(sent).toBe(limits.perAddressDay)
      expect(refused.at(-1)).toContain('morgen')
      expect(await visitor('jobApply', { token, ...person }, '192.0.2.77')).toBe(true)
      clock += 24 * 3_600_000
      expect(await visitor('jobApply', { token, ...person }, '198.51.100.9')).toBe(true)
    } finally {
      now.mockRestore()
    }
  })
  test('wer eine falsche Datei wählt, verbraucht nur Versuche, keine Bewerbung des Tages', async () => {
    const { token } = await publish()
    for (let n = 0; n < 4; n++) await expect(visitor('jobApply', { token, ...person, files: [{ name: 'a.pdf', body: 'YQ==' }] })).rejects.toThrow('PDF')
    expect(await visitor('jobApply', { token, ...person })).toBe(true)
  })
  const full = (openingId: number, applications: number, bytes = 0) => {
    const row = { clientId: c.id, openingId, job: 'x', name: 'x', received: today(), createdAt: new Date().toISOString() }
    const ids = Array.from({ length: applications }, () => w.db.insert('hrApplicants', row))
    if (bytes) w.db.insert('hrApplicantFiles', { clientId: c.id, applicantId: ids[0]!, name: 'x', mime: 'application/pdf', size: bytes, body: '', at: row.createdAt })
  }
  test('an einem Tag mit sehr vielen Bewerbungen kommen weitere ohne Dateien an, bis zu einer festen Zahl', async () => {
    const { id, token } = await publish()
    full(id, limits.withFiles)
    await expect(visitor('jobApply', { token, ...person })).rejects.toThrow('ohne Dateien')
    expect(await visitor('jobApply', { token, ...person, files: [] })).toBe(true)
    full(id, limits.perDay)
    await expect(visitor('jobApply', { token, ...person, files: [] }, '192.0.2.77')).rejects.toThrow('morgen')
  })
  test('eine feste Menge an Dateien je Stelle und Tag, und eine für alle Stellen dieser Installation', async () => {
    const [a, b, d, e] = [await publish(), await publish(), await publish(), await publish()]
    full(a.id, 1, limits.bytesPerDay)
    await expect(visitor('jobApply', { token: a.token, ...person })).rejects.toThrow('ohne Dateien')
    expect(await visitor('jobApply', { token: b.token, ...person })).toBe(true)
    for (const { id } of [b, d]) full(id, 1, (limits.bytesPerDayAll - limits.bytesPerDay) / 2)
    await expect(visitor('jobApply', { token: e.token, ...person })).rejects.toThrow('ohne Dateien')
    expect(await visitor('jobApply', { token: e.token, ...person, files: [] })).toBe(true)
    w.db.run("UPDATE hrApplicants SET createdAt = '2026-01-01T00:00:00.000Z' WHERE openingId = ?", [a.id])
    expect(await visitor('jobApply', { token: e.token, ...person })).toBe(true)
  })
  test('ohne Datenschutzhinweis und ohne gültige E-Mail geht nichts ab', async () => {
    const { token } = await publish()
    await expect(visitor('jobApply', { token, ...person, privacy: false })).rejects.toThrow('Datenschutz')
    await expect(visitor('jobApply', { token, ...person, email: 'ida' })).rejects.toThrow('E-Mail')
  })
  test('Stellen eines anderen Mandanten und Lesende ohne Schreibrecht', async () => {
    const { id } = await publish()
    const other = testClient(w.db)
    await expect(call('saveOpening', { id, ...fields }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('publishOpening', { id, open: false }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('removeOpening', { id }, other.id)).rejects.toThrow('gibt es nicht')
    const reader = signIn(w, 'client', { client: c, perms: { lohn: 'read' } })
    await expect(reader.call('hr.publishOpening', { clientId: c.id, id, open: false })).rejects.toThrow('Recht')
  })
})

describe('Liste für Stellenbörsen', () => {
  test('nennt nur offene Stellen dieses Arbeitgebers, als XML und als JSON', async () => {
    await publish()
    await call('saveOpening', { ...fields, title: 'Nur ein Entwurf' })
    const { feed } = await call('openings')
    expect(feed).toMatch(/^[\w-]{43}$/)
    const xml = await w.fetch(`hr/stellen/${feed}.xml`, { headers: { cookie: '' } })
    expect(xml.headers.get('content-type')).toContain('xml')
    const text = await xml.text()
    expect(text.match(/<job>/g)).toHaveLength(1)
    expect(text).not.toContain('Entwurf')
    const list = await (await w.fetch(`hr/stellen/${feed}.json`, { headers: { cookie: '' } })).json()
    expect(list['@graph']).toMatchObject([{ '@type': 'JobPosting', title: 'Tischler (m/w/d)' }])
    expect((await w.fetch(`hr/stellen/${'x'.repeat(43)}.xml`, { headers: { cookie: '' } })).status).toBe(404)
  })
  test('ohne feste Adresse der Installation hebt kein Zwischenspeicher die Liste auf: ihre Links stammen aus der Anfrage', async () => {
    await publish()
    const { feed } = await call('openings')
    const app = createApp({ db: w.db, modules })
    const get = async (host: string) => {
      const r = await app(new Request(`http://${host}/api/hr/stellen/${feed}.json`))
      return [r.headers.get('cache-control'), (await r.json())['@graph'][0].url.split('/stelle/')[0]]
    }
    expect(await get('fremd.example')).toEqual(['no-store', 'http://fremd.example'])
    setSetting(w.db, 'url', 'https://kanzlei.example')
    expect(await get('fremd.example')).toEqual(['public, max-age=600', 'https://kanzlei.example'])
  })
  test('ein archivierter Mandant sucht niemanden mehr: Seite, Bewerbung und Liste sind zu', async () => {
    const { token } = await publish()
    const { feed } = await call('openings')
    await w.call('clients.archive', { clientId: c.id, archived: true })
    await expect(visitor('jobOpen', { token })).rejects.toThrow('nicht mehr ausgeschrieben')
    await expect(visitor('jobApply', { token, ...person })).rejects.toThrow('nicht mehr ausgeschrieben')
    for (const kind of ['xml', 'json']) expect((await w.fetch(`hr/stellen/${feed}.${kind}`, { headers: { cookie: '' } })).status).toBe(404)
    await w.call('clients.archive', { clientId: c.id, archived: false })
    expect(await visitor('jobOpen', { token })).toBeTruthy()
  })
  test('die Seite trägt die Angaben schon im Kopf, der Text kann ihn nicht verlassen', async () => {
    const { token } = await publish({ text: 'Text </script><script>alert(1)</script> und noch mehr davon, damit es reicht.' })
    const dir = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'ok-web-'))
    writeFileSync(join(dir, 'index.html'), '<html><head><title>OpenKanzlei</title></head><body></body></html>')
    const app = createApp({ db: w.db, modules, webDir: dir })
    const html = await (await app(new Request(`http://localhost/stelle/${token}`))).text()
    const block = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]!
    expect(JSON.parse(block)).toMatchObject({ '@type': 'JobPosting', title: 'Tischler (m/w/d)' })
    expect(html).not.toContain('<script>alert')
    expect(await (await app(new Request(`http://localhost/stelle/${'x'.repeat(43)}`))).text()).not.toContain('ld+json')
    rmSync(dir, { recursive: true })
  })
})
