import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { type Match, matchProgramme, type Programme, type Sector, sectors, type SubsidyKind, subsidyKinds, type SubsidyProfile } from '../../../core/advisory/subsidies.ts'
import { states } from '../../../core/advisory/calc/types.ts'
import { addDays, formatDate, today, year } from '../../../core/dates.ts'
import type { State } from '../../../core/tax/est.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, type Ctx, fileResponse, firm, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { reportPdf } from '../../pdf.ts'
import { clientSetting, fiscalYears, saveClientSetting } from '../clients/index.ts'
import { employees } from '../payroll/service.ts'
import { addTask } from '../practice/tasks.ts'
import { hgbStatement } from '../reports/service.ts'
import { bookYears } from './books.ts'
import { h2, small } from './printKit.ts'

type Row = Programme & { id: number }
export type Stored = Omit<SubsidyProfile, 'state'>
const keys = <K extends string>(o: Record<K, string>) => z.array(z.enum(Object.keys(o) as [K])).max(20)
const link = z.string().trim().max(500).refine((s) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(s), 'Bitte die Internetadresse des Programms angeben, mit https://')
const zProgramme = {
  name: z.string().trim().min(3, 'Name fehlt').max(200), provider: z.string().trim().min(2, 'Wer fördert, fehlt').max(200), link, kind: z.enum(Object.keys(subsidyKinds) as [SubsidyKind]), amount: z.string().trim().max(300), conditions: z.string().trim().max(3000),
  sectors: keys(sectors), states: keys(states), maxEmployees: z.number().int().min(1).max(100_000).nullable(), maxTurnover: zCents.nullable(), maxBalance: zCents.nullable(), maxAge: z.number().int().min(0).max(200).nullable(), deadline: zDate.nullable(), beforeStart: z.boolean(), checkedOn: zDate,
}

const programmes = (db: Db): Row[] => readRows('Förderprogramm', db.all<{ id: number; data: string }>('SELECT id, data FROM advisoryProgrammes ORDER BY name COLLATE NOCASE'), (r) => ({ id: r.id, ...(JSON.parse(r.data) as Programme) }))
function programme(db: Db, id: number): Row {
  const row = programmes(db).find((p) => p.id === id)
  if (!row) throw new AppError('Dieses Programm gibt es nicht mehr.', undefined, 404)
  return row
}

/** What is known without asking: people in the payroll, turnover and balance sheet of the last closed year. */
function guess(db: Db, c: Client, mayPayroll: boolean): Stored {
  const last = c.legalForm === 'privat' ? undefined : bookYears(db, c.id, today()).at(-1)
  const fy = last && fiscalYears(db, c.id).find((y) => y.end === last.end)
  const staff = mayPayroll ? employees(db, c.id).length : 0
  return { sectors: [], employees: staff || null, turnover: last ? last.revenue : null, balance: fy && c.profitMethod === 'bilanz' ? (hgbStatement(db, c.id, fy).total?.aktiva ?? null) : null, founded: null }
}
/** The saved answers; until then what the books say. */
function profileOf(c: Ctx, person: Client): SubsidyProfile & { saved: boolean } {
  const saved = clientSetting<{ profile: Stored | null }>(person, 'advisory.subsidies', { profile: null }).profile
  return { ...(saved ?? guess(c.db, person, c.can('lohn:read', person.id))), state: person.state as State, saved: saved !== null }
}
const order = { yes: 0, open: 1, no: 2 }
function matches(db: Db, profile: SubsidyProfile): (Row & { match: Match })[] {
  return programmes(db).map((p) => ({ ...p, match: matchProgramme(p, profile, today()) })).sort((a, b) => order[a.match.fit] - order[b.match.fit])
}

