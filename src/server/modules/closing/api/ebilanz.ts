import { z } from 'zod'
import { incomeKinds, revisions } from '../../../../core/closing/ebilanz/master.ts'
import { standards } from '../../../../core/closing/ebilanz/model.ts'
import { releases, type TaxonomyVersion } from '../../../../core/closing/ebilanz/taxonomy.ts'
import { AppError, client, firm, zCents, zId } from '../../../module.ts'
import { approvalRef } from '../../elster/service.ts'
import { approvalFor, requireStaff } from '../../portal/service.ts'
import { ebilanzFiling, ebilanzOf, fileEbilanz, masterExtras, masterOf, saveMasterExtras, saveYearChoices, taxForm, taxonomyVersion, yearChoices } from '../ebilanz.ts'
import { askForEbilanz, statementNames, targets, treeOf } from '../ebilanzView.ts'
import { filePartnerEbilanz, partnerEbilanz, partnerRecords } from '../partnerEbilanz.ts'
import { downloadTaxonomy, installTaxonomy, loadTaxonomy, taxonomyStates } from '../taxonomy.ts'
import { inYear } from './kit.ts'

const zVersion = z.enum(Object.keys(releases) as [TaxonomyVersion, ...TaxonomyVersion[]])
const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string]

export const ebilanzApi = {
  ebilanz: inYear('abschluss:read', {}, ({ db, client: c, fy }) => {
    if (c.profitMethod !== 'bilanz') throw new AppError('Eine E-Bilanz gibt es nur bei Bilanzierung. Dieser Mandant gibt die Anlage EÜR ab.')
    const choices = yearChoices(db, fy)
    const version = taxonomyVersion(fy, choices)
    const base = { version, automatic: taxonomyVersion(fy, { ...choices, version: null }), taxonomies: taxonomyStates(db), choices, extras: masterExtras(c, db), options: { standards, revisions, incomeKinds } }
    const taxonomy = loadTaxonomy(db, version)
    const filing = ebilanzFiling(db, fy)
    const approval = filing && approvalFor(db, approvalRef(filing.id))
    const state = { filing: filing && { id: filing.id, status: filing.status, sentAt: filing.sentAt, ticket: filing.ticket }, approval: approval && { status: approval.status, answeredBy: approval.answeredBy, comment: approval.comment } }
    if (!taxonomy) return { ...base, ...state, report: null }
    const r = ebilanzOf(db, c, fy, taxonomy)
    return {
      ...base, ...state,
      report: {
        form: r.report.form, partnerBalances: r.master.partners.reduce((n, p) => n + Number(p.specialBalance) + Number(p.supplementaryBalance), 0), standard: r.standard, master: r.master, findings: r.findings, differences: r.differences, total: r.report.values.get('bs.ass') ?? 0, profit: r.report.profit, count: r.report.values.size + r.report.nil.size, nil: r.report.nil.size,
        placements: r.report.placements.map((p) => ({ ...p, label: taxonomy.positions.find((x) => x.id === p.element)?.label ?? null })), corrections: r.choices.corrections.map((k) => ({ ...k, label: taxonomy.positions.find((x) => x.id === k.element)?.label ?? k.element })),
        correctionOptions: r.report.form === 'KSt' ? [] : taxonomy.positions.filter((p) => p.type === 'monetary' && /^fpl\.(additions|deductions)\./.test(p.id) && p.calc && p.forms.includes(taxForm(c)) && !taxonomy.positions.some((x) => x.parent === p.id && x.calc)).map((p) => ({ id: p.id, label: p.label })),
      },
    }
  }),
  ebilanzTree: inYear('abschluss:read', {}, ({ db, client: c, fy }) => ({ names: statementNames, rows: treeOf(ebilanzOf(db, c, fy)) })),
  ebilanzTargets: inYear('abschluss:read', { query: z.string().max(100) }, ({ db, client: c, fy }, i) => targets(ebilanzOf(db, c, fy), i.query)),
  /** element null: back to the automatic position. */
  saveMapping: inYear('abschluss:write', { account: z.string().max(12), element: z.string().max(200).nullable() }, ({ db, client: c, clientId, fy, audit }, i) => {
    if (i.element && !targets(ebilanzOf(db, c, fy), i.element).some((t) => t.id === i.element)) throw new AppError('Diese Position ist für den Mandanten nicht zulässig.')
    db.run('DELETE FROM taxonomyMappings WHERE clientId = ? AND account = ?', [clientId, i.account])
    if (i.element) db.run('INSERT INTO taxonomyMappings (clientId, account, element) VALUES (?, ?, ?)', [clientId, i.account, i.element])
    audit('update', 'taxonomyMapping', i.account, { element: i.element })
    return true
  }),
  saveEbilanz: inYear('abschluss:write', {
    choices: z.object({ standard: z.enum(keysOf(standards)).nullable(), final: z.boolean(), revision: z.enum(keysOf(revisions)), corrections: z.array(z.object({ element: z.string().max(200), amount: zCents })).max(100), version: zVersion.nullable() }),
    extras: z.object({ business: z.string().trim().max(200), income: z.enum(keysOf(incomeKinds)), houseNo: z.string().trim().max(10), businessId: z.string().trim().regex(/^(DE\d{9}(-\d{5})?)?$/, 'So sieht die Nummer aus: DE123456789-00001'), option1a: z.boolean() }),
  }, ({ db, client: c, fy }, i) => {
    if (i.choices.version && !(fy.start >= releases[i.choices.version].from)) throw new AppError(`Die Taxonomie ${i.choices.version} gilt noch nicht für dieses Wirtschaftsjahr.`, 'version')
    saveYearChoices(db, fy, i.choices)
    saveMasterExtras(db, c, i.extras)
    return true
  }),
  fileEbilanz: inYear('abschluss:write', {}, ({ db, client: c, fy, user, audit }) => {
    const errors = ebilanzOf(db, c, fy).findings.filter((f) => f.level === 'error')
    if (errors.length) throw new AppError(`Die Prüfung meldet noch ${errors.length === 1 ? 'einen Fehler' : `${errors.length} Fehler`}: ${errors[0]!.text}`)
    const id = fileEbilanz(db, c, fy, user.id)
    audit('prepare', 'ebilanz', id, { year: fy.name })
    return id
  }),
  /** Records of the special and supplementary balance sheets, one for each. */
  ebilanzPartners: inYear('abschluss:read', {}, ({ db, client: c, fy }) => {
    const joint = masterOf(db, c, fy)
    return partnerRecords(db, c, fy).map((record) => {
      const { report, findings } = partnerEbilanz(db, c, fy, record, joint)
      const { shareholder, kind, name, title, filing } = record
      return {
        shareholderId: shareholder.id, number: shareholder.number, kind, name, title, total: report.values.get('bs.ass') ?? 0, profit: report.profit, capital: record.book.capital.closing, findings,
        filing: filing && { id: filing.id, status: filing.status },
      }
    })
  }),
  filePartnerEbilanz: inYear('abschluss:write', { shareholderId: zId, kind: z.enum(['special', 'supplement']) }, ({ db, client: c, fy, user, audit }, i) => {
    const id = filePartnerEbilanz(db, c, fy, i.shareholderId, i.kind, user.id)
    audit('prepare', 'ebilanz', id, { year: fy.name, shareholderId: i.shareholderId, kind: i.kind })
    return id
  }),
  askEbilanz: inYear('abschluss:write', { message: z.string().trim().max(2000).nullable() }, ({ db, client: c, fy, user }, i) => askForEbilanz(db, c, fy, i.message, user.id)),

  taxonomies: firm('abschluss:read', {}, (c) => taxonomyStates(c.db)),
  loadTaxonomy: client('abschluss:write', { version: zVersion }, async (c, i) => {
    requireStaff(c.user)
    installTaxonomy(c.db, i.version, await downloadTaxonomy(i.version))
    c.audit('download', 'taxonomy', i.version)
    return true
  }),
}
