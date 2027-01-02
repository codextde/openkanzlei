import { z } from 'zod'
import trust from '../../../../data/lohn/trustcenter.json' with { type: 'json' }
import { formatDate, localDay, localTime, today } from '../../../../core/dates.ts'
import { type AuditProcedure, servers } from '../../../../core/payroll/transport/procedures.ts'
import { hashCode, plainName } from '../../../../core/payroll/transport/request.ts'
import type { Db } from '../../../db.ts'
import { AppError, admin, client, type Client, type Ctx, fileResponse, type Module, type RouteCtx, type User, zId } from '../../../module.ts'
import { writeAudit } from '../../../access.ts'
import { ink, renderPdf } from '../../../pdf.ts'
import type { FirmProfile } from '../../system/settings.ts'
import { getSetting } from '../../system/settings.ts'
import { eubpSettings } from '../eubp.ts'
import { chains, confirmNumbers, lastNumber, unconfirmedBackup } from '../fileNumbers.ts'
import { clientOf, received } from '../files.ts'
import { mustBeFree, reportNumbers } from '../reportNumbers.ts'
import { type FileProcedure, fileProcedures, receiverName } from '../svFiles.ts'
import { auditFiles, isAudit } from '../svSent.ts'
import { titleOf } from './assign.ts'
import { fetchAnswers, keptFor } from './fetch.ts'
import { serverAddress } from './post.ts'
import { askAgain, filePair, sendFile, sentElsewhere, sentRows, settleSending } from './send.ts'
import { certifiedKey, createRequest, daysLeft, isEncrypted, keyOf, missingFor, mustBeStaff, officesInfo, openRequest, type Owner, ownerOf, releaseOf, requestOf, revoked, saveTransportSettings, setRelease, takeCertificate, takeOffices, takeRevoked, transportSettings } from './setup.ts'

/** The certificate of the firm speaks for all its clients: only an administrator of the whole firm touches it. */
const mayManage = (user: Pick<User, 'role'>, owner: Owner) => owner.clientId !== null || user.role === 'admin'
function managed(db: Db, user: Pick<User, 'role'>, c: Client): Owner {
  const owner = ownerOf(db, c)
  if (!owner.number) throw new AppError('Die Betriebsnummer des Absenders fehlt.')
  if (!mayManage(user, owner)) throw new AppError('Das Zertifikat der Kanzlei verwaltet ein Administrator.', undefined, 403)
  return owner
}
const mustSeeBooks = (c: Pick<Ctx, 'db' | 'can'>, clientId: number, id: number) => {
  if (c.db.value("SELECT 1 FROM payFiles WHERE id = ? AND clientId = ? AND procedure = 'auditBooks'", [id, clientId]) && !c.can('rewe:read', clientId)) throw new AppError('Für die Buchführung fehlt Ihnen das Recht.', undefined, 403)
}
const zNumber = (length: number) => z.string().trim().regex(new RegExp(`^([!-~]{${length}})?$`), `Die Nummer hat ${length} Zeichen.`)
const zAddress = z.string().trim().max(300).refine((url) => {
  try {
    return url === '' || Boolean(serverAddress(url))
  } catch {
    return false
  }
}, 'Erlaubt sind nur öffentliche Adressen mit https://.')

