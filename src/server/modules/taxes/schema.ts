/** What counts of a corporation tax return: what was handed in, otherwise what stands in it now. */
const counts = (row: string) => `CASE WHEN ${row}.status IN ('filed','assessed') AND ${row}.filedData IS NOT NULL THEN ${row}.filedData ELSE ${row}.data END`
const parentIn = (row: string) => `CASE json_type(${counts(row)}, '$.control[0].values.parent') WHEN 'integer' THEN json_extract(${counts(row)}, '$.control[0].values.parent') END`

export const taxSchema = [
  `CREATE TABLE taxReturns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('est','kst','gewst','fest','other')), title TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','requested','complete','working','review','client','filed','assessed')),
     userId INTEGER REFERENCES users(id), due TEXT, data TEXT NOT NULL DEFAULT '{}', note TEXT, corrected INTEGER NOT NULL DEFAULT 0,
     payable INTEGER, total INTEGER, filedData TEXT, filedResult TEXT, filedAt TEXT, filingId INTEGER,
     createdAt TEXT NOT NULL, createdBy INTEGER, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE UNIQUE INDEX taxReturnsOnce ON taxReturns(clientId, year, kind, title);
   CREATE INDEX taxReturnsByStatus ON taxReturns(year, status);
   CREATE TABLE taxReturnLog (id INTEGER PRIMARY KEY, returnId INTEGER NOT NULL REFERENCES taxReturns(id) ON DELETE CASCADE, at TEXT NOT NULL, userId INTEGER, action TEXT NOT NULL, detail TEXT);
   CREATE INDEX taxReturnLogByReturn ON taxReturnLog(returnId, id);
   CREATE TABLE taxFieldDocuments (returnId INTEGER NOT NULL REFERENCES taxReturns(id) ON DELETE CASCADE, path TEXT NOT NULL, documentId INTEGER NOT NULL REFERENCES documents(id), PRIMARY KEY (returnId, path, documentId));
   CREATE TABLE taxItems (
     id INTEGER PRIMARY KEY, returnId INTEGER NOT NULL REFERENCES taxReturns(id) ON DELETE CASCADE, key TEXT NOT NULL, title TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','asked','received','waived')), askedAt TEXT, doneAt TEXT, UNIQUE (returnId, key));

   CREATE TABLE taxAssessments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), returnId INTEGER REFERENCES taxReturns(id) ON DELETE SET NULL, kind TEXT NOT NULL, year INTEGER NOT NULL,
     date TEXT NOT NULL, delivery TEXT NOT NULL DEFAULT 'post', received TEXT, missingInstruction INTEGER NOT NULL DEFAULT 0, delivered TEXT NOT NULL, objectionEnd TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','objection','decided')), lines TEXT NOT NULL DEFAULT '[]',
     main INTEGER NOT NULL DEFAULT 0, soli INTEGER NOT NULL DEFAULT 0, church INTEGER NOT NULL DEFAULT 0, credited INTEGER NOT NULL DEFAULT 0, interest INTEGER NOT NULL DEFAULT 0,
     provisional TEXT, reserved INTEGER NOT NULL DEFAULT 0, basis TEXT, amends INTEGER REFERENCES taxAssessments(id), documentId INTEGER REFERENCES documents(id), note TEXT,
     objectionAt TEXT, suspended INTEGER NOT NULL DEFAULT 0, decidedAt TEXT, outcome TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX taxAssessmentsByClient ON taxAssessments(clientId, year);

   CREATE TABLE taxDues (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), tax TEXT NOT NULL CHECK (tax IN ('est','kst','gewst','kapest')), year INTEGER NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('prepayment','assessment','interest','fee')), quarter INTEGER, due TEXT NOT NULL,
     main INTEGER NOT NULL DEFAULT 0, soli INTEGER NOT NULL DEFAULT 0, church INTEGER NOT NULL DEFAULT 0, assessmentId INTEGER REFERENCES taxAssessments(id) ON DELETE CASCADE,
     suspended INTEGER NOT NULL DEFAULT 0, note TEXT, orderedAt TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX taxDuesByClient ON taxDues(clientId, due);
   CREATE UNIQUE INDEX taxDuesPrepayment ON taxDues(clientId, tax, year, quarter) WHERE kind = 'prepayment';
   CREATE TABLE taxPayments (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), dueId INTEGER NOT NULL REFERENCES taxDues(id) ON DELETE CASCADE, date TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX taxPaymentsByDue ON taxPayments(dueId);

   CREATE TABLE taxLosses (clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('est','kst','gewst')), year INTEGER NOT NULL, amount INTEGER NOT NULL, assessed INTEGER NOT NULL DEFAULT 0, note TEXT, PRIMARY KEY (clientId, kind, year));
   CREATE TABLE taxDistributions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), profitYear INTEGER NOT NULL, resolvedOn TEXT NOT NULL, paidOn TEXT NOT NULL, amount INTEGER NOT NULL, fromContribution INTEGER NOT NULL DEFAULT 0,
     holders TEXT NOT NULL, dueId INTEGER REFERENCES taxDues(id) ON DELETE SET NULL, filedAt TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX taxDistributionsByClient ON taxDistributions(clientId, paidOn);
   CREATE TABLE taxScenarios (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, name TEXT NOT NULL, changes TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX taxScenariosByClient ON taxScenarios(clientId, year);`,
  // The entries behind a payment or a distribution; own: made from here, otherwise found in the books.
  `CREATE TABLE taxEntries (
     entryId INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, paymentId INTEGER REFERENCES taxPayments(id) ON DELETE CASCADE, distributionId INTEGER REFERENCES taxDistributions(id) ON DELETE CASCADE,
     own INTEGER NOT NULL, CHECK ((paymentId IS NULL) <> (distributionId IS NULL)));
   CREATE INDEX taxEntriesByPayment ON taxEntries(paymentId);
   CREATE INDEX taxEntriesByDistribution ON taxEntries(distributionId);`,
  // What the client collects during the year; takenAt: the firm has moved the amount into the return.
  `CREATE TABLE taxReceipts (
     id INTEGER PRIMARY KEY, returnId INTEGER NOT NULL REFERENCES taxReturns(id) ON DELETE CASCADE, key TEXT NOT NULL, documentId INTEGER REFERENCES documents(id),
     purpose TEXT, date TEXT, amount INTEGER, part INTEGER, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, takenAt TEXT, takenBy INTEGER);
   CREATE INDEX taxReceiptsByReturn ON taxReceipts(returnId, key);
   ALTER TABLE taxReturns ADD COLUMN collectedAt TEXT;`,
  // Which form beside the annual returns it is, see forms/requests.ts.
  'ALTER TABLE taxReturns ADD COLUMN form TEXT;',
  // VAT and wage tax. The list of taxes sits in a check of the column, so the column is made anew; a new table would lose the payments.
  `DROP INDEX taxDuesPrepayment;
   ALTER TABLE taxDues ADD COLUMN levy TEXT NOT NULL DEFAULT 'est' CHECK (levy IN ('est','kst','gewst','kapest','ust','lsta'));
   UPDATE taxDues SET levy = tax;
   ALTER TABLE taxDues DROP COLUMN tax;
   ALTER TABLE taxDues RENAME COLUMN levy TO tax;
   CREATE UNIQUE INDEX taxDuesPrepayment ON taxDues(clientId, tax, year, quarter) WHERE kind = 'prepayment';
   ALTER TABLE taxDues ADD COLUMN period TEXT;
   ALTER TABLE taxDues ADD COLUMN vatReturnId INTEGER REFERENCES vatReturns(id);
   ALTER TABLE taxDues ADD COLUMN filingId INTEGER REFERENCES filings(id);
   CREATE UNIQUE INDEX taxDuesByVatReturn ON taxDues(vatReturnId);
   CREATE UNIQUE INDEX taxDuesByFiling ON taxDues(filingId);`,
  // Where a value was read from and what the paper says, so that the return can show both beside the field.
  'ALTER TABLE taxFieldDocuments ADD COLUMN origin TEXT; ALTER TABLE taxFieldDocuments ADD COLUMN taken;',
  // Several towns can ask for trade tax of the same quarter. Empty: nobody has said which one, and every other tax.
  `ALTER TABLE taxDues ADD COLUMN town TEXT NOT NULL DEFAULT '';
   ALTER TABLE taxAssessments ADD COLUMN town TEXT NOT NULL DEFAULT '';
   DROP INDEX taxDuesPrepayment;
   CREATE UNIQUE INDEX taxDuesPrepayment ON taxDues(clientId, tax, year, quarter, town) WHERE kind = 'prepayment';`,
  // The parent a company names in its return, beside the JSON: a return that breaks later still says whose tax it belongs to. -1: could not be read when this column came.
  `ALTER TABLE taxReturns ADD COLUMN groupParent INTEGER;
   UPDATE taxReturns SET groupParent = CASE WHEN json_valid(${counts('taxReturns')}) THEN ${parentIn('taxReturns')} ELSE -1 END WHERE kind = 'kst';
   CREATE TRIGGER taxReturnsParentNew AFTER INSERT ON taxReturns WHEN NEW.kind = 'kst' AND json_valid(${counts('NEW')}) BEGIN UPDATE taxReturns SET groupParent = ${parentIn('NEW')} WHERE id = NEW.id; END;
   CREATE TRIGGER taxReturnsParent AFTER UPDATE OF data, filedData, status ON taxReturns WHEN NEW.kind = 'kst' AND json_valid(${counts('NEW')}) BEGIN UPDATE taxReturns SET groupParent = ${parentIn('NEW')} WHERE id = NEW.id; END;
   CREATE INDEX taxReturnsByParent ON taxReturns(groupParent) WHERE groupParent IS NOT NULL;`,
]
