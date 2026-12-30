import { addMonths } from '../../../core/dates.ts'
import type { CustomDefinition } from '../../../core/reports/custom.ts'
import { type BwaScheme, type SchemeRow, standardScheme } from '../../../core/reports/scheme.ts'
import { defaultPlan, type SlidePlan } from '../../../core/reports/talk.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import { saveClientSetting } from '../clients/index.ts'
import { filePackage, packagePdf, packageSettings } from './package.ts'
import { shareWithClient } from '../portal/service.ts'
import { useScheme } from './schemes.ts'

const margin: CustomDefinition = {
  rows: [
    { id: 'a', kind: 'accounts', label: 'Umsatz Inland', ranges: '8400-8799', side: 'H' },
    { id: 'b', kind: 'accounts', label: 'Umsatz Ausland', ranges: '8100-8199', side: 'H' },
    { id: 'c', kind: 'sum', label: 'Umsatz gesamt', parts: [{ row: 'a', sign: 1 }, { row: 'b', sign: 1 }] },
    { id: 'd', kind: 'accounts', label: 'Holz, Platten, Beschläge', ranges: '3000-3999', side: 'S' },
    { id: 'e', kind: 'sum', label: 'Deckungsbeitrag', parts: [{ row: 'c', sign: 1 }, { row: 'd', sign: -1 }] },
    { id: 'f', kind: 'percent', label: 'Deckungsbeitrag in % vom Umsatz', of: ['e', 'c'] },
    { id: 'g', kind: 'accounts', label: 'Fahrzeuge und Montage', ranges: '4500-4599', side: 'S' },
    { id: 'h', kind: 'sum', label: 'Bleibt für Lohn und Verwaltung', parts: [{ row: 'e', sign: 1 }, { row: 'g', sign: -1 }] },
  ],
  columns: [{ id: '1', kind: 'month' }, { id: '2', kind: 'monthLastYear' }, { id: '3', kind: 'year' }, { id: '4', kind: 'yearLastYear' }, { id: '5', kind: 'difference' }, { id: '6', kind: 'differencePercent' }],
}
const cafe: CustomDefinition = {
  rows: [
    { id: 'a', kind: 'accounts', label: 'Speisen', ranges: '4300, 4410', side: 'H' },
    { id: 'b', kind: 'accounts', label: 'Getränke', ranges: '4400', side: 'H' },
    { id: 'c', kind: 'sum', label: 'Einnahmen', parts: [{ row: 'a', sign: 1 }, { row: 'b', sign: 1 }] },
    { id: 'd', kind: 'percent', label: 'Anteil Getränke', of: ['b', 'c'] },
    { id: 'e', kind: 'accounts', label: 'Wareneinkauf', ranges: '5000-5999', side: 'S' },
    { id: 'f', kind: 'percent', label: 'Wareneinsatz in % der Einnahmen', of: ['e', 'c'] },
  ],
  columns: [{ id: '1', kind: 'months' }],
}

/** The standard BWA with food and drinks as rows of their own. */
const gastronomy: BwaScheme = {
  ...standardScheme,
  rows: standardScheme.rows.flatMap((r): SchemeRow[] =>
    r.id === 'umsatz' ? [
      { id: 'speisen', kind: 'accounts', label: 'Speisen', side: 'H', ranges: { skr03: '8300-8399', skr04: '4300-4399, 4410' } },
      { id: 'getraenke', kind: 'accounts', label: 'Getränke', side: 'H', ranges: { skr03: '8400-8409', skr04: '4400-4409' } },
      { ...r, label: 'Übrige Umsätze' },
    ]
    : r.id === 'gesamtleistung' ? [{ ...r, parts: [{ row: 'speisen', sign: 1 }, { row: 'getraenke', sign: 1 }, ...r.parts!] }]
    : r.id === 'material' ? [{ ...r, label: 'Wareneinsatz Küche und Theke' }] : [r]),
}