export const transportApi = {
  /** What is set up for the sender of this client, what is missing, and how the files fared. */
  svTransport: client('lohn:read', {}, (c) => {
    const owner = ownerOf(c.db, c.client)
    const manage = mayManage(c.user, owner)
    const [key, request] = [certifiedKey(c.db, owner), openRequest(c.db, owner)]
    const release = owner.clientId === null ? releaseOf(c.db, c.client) : null
    const backup = unconfirmedBackup(c.db)
    const list = revoked(c.db)
    const { name, ...firm } = owner.clientId === null ? { ...getSetting<FirmProfile>(c.db, 'firm', { name: '' }) } : c.client
    return {
      sender: owner.number, ofFirm: owner.clientId === null, manage, admin: c.user.role === 'admin', missing: missingFor(c.db, c.client), settings: transportSettings(c.db),
      release: release && { on: localDay(release.createdAt) }, numbers: Object.values(reportNumbers(c.client)).flat(), mayFetch: owner.clientId !== null || c.user.kind === 'staff', backup: backup && localTime(backup).slice(0, 10), revoked: list && { from: list.from.slice(0, 10), to: list.to.slice(0, 10) },
      servers: { gkv: { name: servers.gkv.name, test: servers.gkv.test, live: servers.gkv.live }, dsrv: { name: servers.dsrv.name, test: servers.dsrv.test, live: servers.dsrv.live } },
      proposal: { firm: plainName(name).slice(0, 64), person: plainName(eubpSettings(c.db, c.client).contact.name).slice(0, 64), city: firm.city ?? '' },
      certificate: key ? { firm: key.firm, person: key.person, from: key.validFrom!.slice(0, 10), to: key.validTo!.slice(0, 10), days: daysLeft(key) } : null,
      request: request ? { id: request.id, on: localDay(request.createdAt), firm: request.firm, person: request.person, ...(manage ? { hash: hashCode(keyOf(c.db, request)) } : { hash: null }) } : null,
      offices: officesInfo(c.db), keptFor, links: { request: trust.request, receivers: trust.receivers, revoked: trust.revoked },
      sendings: c.db.all<{ id: number; fileId: number; test: number; server: string; name: string; state: 'sending' | 'accepted' | 'refused'; trackingId: string | null; text: string | null; createdAt: string; by: string | null }>(
        'SELECT s.id, s.fileId, s.test, s.server, s.name, s.state, s.trackingId, s.text, s.createdAt, u.name AS by FROM svSendings s LEFT JOIN users u ON u.id = s.createdBy WHERE s.clientId = ? ORDER BY s.id DESC LIMIT 200', [c.clientId]),
      unread: manage ? c.db.all<{ id: number; name: string; receiver: string; fetchedAt: string; text: string | null }>('SELECT id, name, receiver, fetchedAt, text FROM svInbox WHERE number = ? AND clientId IS ? AND unread = 1 ORDER BY id DESC LIMIT 50', [owner.number, owner.clientId]) : [],
    }
  }),
  saveSvTransport: admin({ product: zNumber(7), modification: zNumber(8), fund: z.string().trim().regex(/^(S\d{7,9})?$/, 'Die Softwarenummer beginnt mit S, danach kommen sieben bis neun Ziffern.').default(''), test: z.boolean(), gkv: zAddress, dsrv: zAddress }, (c, i) => {
    if (Boolean(i.product) !== Boolean(i.modification)) throw new AppError('Die ITSG vergibt beide Nummern zusammen. Bitte beide eintragen oder beide leer lassen.', i.product ? 'modification' : 'product')
    saveTransportSettings(c.db, i)
    c.audit('update', 'svTransport', null, i)
  }),
  createSvRequest: client('lohn:commit', { firm: z.string().trim().min(1, 'Name fehlt').max(64), person: z.string().trim().min(1, 'Ansprechpartner fehlt').max(64) }, async (c, i) => {
    const owner = managed(c.db, c.user, c.client)
    const id = await createRequest(c.db, { ...i, number: owner.number }, owner, c.user.id)
    c.audit('create', 'svKey', id, { number: owner.number, ...i })
    return id
  }),
  discardSvRequest: client('lohn:commit', { id: zId }, (c, i) => {
    const row = requestOf(c.db, managed(c.db, c.user, c.client), i.id)
    if (row.certificate) throw new AppError('Zu diesem Antrag gibt es schon ein Zertifikat.')
    c.db.remove('svKeys', row.id)
    c.audit('delete', 'svKey', row.id, { number: row.number })
  }),
  /** The certificate of the firm for this client, with the numbers it has now. */
  releaseSvClient: client('lohn:commit', { on: z.boolean() }, (c, i) => {
    managed(c.db, c.user, c.client)
    if (ownerOf(c.db, c.client).clientId !== null) throw new AppError('Dieser Mandant sendet mit seinem eigenen Zertifikat.')
    if (i.on) mustBeFree(c, reportNumbers(c.client))
    c.audit(i.on ? 'release' : 'withdraw', 'svRelease', c.clientId, setRelease(c.db, c.client, i.on, c.user.id))
  }),
  /** The last number of every row of files, for a program that takes over or a backup that was brought back. */
  svNumbers: admin({}, (c) => {
    const names = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM clients').map((x) => [x.id, x.name]))
    return {
      list: chains(c.db).map((x) => ({ ...x, title: titleOf(x.procedure), receiverName: receiverName(x.receiver), client: x.clientId === null ? null : (names.get(x.clientId) ?? null) })),
      procedures: Object.entries({ ...fileProcedures, ...auditFiles }).map(([value, { title }]) => ({ value: value as FileProcedure | AuditProcedure, label: title, audit: isAudit(value) })),
    }
  }),
  /** `lower`: numbers here are wrong and the count goes on behind a smaller one. */
  confirmSvNumbers: admin({ lower: z.boolean().default(false), list: z.array(z.object({ sender: z.string().regex(/^\d{8}$/, 'Die Betriebsnummer hat acht Ziffern'), procedure: z.enum([...Object.keys(fileProcedures), ...Object.keys(auditFiles)] as [FileProcedure | AuditProcedure]), receiver: z.string().regex(/^\d{8}$/, 'Die Annahmestelle hat acht Ziffern'), clientId: zId.nullable(), number: z.number().int().min(0).max(lastNumber) })).max(1000) }, (c, i) => {
    const low = chains(c.db).filter((x) => i.list.some((n) => n.sender === x.sender && n.procedure === x.procedure && n.receiver === x.receiver && n.clientId === x.clientId && n.number < x.number))
    // Files for the audit begin anew by themselves.
    const stuck = low.find((x) => !i.lower || x.clientId !== null)
    if (stuck) throw new AppError(`${titleOf(stuck.procedure)} an ${receiverName(stuck.receiver)}: Nummer ${stuck.number} ist hier schon vergeben, eine kleinere geht nicht.`)
    confirmNumbers(c.db, i.list)
    c.audit('confirm', 'svNumbers', null, { ...i, ...(low.length ? { lowered: low.map(({ number, ...x }) => ({ ...x, before: number })) } : {}) })
  }),
  sendSvFile: client('lohn:commit', { id: zId }, (c, i) => {
    mustSeeBooks(c, c.clientId, i.id)
    return sendFile(c.db, c.client, i.id, c.user.id)
  }),
  sentSvElsewhere: client('lohn:commit', { id: zId }, (c, i) => {
    mustSeeBooks(c, c.clientId, i.id)
    sentElsewhere(c.db, c.client, i.id, c.user.id)
  }),
  settleSvSending: client('lohn:commit', { id: zId, arrived: z.boolean() }, (c, i) => {
    settleSending(c.db, c.client, i.id, i.arrived, c.user.id)
    c.audit(i.arrived ? 'accepted' : 'refused', 'svSending', i.id, { byHand: true })
  }),
  svSentRows: client('lohn:read', { id: zId }, (c, i) => sentRows(c.db, c.clientId, i.id).map(({ id, who, title }) => ({ id, who, title }))),
  askSvAgain: client('lohn:commit', { id: zId, records: z.array(zId).min(1).max(1000) }, (c, i) => askAgain(c.db, c.client, i.id, i.records, c.user.id)),
  fetchSvAnswers: client('lohn:write', {}, (c) => {
    mustBeStaff(c.user, ownerOf(c.db, c.client))
    return fetchAnswers(c.db, c.client, c.user.id)
  }),
  doneSvAnswer: client('lohn:write', { id: zId }, (c, i) => {
    const owner = managed(c.db, c.user, c.client)
    if (!c.db.run('UPDATE svInbox SET unread = 0, data = NULL WHERE id = ? AND number = ? AND clientId IS ?', [i.id, owner.number, owner.clientId]).changes) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    c.audit('update', 'svInbox', i.id)
  }),
}

