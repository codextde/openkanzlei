import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { answerSchemas } from '../../src/core/payroll/svAnswers.ts'
import { stamp, svLine } from '../../src/core/payroll/svRecords.ts'
import { writeXml } from '../../src/core/payroll/xmlSchema.ts'

const sentAt = '2027-01-04T08:00:00'
/** Fields in front of every record, from the office back to the employer. */
export const frame = (vf: string, first = 'ke', receiver = '12345671'): FieldValues =>
  first === 'ke' ? { vf, absn: '66667777', epnr: receiver, vernr: 1, ed: stamp(sentAt) } : { verfahren: vf, absendernummer: '66667777', empfaengernummer: receiver, 'versions-nr': 13, 'datum-erstellung': stamp(sentAt) }
export const name = (fmna: string, vona: string): FieldValues => ({ fmna, vona })
/** A file as an office writes it. */
export function answerFile(mark: string, lines: string[], number = 1): string {
  const values = { vfmm: mark, absn: '66667777', epnr: '12345671', ed: sentAt.slice(0, 10), dtnr: number, vernr: '01' }
  return [svLine({ name: 'VOSZ', values: { ...values, naab: 'Annahmestelle' } }), ...lines, svLine({ name: 'NCSZ', values: { ...values, zlsz: lines.length } })].map((l) => `${l}\n`).join('')
}

/** An answer of the health insurer to a request for a sick note, by the schema of eAU 3.0.0. */
export function sickNoteFile(a: { id: string; reference?: string; mark?: string; asked?: string; from?: string; to?: string; withdraws?: string }): string {
  const uuid = (id: string) => `${id.replace(/\W/g, '').padStart(8, '0').replace(/[^0-9a-f]/g, 'a')}-0000-4000-8000-000000000000`
  const id = { VSNR: '15070685C108' }
  return writeXml(answerSchemas.sickNote, {
    '@verfahren': 'EAU', '@release': '3.0.0', Header: { '@versionsnummer': '1.0.0', Verfahrensmerkmal: 'EAK', Absender: '64672791', Empfaenger: '12345671', Datum_Erstellung: sentAt, Dateifolgenummer: '1' },
    Body: { Verfahren: { Rueckmeldung_eAU_KK: [{
      '@Versionsnummer': '3.0.0', SteuerungsdatenKK: { Absendernummer: '64672791', Empfaengernummer: '12345671', Datum_Erstellung: sentAt, Datensatz_ID: uuid(a.id), Aktenzeichen_Verursacher: '1' },
      Art_der_Meldung: a.withdraws ? { Stornierung: { Datensatz_ID_Ursprungsmeldung: uuid(a.withdraws), Angaben_zur_Identifikation: id, Familienname: 'Heide', Vorname: 'Karla', Geburtsdatum: '1985-06-07' } } : { Rueckmeldung: {
        Betriebsnummer_Verursacher: '12345671', Referenz_ID: a.reference,
        Angaben_Arbeitnehmer: { eAU_Grundangabe_Name: { Vorname: 'Karla', Familienname: 'Heide' }, ...id, Angaben_zum_Nachweis: { Kennzeichen_der_Rueckmeldung: a.mark, Abwesenheit_ab_AG: a.asked, ...(a.to ? { Weitere_Angaben_zum_Nachweis: { Nachweis_seit: a.from, Nachweis_bis: { Tatsaechlich_Nachweis_bis: a.to } } } : {}) } },
      } },
    }] } },
  })
}
