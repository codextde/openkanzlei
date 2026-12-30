/** Answers of the pension insurance on files for the audit: Anlage 4 (1.6.0, as of 17 May 2024) and Anlage 5, chapters 7 and 8, of the Grundsätze from 1 January 2025. Positions are written out here, so the reader is not checked against itself. */
import { describe, expect, test } from 'bun:test'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { type AnswerContext, viewOf } from '../../src/server/modules/payroll/answerViews.ts'
import { auditFile, correction, original, protocol, status } from './auditAnswers.ts'

const read = (text: string) => readAnswers(latin1Bytes(text))
const own = { number: 3, stamp: '20261230101112345001', sender: '09169989' }

describe('Verarbeitungsprotokoll', () => {
  test('8.2: NCSZH10 am Nachlaufsatz bestätigt die Datei', () => {
    const file = read(protocol('AGBPL', own, [], ['NCSZH10']))
    expect(file).toMatchObject({ mark: 'RVBPL', sender: '66667777', receiver: '09169989', breaches: [] })
    expect(file.answers).toMatchObject([{ reference: 'AGBPL 20261230101112345001 3', company: null, created: '2026-12-31', data: { kind: 'audit', result: 'accepted', books: false, file: 3, errors: [] } }])
  })
  test('8.3: Fehler je Datensatz, mit der Person, die er nennt', () => {
    const wrong = `${'DSANEUBP '.padEnd(60)}${'12345671'.padEnd(100)}${'17'.padEnd(20)}${'15070685C108'}`.padEnd(400) + 'x'.repeat(30_000)
    const { answers } = read(protocol('AGBPL', own, [[wrong, ['DSAN820 Satz 25 Baustein angtst (1/1) Feld bbnrgtst Wert >12345678<', 'DSAN110 Satz 25 Feld vsnr']]], []))
    expect(answers).toHaveLength(1)
    expect(answers[0]!.data).toMatchObject({ result: 'rejected', errors: [{ code: 'DSAN820', text: 'Personalnummer 17: Satz 25 Baustein angtst (1/1) Feld bbnrgtst Wert >12345678<' }, { code: 'DSAN110', text: 'Personalnummer 17: Satz 25 Feld vsnr' }] })
  })
  test('8.4: Fehler der ganzen Datei, Buchführung', () => {
    expect(read(protocol('AGBPF', own, [], ['DAFE253 Die Sendung wird nicht erwartet. Eingangsdaten gelöscht.'])).answers).toMatchObject([
      { reference: 'AGBPF 20261230101112345001 3', data: { books: true, result: 'rejected', errors: [{ code: 'DAFE253', text: 'Die Sendung wird nicht erwartet. Eingangsdaten gelöscht.' }] } },
    ])
  })
})

describe('Statusmeldung (DSSM)', () => {
  test('Stelle 61 bis 292: Datei, Betrieb, Stand', () => {
    const { answers } = read(status({ sender: own.sender, number: 1, company: '12345671', code: 'E60', text: 'Weiterleitung an den prüfenden Rentenversicherungsträger erfolgt am 04.01.2027.' }))
    expect(answers).toMatchObject([{ reference: null, company: '12345671', data: { kind: 'audit', result: 'status', books: false, file: 1, code: 'E60', text: 'Weiterleitung an den prüfenden Rentenversicherungsträger erfolgt am 04.01.2027.', changes: [] } }])
  })
  test('mit Grunddaten für Meldekorrekturen (DSGM), Differenz mit Vorzeichen', () => {
    const { answers } = read(status({ sender: own.sender, number: 1, company: '12345671', code: 'E70', text: 'Datei für Meldekorrekturen bereitgestellt am 04.03.2027.' }, [
      correction({ sender: own.sender, number: '17', name: 'Mustermann', first: 'Max', parts: [{ from: '20250101', to: '20251231', amount: -1775_20 }, { from: '20260101', to: '20260630', amount: 888_00 }] }),
    ]))
    expect(answers).toHaveLength(1)
    expect(answers[0]!.data).toMatchObject({ code: 'E70', changes: [{ who: 'Max Mustermann', from: '2025-01-01', to: '2025-12-31', amount: -1775_20 }, { who: 'Max Mustermann', from: '2026-01-01', to: '2026-06-30', amount: 888_00 }] })
  })
  test('mit der Ursprungsmeldung (DSUM) entsteht ein Vorschlag für die berichtigte Meldung, ohne sie einer für eine neue', () => {
    const more = { sender: own.sender, number: '17', name: 'Mustermann', first: 'Max' }
    const { answers } = read(status({ sender: own.sender, number: 1, company: '12345671', code: 'E70', text: 'Bereitgestellt.' }, [
      correction({ ...more, parts: [{ from: '20250101', to: '20250630', amount: 888_00 }, { from: '20250701', to: '20251231', amount: 100_00 }] }),
      original({ ...more, from: '20250101', to: '20251231', pay: 1_776_40, reason: '50' }),
      correction({ ...more, parts: [{ from: '20260601', to: '20261231', amount: 525_10 }] }),
    ]))
    const { data } = answers[0]!
    expect(data).toMatchObject({ changes: [{ amount: 888_00, old: { pay: 1_776_40, reason: '50', group: '1111' } }, { amount: 100_00, old: { from: '2025-01-01' } }, { amount: 525_10 }] })
    const { facts } = viewOf({ row: { data } } as unknown as AnswerContext)
    const proposals = facts.filter(([label]) => label.startsWith('Vorschlag')).map(([, text]) => text.replace(/\u00a0/g, ' '))
    // 1,776.40 + 888.00 + 100.00
    expect(proposals).toEqual([expect.stringMatching(/^Meldung mit Grund 50 .* über 1\.776,40 € stornieren, neu melden mit 2\.764,40 €\.$/), expect.stringMatching(/^Es gab keine Meldung\. Neu melden .* mit 525,10 €, Beitragsgruppen 1111/)])
  })
  test('zweimal gelesen ist es dieselbe Antwort, eine andere Fassung bleibt für Menschen', () => {
    const text = status({ sender: own.sender, number: 1, company: '12345671', code: 'E50', text: 'Kein Prüftermin' })
    expect(read(text).answers[0]!.key).toBe(read(text).answers[0]!.key)
    expect(() => read(text.replace(/(DSSMEUBP .{30})05/, '$106'))).toThrow('Fassung')
    expect(() => read(auditFile(own.sender, 'RVBPL', []))).toThrow('nichts, was das Programm kennt')
  })
})
