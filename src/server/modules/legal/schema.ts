export const legalSchema = `
  CREATE TABLE legalMatters (
    id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, clientId INTEGER NOT NULL REFERENCES clients(id), title TEXT NOT NULL, area TEXT NOT NULL, side TEXT NOT NULL DEFAULT 'claimant',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','closed')), value INTEGER, court TEXT, courtRef TEXT, state TEXT NOT NULL, userId INTEGER REFERENCES users(id), summary TEXT,
    insurer TEXT, insurerNumber TEXT, cover TEXT NOT NULL DEFAULT 'none', conflicts TEXT, conflictNote TEXT, conflictBy INTEGER, opened TEXT NOT NULL, closed TEXT, keepUntil TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalMattersByClient ON legalMatters(clientId, status);
  CREATE TABLE legalParties (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), role TEXT NOT NULL, name TEXT NOT NULL, represented TEXT, street TEXT, zip TEXT, city TEXT, email TEXT, phone TEXT, ref TEXT, note TEXT);
  CREATE INDEX legalPartiesByMatter ON legalParties(matterId);
  CREATE TABLE legalHearings (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), at TEXT NOT NULL, kind TEXT NOT NULL, place TEXT, userId INTEGER REFERENCES users(id), note TEXT, result TEXT,
    state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','done','cancelled')));
  CREATE INDEX legalHearingsByDay ON legalHearings(at);
  CREATE TABLE legalNotes (id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, userId INTEGER REFERENCES users(id));
  CREATE INDEX legalNotesByMatter ON legalNotes(matterId, at);
  CREATE TABLE legalDocuments (matterId INTEGER NOT NULL REFERENCES legalMatters(id), documentId INTEGER NOT NULL REFERENCES documents(id), addedAt TEXT NOT NULL, PRIMARY KEY (matterId, documentId));
  CREATE TABLE legalTimes (timeId INTEGER PRIMARY KEY REFERENCES workTimes(id) ON DELETE CASCADE, matterId INTEGER NOT NULL REFERENCES legalMatters(id));
  CREATE TABLE legalFees (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), kind TEXT NOT NULL CHECK (kind IN ('rvg','risk')), title TEXT NOT NULL, input TEXT NOT NULL, invoiceId INTEGER REFERENCES feeInvoices(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalFeesByMatter ON legalFees(matterId);
  CREATE TABLE legalMoney (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), date TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), amount INTEGER NOT NULL CHECK (amount > 0), party TEXT NOT NULL, purpose TEXT NOT NULL,
    cancels INTEGER UNIQUE REFERENCES legalMoney(id), createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalMoneyByMatter ON legalMoney(matterId, date);
  CREATE TRIGGER legalMoneyNoUpdate BEFORE UPDATE ON legalMoney BEGIN SELECT RAISE(ABORT, 'Fremdgeld wird nicht geändert, sondern storniert.'); END;
  CREATE TRIGGER legalMoneyNoDelete BEFORE DELETE ON legalMoney BEGIN SELECT RAISE(ABORT, 'Fremdgeld wird nicht gelöscht, sondern storniert.'); END;
  CREATE TABLE legalClaims (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), debtorId INTEGER REFERENCES legalParties(id), title TEXT NOT NULL, catalogue INTEGER, reason TEXT, creditOrder TEXT NOT NULL DEFAULT 'law' CHECK (creditOrder IN ('law','loan')),
    limitation TEXT NOT NULL DEFAULT 'regular', limitationFrom TEXT NOT NULL, suspensions TEXT NOT NULL DEFAULT '[]', titleKind TEXT, titleDate TEXT, titleRef TEXT, titleCourt TEXT, plan TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','stopped')), createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalClaimsByMatter ON legalClaims(matterId);
  CREATE TABLE legalClaimEntries (
    id INTEGER PRIMARY KEY, claimId INTEGER NOT NULL REFERENCES legalClaims(id) ON DELETE CASCADE, date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('principal','cost','interest','payment')), text TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
    interest TEXT NOT NULL DEFAULT 'none', rate REAL, interestFrom TEXT, credit TEXT NOT NULL DEFAULT 'law', createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalClaimEntriesByClaim ON legalClaimEntries(claimId, date);
  CREATE TABLE legalMessages (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), recipient TEXT NOT NULL, safeId TEXT, reference TEXT, subject TEXT NOT NULL, body TEXT NOT NULL, documents TEXT NOT NULL DEFAULT '[]', sentAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalMessagesByMatter ON legalMessages(matterId);
`

