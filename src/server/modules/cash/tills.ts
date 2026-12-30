import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { noticeGaps, noticeOf, type TillChange, tillKinds, tseId, tseKinds } from '../../../core/cash/tills.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zDate } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
const day = zDate.nullable().default(null)
export const zTill = z.object({
  kind: z.enum(Object.keys(tillKinds) as [keyof typeof tillKinds]), serial: z.string().trim().min(1, 'Die Seriennummer der Kasse fehlt.').max(80), maker: text(80), model: text(80), software: text(80), version: text(40),
  tseKind: z.enum(Object.keys(tseKinds) as [keyof typeof tseKinds]).nullable(), tseSerial: text(130), tseCertificate: text(60), tseStarted: day, place: text(160), note: text(300),
  acquired: zDate, started: day, retired: day, reason: text(120), reportedAt: day, retiredReportedAt: day,
})
export type Till = z.output<typeof zTill> & { id: number }

/** One month after buying or retiring a till; older ones were due by 31 July 2025, those gone by then not at all (BMF 28.06.2024). */
function reportDue(t: Till): string | null {
  const due = (day: string) => (day < '2025-07-01' ? '2025-07-31' : addMonths(day, 1))
  if (!t.reportedAt) return t.retired && t.retired < '2025-07-01' ? null : due(t.acquired)
  return t.retired && !t.retiredReportedAt ? due(t.retired) : null
}

export const listTills = (db: Db, clientId: number) => db.all<Till>('SELECT * FROM cashTills WHERE clientId = ? ORDER BY retired IS NOT NULL, acquired', [clientId]).map((t) => ({ ...t, due: reportDue(t), gaps: reportDue(t) ? noticeGaps(t) : [] }))

export function saveTill(db: Db, client: Client, input: z.output<typeof zTill>, id?: number): number {
  if (input.retired && input.retired < input.acquired) throw new AppError('Die Abschaffung liegt vor der Anschaffung.', 'retired')
  if (input.started && input.started < input.acquired) throw new AppError('Die Inbetriebnahme liegt vor der Anschaffung.', 'started')
  const till = { ...input, tseSerial: input.tseSerial?.replace(/\s/g, '').toUpperCase() || null, tseCertificate: input.tseCertificate && (tseId(input.tseCertificate) ?? input.tseCertificate) }
  if (!id) return db.insert('cashTills', { ...till, clientId: client.id, createdAt: new Date().toISOString() })
  if (!db.value('SELECT id FROM cashTills WHERE id = ? AND clientId = ?', [id, client.id])) throw new AppError('Diese Kasse gibt es nicht.', undefined, 404)
  db.update('cashTills', id, till)
  return id
}

const notices = { first: 'Erste Mitteilung für diese Betriebsstätte', change: 'Änderung', closed: 'Alle Kassensysteme sind außer Betrieb. Geben Sie die Betriebsstätte auf, tragen Sie im Formular auch deren Außerbetriebnahme ein.', none: 'Alles gemeldet, derzeit ist keine Mitteilung fällig' } as const
const changes = { new: 'neu', retired: 'außer Betrieb' } as const

/** The form in Mein ELSTER field by field and in its order, per place. Its file format is only open to registered developers. */
export function tillsPdf(db: Db, client: Client): Promise<Uint8Array> {
  const address = [client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const facts = (rows: (false | [string, string | null | undefined])[]): Content => ({ layout: 'noBorders', table: { widths: [190, '*'], body: rows.filter((r) => r !== false).map(([k, v]) => [{ text: k, style: 'muted' }, v || '–']) } })
  const sheet = ({ till: t, change }: { till: Till; change: TillChange }, i: number): Content => {
    const gaps = noticeGaps(t)
    return { unbreakable: true, margin: [0, 8, 0, 6], stack: [
      { text: `${i + 1}. ${tillKinds[t.kind]}${change ? ` (${changes[change]})` : ' (schon gemeldet, trotzdem wieder angeben)'}`, bold: true, margin: [0, 0, 0, 3] },
      facts([
        ['Art des Aufzeichnungssystems', tillKinds[t.kind]], ['Software', t.software ?? (['taxi', 'odometer'].includes(t.kind) ? 'Keine' : null)], ['Software-Version', t.version], ['Seriennummer', t.serial], ['Hersteller', t.maker], ['Modell', t.model],
        ['Anschaffung', formatDate(t.acquired)], ['Inbetriebnahme', t.started && formatDate(t.started)], t.retired !== null && ['Außerbetriebnahme', formatDate(t.retired)], t.retired !== null && ['Grund', t.reason], t.note !== null && ['Bemerkungen', t.note],
        ['Seriennummer der TSE', t.tseSerial?.replace(/(\S{32})(?=\S)/g, '$1\n')], ['Inbetriebnahme der TSE', t.tseStarted && formatDate(t.tseStarted)], ['BSI-Zertifizierungs-ID', t.tseCertificate], ['Art der TSE', t.tseKind ? tseKinds[t.tseKind] : 'keine Angabe'],
      ]),
      ...(gaps.length > 0 ? [{ text: `Noch zu klären: ${gaps.join('; ')}.`, bold: true, margin: [0, 3, 0, 0] as [number, number, number, number] }] : []),
    ] }
  }
  return reportPdf(db, client, {
    title: 'Mitteilung der Kassensysteme', subtitle: `§ 146a Abs. 4 AO, Stand ${formatDate(today())}`,
    content: [
      facts([['Steuerpflichtiger', client.name], ['Steuernummer', client.taxNumber]]),
      ...[...Map.groupBy(listTills(db, client.id), (t) => t.place || address)].flatMap(([place, list]): Content[] => {
        const notice = noticeOf<Till>(list)
        return [{ text: `Betriebsstätte ${place}`, style: 'h2' }, facts([['Mitteilung', notices[notice.kind]], ['Zugeordnete Systeme', String(notice.count)]]), ...notice.tills.map(sheet)]
      }),
      { text: 'Die Mitteilung geht elektronisch über Mein ELSTER an das Finanzamt, Formular „Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Absatz 4 AO)“. Jede Mitteilung nennt alle Systeme der Betriebsstätte, auch die schon gemeldeten.', style: 'muted', margin: [0, 14, 0, 0] },
    ],
  })
}