export const subsidyApi = {
  subsidies: client('beratung:read', {}, (c) => {
    const profile = profileOf(c, c.client)
    return { profile, programmes: matches(c.db, profile) }
  }),
  saveSubsidyProfile: client('beratung:write', { sectors: keys(sectors), employees: z.number().min(0).max(1_000_000).nullable(), turnover: zCents.nullable(), balance: zCents.nullable(), founded: z.number().int().min(1500, 'Bitte das Jahr mit vier Ziffern').max(year(today()) + 1).nullable() }, (c, i) => {
    const { sectors: list, employees: people, turnover, balance, founded } = i
    saveClientSetting(c.db, c.clientId, 'advisory.subsidies', { profile: { sectors: list as Sector[], employees: people, turnover, balance, founded } satisfies Stored })
    return true
  }),
  saveProgramme: firm('beratung:write', { id: zId.optional(), ...zProgramme }, (c, { id, ...i }) => {
    if (i.checkedOn > today()) throw new AppError('Der Tag der Prüfung liegt in der Zukunft.', 'checkedOn')
    const row = { name: i.name, data: JSON.stringify(i), changedAt: new Date().toISOString(), changedBy: c.user.id }
    if (!id) return { id: c.db.insert('advisoryProgrammes', row) }
    programme(c.db, id)
    c.db.update('advisoryProgrammes', id, row)
    c.audit('update', 'advisoryProgramme', id, { name: i.name })
    return { id }
  }),
  removeProgramme: firm('beratung:write', { id: zId }, (c, i) => {
    c.audit('delete', 'advisoryProgramme', i.id, programme(c.db, i.id))
    return c.db.remove('advisoryProgrammes', i.id) > 0
  }),
  /** Whom to call about a programme. */
  subsidyClients: firm('beratung:read', { id: zId }, (c, i) => {
    const p = programme(c.db, i.id)
    return readRows('Mandant', visibleClients(c.db, c.user, 'beratung:read').map((id) => getClient(c.db, id)).filter((k) => !k.archived && k.legalForm !== 'privat'), (k) => {
      const { fit, reasons } = matchProgramme(p, profileOf(c, k), today())
      return fit === 'no' ? [] : [{ clientId: k.id, name: k.name, fit, open: reasons.map((r) => r.text) }]
    }).flat().sort((a, b) => order[a.fit] - order[b.fit])
  }),
  /** A task two weeks before the deadline, or in a week. */
  subsidyTask: client('beratung:write', { id: zId }, (c, i) => {
    if (!c.can('kanzlei:write', c.clientId)) throw new AppError('Für die Aufgaben der Kanzlei fehlt das Recht.', undefined, 403)
    const p = programme(c.db, i.id)
    const early = p.deadline && addDays(p.deadline, -14)
    return { taskId: addTask(c.db, { clientId: c.clientId, title: `Förderantrag vorbereiten: ${p.name}`, text: `${p.provider}\n${p.link}${p.beforeStart ? '\nAntrag vor Beginn des Vorhabens stellen.' : ''}`, due: early && early > today() ? early : addDays(today(), 7), userId: c.user.id, link: `/m/${c.clientId}/finanzierung?ansicht=foerderung`, createdBy: c.user.id }) }
  }),
}

async function subsidyPdf(c: RouteCtx): Promise<Response> {
  const person = c.requireClient(Number(c.params.client), 'beratung:read')
  const list = matches(c.db, profileOf(c, person)).filter((p) => p.match.fit !== 'no')
  if (!list.length) throw new AppError('Für diesen Mandanten passt noch kein Programm der Liste.')
  const content = list.flatMap((p): Content[] => [
    h2(p.name), { text: [p.provider, subsidyKinds[p.kind], p.amount].filter(Boolean).join(', '), bold: true },
    ...(p.conditions ? [{ text: p.conditions, margin: [0, 3, 0, 0] } as Content] : []),
    ...[[p.beforeStart && 'Antrag vor Beginn des Vorhabens stellen.', p.deadline && `Frist: ${formatDate(p.deadline)}.`, p.match.reasons.length > 0 && `Noch zu klären: ${p.match.reasons.map((r) => r.text).join(', ')}.`].filter(Boolean).join(' ')].flatMap((text): Content[] => (text ? [{ text, margin: [0, 3, 0, 0] }] : [])),
    { text: p.link, link: p.link, fontSize: 8, margin: [0, 3, 0, 0] }, small(`Bedingungen zuletzt geprüft am ${formatDate(p.checkedOn)}`),
  ])
  return fileResponse(await reportPdf(c.db, person, { title: 'Fördermittel', subtitle: `Auswahl für ${person.name}`, content: [...content, small('Vorauswahl nach Branche, Größe und Bundesland. Maßgeblich sind die Bedingungen des Fördergebers am Tag des Antrags. Einen Anspruch auf Förderung gibt es in der Regel nicht.')] }), `Fördermittel ${today()}.pdf`, 'application/pdf', true)
}
export const subsidyRoutes = { 'GET /advisory/:client/subsidies/pdf': subsidyPdf }