/** Frame fees next to value fees, and applications to have costs fixed. */
export const legalAssessmentSchema = `
  CREATE TABLE legalFeesNext (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), kind TEXT NOT NULL CHECK (kind IN ('rvg','risk','frame')), title TEXT NOT NULL, input TEXT NOT NULL, invoiceId INTEGER REFERENCES feeInvoices(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  INSERT INTO legalFeesNext SELECT id, matterId, kind, title, input, invoiceId, createdAt, createdBy FROM legalFees;
  DROP TABLE legalFees;
  ALTER TABLE legalFeesNext RENAME TO legalFees;
  CREATE INDEX legalFeesByMatter ON legalFees(matterId);
  CREATE TABLE legalAssessments (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), title TEXT NOT NULL, input TEXT NOT NULL, basis TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','filed','decided')),
    filedOn TEXT, decidedOn TEXT, amount INTEGER, claimId INTEGER REFERENCES legalClaims(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalAssessmentsByMatter ON legalAssessments(matterId);
`

/** Account of a matter with the client, and the trust account in the firm's own books. */
export const legalAccountSchema = `
  CREATE TABLE legalInvoices (invoiceId INTEGER PRIMARY KEY REFERENCES feeInvoices(id) ON DELETE CASCADE, matterId INTEGER NOT NULL REFERENCES legalMatters(id));
  INSERT INTO legalInvoices SELECT invoiceId, matterId FROM legalFees WHERE invoiceId IS NOT NULL;
  CREATE INDEX legalInvoicesByMatter ON legalInvoices(matterId);
  CREATE TABLE legalExpenses (expenseId INTEGER PRIMARY KEY REFERENCES feeExpenses(id) ON DELETE CASCADE, matterId INTEGER NOT NULL REFERENCES legalMatters(id));
  CREATE INDEX legalExpensesByMatter ON legalExpenses(matterId);
  CREATE TABLE legalOutlays (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), date TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), amount INTEGER NOT NULL CHECK (amount > 0), party TEXT NOT NULL, text TEXT NOT NULL,
    transactionId INTEGER REFERENCES bankTransactions(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalOutlaysByMatter ON legalOutlays(matterId, date);
  CREATE TABLE legalMoneyBooks (moneyId INTEGER PRIMARY KEY REFERENCES legalMoney(id), entryId INTEGER NOT NULL UNIQUE REFERENCES entries(id) ON DELETE CASCADE);
`

/** Orders to the bailiff and applications for attachment; costs know which part of the official forms they belong to. Claims know their Mahnbescheid. */
export const legalEnforcementSchema = `
  ALTER TABLE legalClaimEntries ADD COLUMN costKind TEXT CHECK (costKind IN ('order','pre','assessed','enforcement'));
  ALTER TABLE legalClaims ADD COLUMN orderRef TEXT;
  ALTER TABLE legalClaims ADD COLUMN orderServed TEXT;
  CREATE TABLE legalEnforcements (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), input TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','filed')), filedOn TEXT, documents TEXT NOT NULL DEFAULT '[]', costs INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalEnforcementsByMatter ON legalEnforcements(matterId);
`

/** Whether the costs of a matter carry VAT that the client can deduct; empty: as in the client's master data. */
export const legalInputTaxSchema = 'ALTER TABLE legalMatters ADD COLUMN inputTax INTEGER CHECK (inputTax IN (0, 1));'

/** Own text blocks of the firm and recordings that the office writes down. */
export const legalWritingSchema = `
  CREATE TABLE legalTextBlocks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, area TEXT, text TEXT NOT NULL, changedAt TEXT NOT NULL, changedBy INTEGER);
  CREATE TABLE legalDictations (
    id INTEGER PRIMARY KEY, matterId INTEGER NOT NULL REFERENCES legalMatters(id), documentId INTEGER NOT NULL REFERENCES documents(id), taskId INTEGER REFERENCES firmTasks(id) ON DELETE SET NULL, title TEXT NOT NULL, seconds INTEGER NOT NULL, text TEXT, doneAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX legalDictationsByMatter ON legalDictations(matterId);
`

