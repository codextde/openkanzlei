import type { Db } from '../../db.ts'
import { jsonText } from '../../rows.ts'

/**
 * The clients whose menu shows the VAT pages. Companies always; a private person only with a VAT ID, a chosen taxation (an opted rental, § 9 UStG),
 * returns or bookings with VAT, or a business of their own in the income tax return; one that cannot be read may name a business. A business whose books are another client has its VAT there.
 */
export function concernedByVat(db: Db, clientId: number | null = null): Set<number> {
  const rows = db.all<{ id: number }>(
    `SELECT c.id FROM clients c WHERE ($id IS NULL OR c.id = $id) AND (
       c.legalForm <> 'privat' OR c.vatMethod <> 'none' OR c.vatPeriod <> 'none' OR COALESCE(c.vatId, '') <> ''
       OR EXISTS (SELECT 1 FROM vatReturns r WHERE r.clientId = c.id)
       OR EXISTS (SELECT 1 FROM postings p WHERE p.clientId = c.id AND p.vatCode IS NOT NULL)
       OR EXISTS (SELECT 1 FROM taxReturns t WHERE t.clientId = c.id AND t.kind = 'est' AND NOT json_valid(t.data))
       OR EXISTS (
         SELECT 1 FROM taxReturns t, json_each(${jsonText('t.data')}) part, json_each(CASE WHEN part.key LIKE 'business:%' AND part.type = 'array' THEN part.value ELSE '[]' END) business
         WHERE t.clientId = c.id AND t.kind = 'est' AND json_extract(business.value, '$.values.client') IS NULL
           AND COALESCE(json_extract(business.value, '$.values.name'), json_extract(business.value, '$.values.profit')) IS NOT NULL))`,
    { id: clientId },
  )
  return new Set(rows.map((r) => r.id))
}
