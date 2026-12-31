export const bankSchema = [
  `CREATE TABLE bankAccounts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL DEFAULT 'giro' CHECK (kind IN ('giro','savings','loan','card','wallet')),
     name TEXT NOT NULL, account TEXT NOT NULL, iban TEXT, bic TEXT, bankName TEXT, holder TEXT, startDate TEXT, startBalance INTEGER,
     active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, UNIQUE (clientId, account));
   CREATE UNIQUE INDEX bankAccountsByIban ON bankAccounts(clientId, iban) WHERE iban IS NOT NULL;
   CREATE TABLE bankStatements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bankAccountId INTEGER NOT NULL REFERENCES bankAccounts(id),
     format TEXT NOT NULL, number TEXT, fromDate TEXT, toDate TEXT, opening INTEGER, closing INTEGER, lineSum INTEGER NOT NULL, lineCount INTEGER NOT NULL,
     documentId INTEGER, sha TEXT, source TEXT NOT NULL DEFAULT 'upload', createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX bankStatementsByAccount ON bankStatements(bankAccountId, toDate);
   CREATE TABLE bankTransactions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bankAccountId INTEGER NOT NULL REFERENCES bankAccounts(id), statementId INTEGER REFERENCES bankStatements(id),
     date TEXT NOT NULL, valueDate TEXT NOT NULL, amount INTEGER NOT NULL, name TEXT, iban TEXT, bic TEXT, text TEXT NOT NULL, type TEXT, code TEXT,
     endToEndId TEXT, mandateRef TEXT, creditorId TEXT, bankRef TEXT, batchId TEXT, fee INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0, parts TEXT NOT NULL DEFAULT '[]',
     hash TEXT NOT NULL, ignored INTEGER NOT NULL DEFAULT 0, note TEXT, documentId INTEGER);
   CREATE INDEX bankTransactionsByDate ON bankTransactions(clientId, bankAccountId, date);
   CREATE INDEX bankTransactionsByHash ON bankTransactions(bankAccountId, hash);
   CREATE TABLE bankLinks (
     transactionId INTEGER NOT NULL REFERENCES bankTransactions(id) ON DELETE CASCADE, entryId INTEGER NOT NULL UNIQUE REFERENCES entries(id) ON DELETE CASCADE,
     PRIMARY KEY (transactionId, entryId)) WITHOUT ROWID;
   CREATE TABLE bankRules (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), iban TEXT, name TEXT, text TEXT, direction TEXT CHECK (direction IN ('in','out')), minAmount INTEGER, maxAmount INTEGER,
     account TEXT NOT NULL, taxKey TEXT, bookingText TEXT, cost1 TEXT, cost2 TEXT, source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','learned')),
     hits INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL);
   CREATE INDEX bankRulesByClient ON bankRules(clientId);
   CREATE TABLE bankCsvMappings (signature TEXT PRIMARY KEY, mapping TEXT NOT NULL, usedAt TEXT NOT NULL);

   CREATE TABLE bankRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bankAccountId INTEGER NOT NULL REFERENCES bankAccounts(id), kind TEXT NOT NULL CHECK (kind IN ('transfer','debit')),
     scheme TEXT, messageId TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, count INTEGER NOT NULL, collective INTEGER NOT NULL, transit INTEGER NOT NULL DEFAULT 0,
     documentId INTEGER, sentAt TEXT, orderId TEXT, cancelledAt TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, messageId));
   CREATE TABLE bankPayments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('transfer','debit')),
     purpose TEXT NOT NULL CHECK (purpose IN ('supplier','salary','tax','social','customer','other')), status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','exported')),
     name TEXT NOT NULL, iban TEXT NOT NULL, bic TEXT, amount INTEGER NOT NULL CHECK (amount > 0), text TEXT NOT NULL, date TEXT NOT NULL, partnerId INTEGER, ref TEXT, account TEXT,
     items TEXT NOT NULL DEFAULT '[]', note TEXT, approvedAt TEXT, approvedBy INTEGER, releaseRef TEXT, runId INTEGER REFERENCES bankRuns(id), groupId TEXT, endToEndId TEXT,
     transactionId INTEGER REFERENCES bankTransactions(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX bankPaymentsByRef ON bankPayments(clientId, ref) WHERE ref IS NOT NULL;
   CREATE INDEX bankPaymentsByStatus ON bankPayments(clientId, status);
   CREATE INDEX bankPaymentsByRun ON bankPayments(runId);
   CREATE TABLE bankMandates (
     partnerId INTEGER PRIMARY KEY REFERENCES partners(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id),
     scheme TEXT NOT NULL DEFAULT 'CORE' CHECK (scheme IN ('CORE','B2B')), once INTEGER NOT NULL DEFAULT 0);

   CREATE TABLE bankEbics (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bankName TEXT NOT NULL, url TEXT NOT NULL, hostId TEXT NOT NULL, partnerId TEXT NOT NULL, userId TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','sent','keys','ready')), keys TEXT, bankKeys TEXT, daily INTEGER NOT NULL DEFAULT 1, transport INTEGER NOT NULL DEFAULT 1,
     createdAt TEXT NOT NULL, lastFetch TEXT, lastError TEXT);
   CREATE TABLE bankEbicsLog (
     id INTEGER PRIMARY KEY, ebicsId INTEGER NOT NULL REFERENCES bankEbics(id) ON DELETE CASCADE, at TEXT NOT NULL, action TEXT NOT NULL, ok INTEGER NOT NULL, text TEXT NOT NULL, userId INTEGER);`,
  // approvedHash: what was asked for or approved. fourEyes: the rule when the payment was entered. Approvals without a hash are asked for again.
  `ALTER TABLE bankPayments ADD COLUMN approvedHash TEXT;
   ALTER TABLE bankPayments ADD COLUMN fourEyes INTEGER NOT NULL DEFAULT 0;
   UPDATE bankPayments SET fourEyes = COALESCE((SELECT json_extract(settings, '$.bank.fourEyes') FROM clients WHERE id = clientId), 0);
   UPDATE bankPayments SET status = 'open', approvedAt = NULL, approvedBy = NULL, releaseRef = NULL WHERE status <> 'exported';
   UPDATE documents SET kind = 'payroll' WHERE id IN (SELECT r.documentId FROM bankRuns r JOIN bankPayments p ON p.runId = r.id WHERE p.purpose IN ('salary', 'social') OR (p.purpose <> 'tax' AND p.ref LIKE 'payroll:%'));`,
  // currency: one IBAN can hold several. fx…: what was sent in another currency. trust: an Anderkonto. archived: older lines, kept to look things up.
  `ALTER TABLE bankAccounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'EUR';
   ALTER TABLE bankAccounts ADD COLUMN trust INTEGER NOT NULL DEFAULT 0;
   DROP INDEX bankAccountsByIban;
   CREATE UNIQUE INDEX bankAccountsByIban ON bankAccounts(clientId, iban, currency) WHERE iban IS NOT NULL;
   ALTER TABLE bankTransactions ADD COLUMN fxCurrency TEXT;
   ALTER TABLE bankTransactions ADD COLUMN fxAmount INTEGER;
   ALTER TABLE bankTransactions ADD COLUMN reason TEXT;
   ALTER TABLE bankTransactions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE bankStatements ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE bankReturns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('reject','return')), reason TEXT,
     name TEXT, iban TEXT, amount INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL DEFAULT '', paymentId INTEGER REFERENCES bankPayments(id) ON DELETE SET NULL,
     transactionId INTEGER UNIQUE REFERENCES bankTransactions(id) ON DELETE CASCADE, againId INTEGER REFERENCES bankPayments(id) ON DELETE SET NULL, doneAt TEXT, note TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX bankReturnsByClient ON bankReturns(clientId, date);
   INSERT INTO bankReturns (clientId, date, kind, name, iban, amount, fee, text, paymentId, transactionId, createdAt)
     SELECT t.clientId, t.date, 'return', t.name, t.iban, t.amount, t.fee, t.text, (SELECT p.id FROM bankPayments p WHERE p.clientId = t.clientId AND p.endToEndId = t.endToEndId AND p.status = 'exported' LIMIT 1), t.id, t.date FROM bankTransactions t WHERE t.returned = 1;`,
  'CREATE INDEX bankTransactionsByRef ON bankTransactions(bankAccountId, bankRef) WHERE bankRef IS NOT NULL;',
  // Lines a statement has in common with ones that came before it. For those from the time before this table: what the account has of the same days, unless the balances say it is of another statement.
  `CREATE TABLE bankRepeats (
     transactionId INTEGER NOT NULL REFERENCES bankTransactions(id) ON DELETE CASCADE, statementId INTEGER NOT NULL REFERENCES bankStatements(id) ON DELETE CASCADE,
     PRIMARY KEY (transactionId, statementId)) WITHOUT ROWID;
   CREATE INDEX bankRepeatsByStatement ON bankRepeats(statementId);
   CREATE INDEX bankTransactionsByStatement ON bankTransactions(statementId, amount);
   INSERT INTO bankRepeats (transactionId, statementId)
     SELECT t.id, s.id FROM bankStatements s
     JOIN bankTransactions t ON t.clientId = s.clientId AND t.bankAccountId = s.bankAccountId AND t.date BETWEEN s.fromDate AND s.toDate AND t.statementId <> s.id
     JOIN bankStatements o ON o.id = t.statementId
     WHERE s.lineCount > (SELECT COUNT(*) FROM bankTransactions WHERE statementId = s.id)
       AND NOT COALESCE((o.closing = s.opening AND o.toDate <= s.fromDate) OR (o.opening = s.closing AND o.fromDate >= s.toDate), 0);`,
  // Payments outside of SEPA: amount in their currency, `iban` may be the number of an account, abroad: address, charges and bank (JSON).
  `ALTER TABLE bankPayments ADD COLUMN currency TEXT NOT NULL DEFAULT 'EUR';
   ALTER TABLE bankPayments ADD COLUMN abroad TEXT;
   ALTER TABLE bankRuns ADD COLUMN currency TEXT NOT NULL DEFAULT 'EUR';`,
  // Debits taken back at the bank: recall before the due day (camt.055), reversal after it (pain.007). With four eyes a reversal has no document until a second person approves it.
  `CREATE TABLE bankRecalls (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), runId INTEGER NOT NULL REFERENCES bankRuns(id), kind TEXT NOT NULL CHECK (kind IN ('recall','reversal')), reason TEXT NOT NULL,
     messageId TEXT NOT NULL, amount INTEGER NOT NULL, count INTEGER NOT NULL, documentId INTEGER, approvedBy INTEGER, sentAt TEXT, orderId TEXT, result TEXT CHECK (result IN ('done','refused')), closedAt TEXT,
     transactionId INTEGER REFERENCES bankTransactions(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, messageId));
   CREATE INDEX bankRecallsByRun ON bankRecalls(runId);
   ALTER TABLE bankPayments ADD COLUMN recallId INTEGER REFERENCES bankRecalls(id) ON DELETE SET NULL;
   CREATE INDEX bankPaymentsByRecall ON bankPayments(recallId) WHERE recallId IS NOT NULL;`,
  // Rules of the firm for all clients of a chart or for a group of them. They do not say which client they came from.
  `CREATE TABLE bankFirmRules (
     id INTEGER PRIMARY KEY, chart TEXT NOT NULL CHECK (chart IN ('skr03','skr04')), siteId INTEGER REFERENCES sites(id) ON DELETE CASCADE, groupId INTEGER REFERENCES clientGroups(id) ON DELETE CASCADE, iban TEXT, vatId TEXT, text TEXT, direction TEXT CHECK (direction IN ('in','out')),
     account TEXT NOT NULL, taxKey TEXT, bookingText TEXT, active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX bankFirmRulesByChart ON bankFirmRules(chart);`,
]