const idOf = (c: RouteCtx): number => {
  const id = zId.safeParse(Number(c.params.id))
  if (!id.success) throw new AppError('Diese Adresse stimmt nicht.', undefined, 404)
  return id.data
}
const committing = (c: RouteCtx): Client => c.requireClient(Number(c.params.clientId), 'lohn:commit')

/** The paper beside the request: number, firm, person and the hash code (Antragsverfahren, step 4). */
const hashPdf = (k: { number: string; firm: string; person: string }, hash: string): Promise<Uint8Array> =>
  renderPdf({
    info: { title: `Hashcode ${k.number}` },
    content: [
      { text: 'Hashcode des öffentlichen Schlüssels', fontSize: 14, bold: true, margin: [0, 0, 0, 4] },
      { text: 'Anlage zum Zertifizierungsantrag beim ITSG Trust Center für Arbeitgeber', color: ink.muted, margin: [0, 0, 0, 16] },
      { table: { widths: [150, '*'], body: [['Teilnehmernummer', k.number], ['Name der Firma', k.firm], ['Name der Kontaktperson', k.person], ['Schlüssel', 'RSA, 4096 Bit'], ['Erstellt am', formatDate(today())]].map(([label, value]) => [{ text: label!, color: ink.muted }, { text: value! }]) }, layout: 'noBorders', margin: [0, 0, 0, 16] },
      { text: 'Hashcode (SHA-256)', color: ink.muted }, { text: `${hash.slice(0, 32)}\n${hash.slice(32)}`, fontSize: 13, characterSpacing: 0.6, margin: [0, 2, 0, 0] },
    ],
  })

