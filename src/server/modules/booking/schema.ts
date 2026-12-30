export const bookingSchema = [
  `CREATE TABLE recurring (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('repeat','accrual')), name TEXT NOT NULL,
     every TEXT NOT NULL, day INTEGER NOT NULL, start TEXT NOT NULL, "end" TEXT, entry TEXT NOT NULL,
     amounts TEXT, skipped TEXT NOT NULL DEFAULT '[]', paused INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX recurringByClient ON recurring(clientId);
   CREATE TABLE bookingTemplates (
     id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), chart TEXT CHECK (chart IN ('skr03','skr04')), name TEXT NOT NULL, entry TEXT NOT NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER, CHECK (clientId IS NOT NULL OR chart IS NOT NULL));
   CREATE INDEX bookingTemplatesByClient ON bookingTemplates(clientId);
   CREATE TABLE batchTotals (batchId INTEGER PRIMARY KEY REFERENCES batches(id) ON DELETE CASCADE, total INTEGER NOT NULL);
   CREATE TABLE fxRates (currency TEXT NOT NULL, date TEXT NOT NULL, rate REAL NOT NULL, PRIMARY KEY (currency, date));
   CREATE INDEX entriesByAccount ON entries(clientId, account, contra);
   CREATE INDEX entriesByContra ON entries(clientId, contra);
   CREATE INDEX entriesByReversal ON entries(reversalOf) WHERE reversalOf IS NOT NULL;`,
  // Templates for all clients with one chart of the firm.
  'ALTER TABLE bookingTemplates ADD COLUMN ownChart INTEGER;',
  // Notes and to-dos of the firm on a posting. Questions to the client live in the portal.
  `CREATE TABLE entryNotes (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
     text TEXT NOT NULL, todo INTEGER NOT NULL DEFAULT 0, doneAt TEXT, userId INTEGER, at TEXT NOT NULL);
   CREATE INDEX entryNotesByEntry ON entryNotes(entryId);
   CREATE INDEX entryNotesByClient ON entryNotes(clientId) WHERE doneAt IS NULL;`,
  // Short code that brings a template up from the text field of the entry line.
  'ALTER TABLE bookingTemplates ADD COLUMN code TEXT;',
]
