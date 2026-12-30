import { addDays } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import { fiscalYearAt } from '../clients/index.ts'
import type { Plan } from './file.ts'
import { startFile } from './file.ts'
import { decide, runAnalysis } from './findings.ts'
import { drawSample } from './samples.ts'
import { createSource, type SourceRow } from './sources.ts'

/** The analysis of the books of Brandt as they are, and an audit of last year that is half done. */
export function demoAudit(db: Db): void {
  const chief = db.one<{ id: number; name: string }>("SELECT id, name FROM users WHERE email = 'demo@openkanzlei.example'")!
  const brandt = demoClient(db, 'brandt')
  const y = demoYear()
  const years = [`${y - 1}-12-31`, `${y}-01-01`].map((d) => fiscalYearAt(db, brandt.id, d)!)
  const [last] = years as [(typeof years)[0]]
  db.tx(() => {
    for (const fy of years) runAnalysis(db, brandt, fy, chief.id, true)
    const ids = (sql: string, params: (string | number)[]) => db.all<{ id: number }>(`SELECT id FROM auditFindings WHERE fiscalYearId = ? AND ${sql}`, [last.id, ...params]).map((r) => r.id)
    const clear = (list: number[], note: string) => list.length && decide(db, brandt, list, 'clear', note, chief.id)
    clear(ids("kind = 'yearEnd' AND title LIKE ?", ['Abschreibung%']), 'Mit dem Anlagenverzeichnis abgestimmt, Berechnung liegt dort.')
    clear(ids("kind = 'noDocument' AND key IN (?, ?)", ['4210', '4570']), 'Vertrag liegt in der Dauerakte und nennt den Steuerbetrag.')

    const fileId = startFile(db, brandt, last, 'plausibility', chief)
    const plan: Partial<Plan> = { reviewer: 'Mehmet Aydin', start: `${y}-02-10`, until: `${y}-04-30`, business: 'Bau- und Möbeltischlerei mit Werkstatt und eigener Montage. Aufträge von Betrieben, Gemeinden und Privatleuten; der Geschäftsführer Jonas Brandt entscheidet allein über Einkauf und Preise.' }
    db.run('UPDATE auditFiles SET plan = json_patch(plan, ?) WHERE id = ?', [JSON.stringify(plan), fileId])
    const at = new Date().toISOString()
    for (const [position, like, note] of [['opening', 'Eröffnungswerte%', 'Stimmt mit der festgestellten Bilanz überein.'], ['opening', 'Journal%', 'Nummern laufen durch, Prüfsumme stimmt.'], ['fixed', 'Anlagenverzeichnis%', ''], ['staff', 'Lohnjournal%', 'Zwölf Monate abgestimmt, keine Differenz.']] as const) {
      db.run("UPDATE auditSteps SET state = 'done', note = ?, at = ?, userId = ? WHERE fileId = ? AND position = ? AND text LIKE ?", [note || null, at, chief.id, fileId, position, like])
    }
    const sample = drawSample(db, brandt, last, fileId, { name: 'Ausgangsrechnungen', source: 'sales', method: 'random', size: 25, confidence: 0.95, tolerable: 160_000, seed: 240_113 }, chief.id)
    db.run('UPDATE auditSampleItems SET audited = amount WHERE sampleId = ? AND id IN (SELECT id FROM auditSampleItems WHERE sampleId = ? ORDER BY id LIMIT 8)', [sample, sample])
    const layered = drawSample(db, brandt, last, fileId, { name: 'Eingangsrechnungen', source: 'purchases', method: 'layers', size: 12, confidence: 0.95, tolerable: 320_000, seed: 77_120 }, chief.id)
    db.run('UPDATE auditSampleItems SET audited = amount WHERE sampleId = ?', [layered])

    // The first area is done, looked through by a second person and closed.
    const mehmet = db.value<number>("SELECT id FROM users WHERE email = 'mehmet@openkanzlei.example'")!
    db.run("UPDATE auditSteps SET state = 'done', at = ?, userId = ? WHERE fileId = ? AND position = 'opening' AND state = 'open'", [at, chief.id, fileId])
    db.insert('auditSigns', { fileId, position: 'opening', role: 'preparer', userId: chief.id, at })
    db.insert('auditSigns', { fileId, position: 'opening', role: 'reviewer', userId: mehmet, at })
    const proof = db.value<number>("SELECT id FROM documents WHERE clientId = ? AND deletedAt IS NULL AND kind IN ('bank', 'report', 'contract') ORDER BY kind = 'bank' DESC, id LIMIT 1", [brandt.id])
    if (proof !== null) db.insert('auditPapers', { fileId, position: 'cash', documentId: proof, createdAt: at, createdBy: chief.id })

    const request = (r: Record<string, string | null>) => db.insert('auditRequests', { fileId, clientId: brandt.id, createdAt: at, createdBy: chief.id, ...r })
    const bank = db.one<{ account: string; name: string }>("SELECT account, COALESCE(NULLIF(bankName, ''), name) AS name FROM bankAccounts WHERE clientId = ? ORDER BY account LIMIT 1", [brandt.id])
    const balance = bank ? db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ?', [brandt.id, last.id, bank.account]) : 0
    if (bank) request({ kind: 'bank', name: bank.name, street: 'Hafenmarkt 1', zip: '74523', city: 'Schwäbisch Hall', replyBy: `${y}-03-05`, accounts: JSON.stringify([{ account: bank.account, theirs: balance }]), sentAt: `${y}-02-12`, answeredAt: `${y}-02-24`, result: 'agreed' })
    request({ kind: 'lawyer', name: 'Kanzlei Hartung Rechtsanwälte', street: 'Am Spitalbach 20', zip: '74523', city: 'Schwäbisch Hall', replyBy: `${y}-03-05`, accounts: '[]', sentAt: `${y}-02-12` })

    demoOpinion(db, chief)
    demoSource(db, chief.id)
  })
}

