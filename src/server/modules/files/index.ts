import { client, defineModule, fileResponse, zId } from '../../module.ts'
import { requireReadable } from '../documents/access.ts'
import { documentsSchema } from './schema.ts'
import { getDocument, readDocument } from './service.ts'

export default defineModule({
  migrations: [documentsSchema],
  api: {
    get: client('belege:read', { id: zId }, (c, i) => {
      const doc = getDocument(c.db, c.clientId, i.id)
      requireReadable(c, c.clientId, doc)
      return doc
    }),
  },
  routes: {
    /** The file itself; ?download=1 saves it instead of showing it. */
    'GET /files/:clientId/:id': (c) => {
      const clientId = Number(c.params.clientId)
      c.requireClient(clientId, 'belege:read')
      const doc = getDocument(c.db, clientId, Number(c.params.id))
      requireReadable(c, clientId, doc)
      return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, c.url.searchParams.get('download') !== '1')
    },
  },
})