export const transportRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/sv-request/:id': (c) => {
    const row = requestOf(c.db, managed(c.db, c.user!, committing(c)), idOf(c))
    return fileResponse(Buffer.from(row.request, 'base64'), `${row.number}.p10`, 'application/pkcs10')
  },
  'GET /payroll/:clientId/sv-request/:id/hash': async (c) => {
    const row = requestOf(c.db, managed(c.db, c.user!, committing(c)), idOf(c))
    return fileResponse(await hashPdf(row, hashCode(keyOf(c.db, row))), `${row.number} Hashcode.pdf`, 'application/pdf')
  },
  'POST /payroll/:clientId/import/sv-certificate': async (c) => {
    const client = committing(c)
    const owner = managed(c.db, c.user!, client)
    const { bytes } = await received(c)
    const row = c.db.tx(() => {
      const taken = takeCertificate(c.db, owner, bytes)
      writeAudit(c.db, c.user!.id, client.id, 'certificate', 'svKey', taken.id, { number: owner.number })
      return taken
    })
    return Response.json({ id: row.id })
  },
  'POST /payroll/:clientId/import/sv-offices': async (c) => {
    const client = committing(c)
    if (c.user!.role !== 'admin') throw new AppError('Die Liste der Annahmestellen gilt für die ganze Kanzlei. Ein Administrator kann sie einlesen.', undefined, 403)
    const { bytes } = await received(c)
    const count = c.db.tx(() => {
      const n = takeOffices(c.db, bytes)
      writeAudit(c.db, c.user!.id, client.id, 'update', 'svOffices', null, { count: n })
      return n
    })
    return Response.json({ count })
  },
  'POST /payroll/:clientId/import/sv-revoked': async (c) => {
    const client = committing(c)
    if (c.user!.role !== 'admin') throw new AppError('Die Sperrliste gilt für die ganze Kanzlei. Ein Administrator kann sie einlesen.', undefined, 403)
    const { bytes } = await received(c)
    const { from, to } = takeRevoked(c.db, bytes)
    writeAudit(c.db, c.user!.id, client.id, 'update', 'svRevoked', null, { from, to })
    return Response.json({ to: to.slice(0, 10) })
  },
  /** The encrypted file and its order record, signed in the name of the sender. */
  'GET /payroll/:clientId/sv-file/:id/encrypted': (c) => {
    const client = committing(c)
    mustSeeBooks(c, client.id, idOf(c))
    const { name, bytes, test } = filePair(c.db, client, idOf(c))
    writeAudit(c.db, c.user!.id, client.id, 'export', 'svFile', idOf(c), { name, test })
    return fileResponse(bytes, name, 'application/zip')
  },
  'GET /payroll/:clientId/sv-answer/:id': (c) => {
    const owner = managed(c.db, c.user!, clientOf(c))
    const row = c.db.one<{ name: string; data: Uint8Array | null }>('SELECT name, data FROM svInbox WHERE id = ? AND number = ? AND clientId IS ?', [idOf(c), owner.number, owner.clientId])
    if (!row?.data) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    // Still encrypted when it could not be opened.
    return fileResponse(row.data, `${row.name.replace(/\W/g, '') || 'Rueckmeldung'}.${isEncrypted(row.data) ? 'p7m' : 'txt'}`, 'application/octet-stream')
  },
}