/** Own reports, a BWA for the café, comparison groups, and the packages and slides of the joiner's workshop. */
export async function demo(db: Db): Promise<void> {
  const brandt = demoClient(db, 'brandt')
  const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id")
  const updatedAt = new Date().toISOString()
  db.insert('reportTemplates', { clientId: brandt.id, chart: 'skr03', name: 'Deckungsbeitrag Werkstatt', definition: JSON.stringify(margin), updatedAt, updatedBy: chief })
  db.insert('reportTemplates', { clientId: null, chart: 'skr04', name: 'Gastronomie: Umsatz und Wareneinsatz', definition: JSON.stringify(cafe), updatedAt, updatedBy: chief })

  // The check itself runs with the first job, when the books of all modules are there.
  saveClientSetting(db, demoClient(db, 'linde').id, 'reportWarnings', { active: true, toClient: true, limits: null })

  // The year before: wages of the running year come from the payroll module later on.
  const last = `${demoYear() - 1}-12`
  const packages = [
    { ...packageSettings(brandt), month: addMonths(`${last}-01`, -1).slice(0, 7), items: [{ kind: 'bwa' as const }], comment: null },
    { ...packageSettings(brandt), month: last, comment: 'Das Jahr ist fertig gebucht. Die Abschreibungen sind enthalten, Rückstellungen folgen mit dem Jahresabschluss.' },
  ]
  for (const request of packages) {
    const run = filePackage(db, brandt, request, await packagePdf(db, brandt, request), chief)
    db.update('reportRuns', run.id, { publishedAt: updatedAt })
    shareWithClient(db, { clientId: brandt.id, documentId: run.documentId, note: run.comment, userId: chief })
  }

  useScheme(db, demoClient(db, 'linde').id, `own:${db.insert('bwaSchemes', { name: 'BWA Gastronomie', definition: JSON.stringify(gastronomy), updatedAt, updatedBy: chief })}`)

  const own = db.insert('reportGroups', { name: 'Kleine Betriebe', kind: 'own', updatedAt, updatedBy: chief })
  for (const key of ['brandt', 'linde', 'nordlicht', 'weber', 'petersen'] as const) db.insert('reportGroupMembers', { groupId: own, clientId: demoClient(db, key).id })
  db.insert('reportGroups', { name: 'Tischlerhandwerk', kind: 'import', year: demoYear() - 1, source: 'Erfundenes Beispiel, keine echten Vergleichszahlen', figures: JSON.stringify({ goodsShare: { low: 32, mid: 37.5, high: 43 }, staffShare: { low: 31, mid: 36, high: 41.5 }, roomShare: { low: 3, mid: 4.5, high: 6.5 }, margin: { low: 2, mid: 6.5, high: 11 }, equityRatio: { low: 12, mid: 24, high: 38 }, dso: { low: 21, mid: 30, high: 44 } }), updatedAt, updatedBy: chief })

  const talked = db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND name = ?', [brandt.id, String(demoYear() - 1)])!
  const slides = defaultPlan().map((s): SlidePlan =>
    s.kind === 'costs' ? { ...s, note: 'Auf die Fahrzeugkosten eingehen: Der alte Transporter läuft aus dem Leasing.' }
    : s.kind === 'measures' ? { ...s, measures: [{ what: 'Preise für Sonderanfertigungen neu rechnen', who: 'Jonas Brandt', until: `${demoYear()}-04-30` }, { what: 'Zahlungsziel auf 14 Tage kürzen', who: 'Büro', until: `${demoYear()}-02-28` }, { what: 'Angebot für neuen Transporter einholen', who: 'Jonas Brandt', until: `${demoYear()}-06-30` }] }
    : s)
  slides.splice(3, 0, { id: 'auftraege', kind: 'text', hidden: false, title: 'Woher die Aufträge kommen', text: 'Der größte Teil kommt von Bauträgern aus der Region.\nPrivate Küchen bringen mehr Ertrag, brauchen aber mehr Beratung.\nTirol ist neu und wächst.', note: '' })
  db.insert('reportTalks', { clientId: brandt.id, fiscalYearId: talked, slides: JSON.stringify(slides), updatedAt, updatedBy: chief })
}