/** Statutes and court decisions the firm has loaded; the same for every client. */
export const librarySchema = `
  CREATE TABLE laws (
    id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, abbr TEXT NOT NULL, title TEXT NOT NULL, issued TEXT, state TEXT NOT NULL DEFAULT '', pending TEXT NOT NULL DEFAULT '[]', modified TEXT, loadedAt TEXT, checkedAt TEXT, error TEXT, addedAt TEXT NOT NULL, addedBy INTEGER);
  CREATE TABLE lawNorms (
    id INTEGER PRIMARY KEY, lawId INTEGER NOT NULL REFERENCES laws(id) ON DELETE CASCADE, position INTEGER NOT NULL, key TEXT NOT NULL, path TEXT NOT NULL, title TEXT NOT NULL, section TEXT NOT NULL, text TEXT NOT NULL);
  CREATE UNIQUE INDEX lawNormsByPosition ON lawNorms(lawId, position);
  CREATE INDEX lawNormsByPath ON lawNorms(lawId, path);
  CREATE TABLE rulings (
    id INTEGER PRIMARY KEY, docNo TEXT NOT NULL UNIQUE, court TEXT NOT NULL, panel TEXT NOT NULL, date TEXT, published TEXT, fileNumber TEXT NOT NULL, kind TEXT NOT NULL, ecli TEXT NOT NULL, norms TEXT NOT NULL, title TEXT NOT NULL, headnote TEXT NOT NULL, text TEXT NOT NULL,
    url TEXT NOT NULL, loadedAt TEXT NOT NULL, loadedBy INTEGER);
`
/** Every text has versions with their days; beside federal laws stand state law, decrees and letters; somebody who marks a place hears when it changes. */
export const libraryVersionSchema = `
  ALTER TABLE laws ADD COLUMN kind TEXT NOT NULL DEFAULT 'federal' CHECK (kind IN ('federal','state','decree','letter'));
  ALTER TABLE laws ADD COLUMN issuer TEXT NOT NULL DEFAULT '';
  ALTER TABLE laws ADD COLUMN fileNumber TEXT NOT NULL DEFAULT '';
  ALTER TABLE laws ADD COLUMN url TEXT NOT NULL DEFAULT '';
  ALTER TABLE laws ADD COLUMN wanted INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE laws ADD COLUMN replacedById INTEGER REFERENCES laws(id) ON DELETE SET NULL;
  CREATE TABLE lawVersions (
    id INTEGER PRIMARY KEY, lawId INTEGER NOT NULL REFERENCES laws(id) ON DELETE CASCADE, validFrom TEXT, validTo TEXT, known INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL CHECK (source IN ('site','link','file')), fileName TEXT, loadedAt TEXT NOT NULL, loadedBy INTEGER);
  CREATE INDEX lawVersionsByLaw ON lawVersions(lawId, validFrom);
  INSERT INTO lawVersions (lawId, validFrom, state, source, loadedAt) SELECT id, substr(loadedAt, 1, 10), state, 'site', loadedAt FROM laws WHERE loadedAt IS NOT NULL;
  ALTER TABLE lawNorms ADD COLUMN versionId INTEGER REFERENCES lawVersions(id) ON DELETE CASCADE;
  UPDATE lawNorms SET versionId = (SELECT v.id FROM lawVersions v WHERE v.lawId = lawNorms.lawId);
  DROP INDEX lawNormsByPosition;
  DROP INDEX lawNormsByPath;
  CREATE UNIQUE INDEX lawNormsByPosition ON lawNorms(versionId, position);
  CREATE INDEX lawNormsByPath ON lawNorms(lawId, path);
  CREATE TABLE lawWatches (id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, lawId INTEGER NOT NULL REFERENCES laws(id) ON DELETE CASCADE, path TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL);
  CREATE UNIQUE INDEX lawWatchesOnce ON lawWatches(userId, lawId, path);
`
/** Attempts to load a text from an address, counted before they start. */
export const libraryTriesSchema = 'ALTER TABLE laws ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;'
