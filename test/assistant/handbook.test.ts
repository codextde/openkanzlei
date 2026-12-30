import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { anchorOf, type Audience, type Chapter, helpFor, parseChapter } from '../../src/core/handbook/parse.ts'
import { buildIndex } from '../../src/core/handbook/search.ts'
import { loadChapters, problems } from './handbookCheck.ts'

let chapters: Chapter[]
beforeAll(async () => {
  chapters = (await loadChapters()).map((c) => c.chapter)
})

describe('Handbuch', () => {
  // The rule for everybody who adds a page: it gets a line in the head of a chapter in docs/handbuch.
  test('jede angemeldete Seite hat ein Kapitel, jeder Verweis und jede genannte Beschriftung stimmt', async () => {
    expect(await problems()).toEqual([])
  }, 120_000)

  test('das Handbuch kommt mit in das Docker-Abbild', async () => {
    const root = join(import.meta.dir, '../..')
    expect(await Bun.file(join(root, 'Dockerfile')).text()).toMatch(/COPY .*docs\/handbuch/)
    expect(await Bun.file(join(root, '.dockerignore')).text()).toContain('!docs/handbuch')
  })
})

describe('Kapitel lesen', () => {
  const source = '---\ngroup: Buchführung\norder: 3\npages:\n  /m/:id/bank: umsaetze-buchen\n  /m/:id/zahlungen:\n---\n\n# Bank\n\nEinleitung.\n\n## Umsätze buchen\n\nSchritt.\n'
  test('Kopf, Einleitung und Abschnitte', () => {
    const c = parseChapter('bank', source)
    expect(c).toMatchObject({ key: 'bank', title: 'Bank', group: 'Buchführung', order: 3, audience: 'staff' })
    expect(c.pages).toEqual([{ path: '/m/:id/bank', anchor: 'umsaetze-buchen' }, { path: '/m/:id/zahlungen', anchor: '' }])
    expect(c.sections).toEqual([{ anchor: '', title: 'Bank', text: 'Einleitung.' }, { anchor: 'umsaetze-buchen', title: 'Umsätze buchen', text: 'Schritt.' }])
  })
  test('Zeilenenden von Windows stören nicht', () => expect(parseChapter('bank', source.replace(/\n/g, '\r\n'))).toEqual(parseChapter('bank', source)))
  test('Anker ohne Umlaute und Satzzeichen', () => expect(anchorOf('Größe & Maß: „Übersicht“')).toBe('groesse-mass-uebersicht'))
})

describe('vom Hilfe-Knopf zum Kapitel', () => {
  const at = (path: string, audience: Audience = 'staff') => helpFor(chapters, path, audience)
  test.each([
    ['/m/12/bank', 'bank'], ['/m/12/bank?konto=3', 'bank'], ['/m/12/belege/77', 'belege'], ['/m/3/umsatzsteuer/', 'umsatzsteuer'],
    ['/', 'erste-schritte'], ['/mandanten', 'mandanten'], ['/verwaltung/ki', 'assistent'], ['/akten/5', 'rechtsberatung'],
  ])('%s öffnet %s', (path, chapter) => expect(at(path)?.chapter).toBe(chapter))
  test('eine feste Adresse geht vor einer mit Platzhalter', () => {
    const two = [{ key: 'a', audience: 'staff' as const, pages: [{ path: '/m/:id/bescheide/:b', anchor: 'pruefen' }, { path: '/m/:id/bescheide/neu', anchor: 'erfassen' }] }]
    expect(helpFor(two, '/m/4/bescheide/neu', 'staff')?.anchor).toBe('erfassen')
    expect(helpFor(two, '/m/4/bescheide/9', 'staff')?.anchor).toBe('pruefen')
  })
  test('Mandanten und Mitarbeiter bekommen ihr eigenes Kapitel', () => {
    expect(at('/m/12/belege', 'client')?.chapter).toBe('fuer-mandanten')
    expect(at('/ich/urlaub', 'employee')?.chapter).toBe('fuer-mitarbeiter')
  })
  test('eine unbekannte Adresse hat kein Kapitel', () => expect(at('/gibt/es/nicht')).toBeNull())
})

describe('Suche', () => {
  // How people ask, with the words they use, and where the answer stands.
  test.each([
    ['UStVA korrigieren', 'umsatzsteuer#voranmeldung-berichtigen'], ['Wie storniere ich eine Buchung?', 'buchen#eine-buchung-berichtigen'], ['Passwort vergessen', 'verwaltung#zugang-sperren-oder-passwort-erneuern'],
    ['Kontoauszug einlesen', 'bank#kontoauszuege-einlesen'], ['Backup wiederherstellen', 'sicherung#daten-zurueckspielen'], ['geschlossenes Jahr wieder öffnen', 'jahresabschluss#jahr-abschliessen'],
    ['Mahnung schreiben', 'mahnungen#mahnungen-erstellen'], ['Lohnabrechnung korrigieren', 'lohn#abgerechneten-monat-korrigieren'], ['AfA', 'anlagen#abschreibung-buchen'], ['Bescheid Einspruch', 'steuern#einspruch-einlegen'],
    ['Splitbuchung', 'buchen#einen-betrag-aufteilen'], ['Saldenvortrag', 'jahresabschluss#salden-vortragen'], ['zweiter Faktor', 'verwaltung#zweiten-faktor-vorschreiben'], ['KI einrichten', 'assistent#ki-einrichten'], ['Fremdgeld', 'rechtsberatung#fremdgeld-annehmen-und-weiterleiten'],
  ])('%s', (query, first) => {
    const [hit] = buildIndex(chapters)(query)
    expect(`${hit?.chapter}#${hit?.anchor}`).toBe(first)
  })
  test('wer Mandant ist, bekommt zuerst sein Kapitel', () => expect(buildIndex(chapters)('Belege schicken', 'client')[0]?.chapter).toBe('fuer-mandanten'))
  test('leer und unbekannt', () => {
    expect(buildIndex(chapters)('')).toEqual([])
    expect(buildIndex(chapters)('und der die')).toEqual([])
    expect(buildIndex(chapters)('qxzv')).toEqual([])
  })
})