/** A voluntary audit for an investor, with the text of its result. */
function demoOpinion(db: Db, chief: { id: number; name: string }): void {
  const client = demoClient(db, 'nordlicht')
  const fy = fiscalYearAt(db, client.id, `${demoYear() - 1}-12-31`) ?? fiscalYearAt(db, client.id, `${demoYear()}-01-01`)!
  const id = startFile(db, client, fy, 'voluntary', chief)
  db.update('auditFiles', id, { opinion: JSON.stringify({ kind: 'qualified', report: false, reason: 'Für die selbst entwickelte Software sind 18.000,00 Euro aktiviert. Stundenaufzeichnungen liegen nur für einen Teil der Arbeiten vor; ob dieser Betrag angemessen ist, konnten wir nicht ausreichend feststellen.', concern: '', emphasis: '', place: 'Schwäbisch Hall' }) })
}

/** A year of books kept elsewhere, taken in only to be looked at: one invoice twice, one number missing. */
function demoSource(db: Db, userId: number): void {
  const client = demoClient(db, 'petersen')
  const y = demoYear() - 1
  const rows: SourceRow[] = []
  const add = (date: string, amount: number, account: string, contra: string, doc1: string, text: string, taxKey: string | null = null) => rows.push({ date, amount, side: 'S', account, contra, taxKey, doc1, text, phase: 'run', reversal: false })
  for (let i = 0; i < 96; i++) {
    const date = addDays(`${y}-01-03`, Math.floor(i * 3.7))
    if (i !== 41) add(date, 1_180_00 + ((i * 7_919) % 1_450_00), '1000', '8300', `Z-${String(i + 1).padStart(3, '0')}`, 'Tagesumsatz Hofladen')
    if (i % 4 === 0) add(date, 310_00 + ((i * 4_391) % 890_00), '3300', '70010', `E-${2_100 + i}`, 'Ware Großmarkt', '8')
  }
  for (let i = 0; i < 16; i++) if (i !== 9) add(addDays(`${y}-01-20`, i * 21), 214_00 + ((i * 3_671) % 380_00), '10001', '8300', `RE-${31 + i}`, 'Lieferung Gasthof')
  for (const day of [`${y}-09-12`, `${y}-09-19`]) add(day, 648_20, '4240', '70011', 'E-9120', 'Strom Kühlhaus', '9')
  createSource(db, client, {
    name: `Buchführung ${y} der Vorkanzlei`, supplier: 'Steuerkanzlei Nordwind', skipped: 0, rows,
    accounts: { 1000: { name: 'Kasse', kind: 'asset', cash: true }, 1200: { name: 'Bank', kind: 'asset', bank: true }, 3300: { name: 'Wareneingang 7 % Vorsteuer', kind: 'expense' }, 4240: { name: 'Gas, Strom, Wasser', kind: 'expense' }, 8300: { name: 'Erlöse 7 % USt', kind: 'revenue' }, 10001: { name: 'Gasthof Fördeblick', kind: 'customer' }, 70010: { name: 'Großmarkt Kiel', kind: 'supplier' }, 70011: { name: 'Stadtwerke Eckernförde', kind: 'supplier' } },
  }, userId)
}
