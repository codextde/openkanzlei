export const deadlineSchema = `
  CREATE TABLE deadlines (
    id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), kind TEXT NOT NULL, title TEXT NOT NULL,
    received TEXT, due TEXT NOT NULL, notice TEXT NOT NULL, strict INTEGER NOT NULL DEFAULT 0,
    ref TEXT UNIQUE, source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','plan','module','post')), sourceDue TEXT,
    userId INTEGER REFERENCES users(id), status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','check','done','void')),
    doneAt TEXT, doneBy INTEGER, checkedAt TEXT, checkedBy INTEGER,
    extensionUntil TEXT, extensionState TEXT CHECK (extensionState IN ('requested','granted','rejected')), extensionPostId INTEGER,
    note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX deadlinesByDue ON deadlines(status, due);
  CREATE INDEX deadlinesByClient ON deadlines(clientId, due);
  CREATE TABLE deadlineLog (id INTEGER PRIMARY KEY, deadlineId INTEGER NOT NULL REFERENCES deadlines(id), at TEXT NOT NULL, userId INTEGER, action TEXT NOT NULL, reason TEXT, data TEXT);
  CREATE INDEX deadlineLogByDeadline ON deadlineLog(deadlineId);
  CREATE TRIGGER deadlinesNoDelete BEFORE DELETE ON deadlines BEGIN SELECT RAISE(ABORT, 'Das Fristenbuch ist festgeschrieben: Fristen werden mit Grund gestrichen, nicht gelöscht.'); END;
  CREATE TRIGGER deadlineLogNoUpdate BEFORE UPDATE ON deadlineLog BEGIN SELECT RAISE(ABORT, 'Das Fristenbuch ist festgeschrieben.'); END;
  CREATE TRIGGER deadlineLogNoDelete BEFORE DELETE ON deadlineLog BEGIN SELECT RAISE(ABORT, 'Das Fristenbuch ist festgeschrieben.'); END;`

export const workSchema = `
  CREATE TABLE engagements (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned', userId INTEGER REFERENCES users(id), start TEXT, due TEXT,
    budgetMinutes INTEGER NOT NULL DEFAULT 0, billing TEXT NOT NULL DEFAULT 'stbvv' CHECK (billing IN ('stbvv','hours','flat','monthly','none')), fee INTEGER, hourlyRate INTEGER, services TEXT NOT NULL DEFAULT '[]',
    note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, doneAt TEXT);
  CREATE UNIQUE INDEX engagementsOnce ON engagements(clientId, year, kind, title);
  CREATE TABLE engagementMonths (engagementId INTEGER NOT NULL REFERENCES engagements(id) ON DELETE CASCADE, month TEXT NOT NULL, status TEXT NOT NULL, note TEXT, changedAt TEXT NOT NULL, changedBy INTEGER, PRIMARY KEY (engagementId, month));

  CREATE TABLE procedures (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, area TEXT NOT NULL, description TEXT, steps TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, changedAt TEXT NOT NULL, changedBy INTEGER);
  CREATE TABLE firmTasks (
    id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), engagementId INTEGER REFERENCES engagements(id) ON DELETE SET NULL, title TEXT NOT NULL, text TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','doing','waiting','done')), important INTEGER NOT NULL DEFAULT 0, userId INTEGER REFERENCES users(id), due TEXT,
    link TEXT, repeat TEXT, procedureKey TEXT, procedureVersion INTEGER, period TEXT, nextId INTEGER, ref TEXT UNIQUE,
    createdAt TEXT NOT NULL, createdBy INTEGER, doneAt TEXT, doneBy INTEGER);
  CREATE INDEX firmTasksByUser ON firmTasks(userId, status, due);
  CREATE INDEX firmTasksByClient ON firmTasks(clientId, status);
  CREATE TABLE taskSteps (id INTEGER PRIMARY KEY, taskId INTEGER NOT NULL REFERENCES firmTasks(id) ON DELETE CASCADE, position INTEGER NOT NULL, title TEXT NOT NULL, hint TEXT, role TEXT, link TEXT, required INTEGER NOT NULL DEFAULT 1, state TEXT CHECK (state IN ('done','skipped')), note TEXT, doneAt TEXT, doneBy INTEGER);
  CREATE INDEX taskStepsByTask ON taskSteps(taskId, position);
  CREATE TABLE taskLog (id INTEGER PRIMARY KEY, taskId INTEGER NOT NULL REFERENCES firmTasks(id) ON DELETE CASCADE, at TEXT NOT NULL, userId INTEGER, action TEXT NOT NULL, text TEXT);
  CREATE INDEX taskLogByTask ON taskLog(taskId);

  CREATE TABLE activities (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, billable INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE workTimes (
    id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, startAt TEXT, minutes INTEGER NOT NULL CHECK (minutes > 0), clientId INTEGER REFERENCES clients(id),
    engagementId INTEGER REFERENCES engagements(id), activity TEXT NOT NULL, text TEXT, billable INTEGER NOT NULL DEFAULT 1, rate INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0,
    invoiceId INTEGER, createdAt TEXT NOT NULL);
  CREATE INDEX workTimesByUser ON workTimes(userId, date);
  CREATE INDEX workTimesByClient ON workTimes(clientId, date);
  CREATE INDEX workTimesByInvoice ON workTimes(invoiceId);
  CREATE TABLE workTimers (userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, startedAt TEXT NOT NULL, clientId INTEGER, engagementId INTEGER, activity TEXT NOT NULL, text TEXT);
  CREATE TABLE staffProfiles (userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, week TEXT NOT NULL, hourlyRate INTEGER NOT NULL, costRate INTEGER NOT NULL, target INTEGER NOT NULL DEFAULT 75, vacationDays INTEGER NOT NULL DEFAULT 30);
  CREATE TABLE staffAbsences (id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, half INTEGER NOT NULL DEFAULT 0, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX staffAbsencesByUser ON staffAbsences(userId, start);`

export const feeSchema = `
  CREATE TABLE feeInvoices (
    id INTEGER PRIMARY KEY, number TEXT UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('invoice','advance','credit')), clientId INTEGER NOT NULL REFERENCES clients(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued')), date TEXT NOT NULL, serviceFrom TEXT, serviceTo TEXT, due TEXT NOT NULL, title TEXT NOT NULL,
    net INTEGER NOT NULL DEFAULT 0, taxCase TEXT NOT NULL DEFAULT 'domestic', vatRate REAL NOT NULL DEFAULT 19, vat INTEGER NOT NULL DEFAULT 0, gross INTEGER NOT NULL DEFAULT 0, deducted INTEGER NOT NULL DEFAULT 0,
    intro TEXT, closing TEXT, recipient TEXT, postage INTEGER NOT NULL DEFAULT 1, timesheet INTEGER NOT NULL DEFAULT 0, payment TEXT NOT NULL DEFAULT 'transfer' CHECK (payment IN ('transfer','debit')), cancels INTEGER REFERENCES feeInvoices(id), cancelledBy INTEGER,
    run TEXT, documentId INTEGER, eDocumentId INTEGER, eFormat TEXT, signedBy INTEGER, issuedAt TEXT, sentAt TEXT, sentTo TEXT, collectedAt TEXT, bookedEntryId INTEGER,
    dunningLevel INTEGER NOT NULL DEFAULT 0, dunnedAt TEXT, dunningBlocked INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX feeInvoicesByClient ON feeInvoices(clientId, date);
  CREATE TABLE feeLines (
    id INTEGER PRIMARY KEY, invoiceId INTEGER NOT NULL REFERENCES feeInvoices(id) ON DELETE CASCADE, position INTEGER NOT NULL, engagementId INTEGER REFERENCES engagements(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('stbvv','hours','flat','expense','postage')), service TEXT, law TEXT, "table" TEXT, text TEXT NOT NULL, value INTEGER, rate REAL, hectares REAL,
    quantity REAL NOT NULL DEFAULT 1, minutes INTEGER, fullFee INTEGER, amount INTEGER NOT NULL, period TEXT, detail TEXT);
  CREATE INDEX feeLinesByInvoice ON feeLines(invoiceId, position);
  CREATE INDEX feeLinesByEngagement ON feeLines(engagementId);
  CREATE TABLE feeDeductions (invoiceId INTEGER NOT NULL REFERENCES feeInvoices(id) ON DELETE CASCADE, advanceId INTEGER NOT NULL REFERENCES feeInvoices(id), net INTEGER NOT NULL, vat INTEGER NOT NULL, PRIMARY KEY (invoiceId, advanceId));
  CREATE TABLE feePayments (id INTEGER PRIMARY KEY, invoiceId INTEGER NOT NULL REFERENCES feeInvoices(id), date TEXT NOT NULL, amount INTEGER NOT NULL, method TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX feePaymentsByInvoice ON feePayments(invoiceId);
  CREATE TABLE feeDunnings (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, level INTEGER NOT NULL, invoices TEXT NOT NULL, amount INTEGER NOT NULL, interest INTEGER NOT NULL DEFAULT 0, postId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TABLE feeExpenses (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), engagementId INTEGER REFERENCES engagements(id), date TEXT NOT NULL, text TEXT NOT NULL, amount INTEGER NOT NULL, invoiceId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TRIGGER feeInvoicesNoDelete BEFORE DELETE ON feeInvoices WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben. Sie lässt sich nur stornieren.'); END;
  CREATE TRIGGER feeInvoicesNoChange BEFORE UPDATE OF number, kind, clientId, status, date, net, vat, gross, vatRate, deducted ON feeInvoices WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben. Sie lässt sich nur stornieren.'); END;
  CREATE TRIGGER feeLinesNoChange BEFORE UPDATE OF text, value, quantity, rate, minutes, amount ON feeLines WHEN (SELECT status FROM feeInvoices WHERE id = OLD.invoiceId) <> 'draft' BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben.'); END;
  CREATE TRIGGER feeLinesNoDelete BEFORE DELETE ON feeLines WHEN (SELECT status FROM feeInvoices WHERE id = OLD.invoiceId) = 'issued' BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben.'); END;`

export const orderSchema = `
  ALTER TABLE engagements ADD COLUMN ordered TEXT;
  ALTER TABLE feeLines ADD COLUMN ordered TEXT;`

export const postSchema = `
  CREATE TABLE postItems (
    id INTEGER PRIMARY KEY, direction TEXT NOT NULL CHECK (direction IN ('in','out')), date TEXT NOT NULL, clientId INTEGER REFERENCES clients(id), kind TEXT NOT NULL, channel TEXT NOT NULL,
    partner TEXT NOT NULL, address TEXT, email TEXT, subject TEXT NOT NULL, body TEXT, templateKey TEXT, userId INTEGER REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','done')), documentId INTEGER, deadlineId INTEGER REFERENCES deadlines(id), noticeDate TEXT, taxKind TEXT, taxYear INTEGER, amount INTEGER,
    delivery TEXT, received TEXT, missingInstruction INTEGER NOT NULL DEFAULT 0, doneAt TEXT, doneBy INTEGER, sentAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX postItemsByDate ON postItems(direction, date);
  CREATE TABLE letterTemplates (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, changedAt TEXT NOT NULL, changedBy INTEGER);
  CREATE TABLE documentRequests (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), engagementId INTEGER REFERENCES engagements(id), title TEXT NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','complete','void')),
    every INTEGER NOT NULL DEFAULT 7, reminders INTEGER NOT NULL DEFAULT 0, sentAt TEXT, remindedAt TEXT, nextAt TEXT, userId INTEGER REFERENCES users(id), createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TABLE requestItems (id INTEGER PRIMARY KEY, requestId INTEGER NOT NULL REFERENCES documentRequests(id) ON DELETE CASCADE, position INTEGER NOT NULL, title TEXT NOT NULL, receivedAt TEXT, receivedBy INTEGER, note TEXT);`

export const crmSchema = `
  CREATE TABLE clientContacts (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), role TEXT NOT NULL, name TEXT NOT NULL, relatedClientId INTEGER REFERENCES clients(id), share REAL, email TEXT, phone TEXT,
    birthday TEXT, street TEXT, zip TEXT, city TEXT, beneficial INTEGER NOT NULL DEFAULT 0, mailing INTEGER NOT NULL DEFAULT 0, note TEXT, createdAt TEXT NOT NULL);
  CREATE INDEX clientContactsByClient ON clientContacts(clientId);
  CREATE TABLE amlChecks (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, person TEXT NOT NULL, idKind TEXT NOT NULL, idNumber TEXT, idAuthority TEXT, idExpires TEXT, method TEXT NOT NULL,
    owners TEXT, registerDate TEXT, registerMatches INTEGER, pep INTEGER NOT NULL DEFAULT 0, risk TEXT NOT NULL CHECK (risk IN ('low','normal','high')), reason TEXT NOT NULL, renewAt TEXT NOT NULL, documentId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX amlChecksByClient ON amlChecks(clientId, date);
  CREATE TABLE clientPapers (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','signed','revoked')),
    signedAt TEXT, validUntil TEXT, scope TEXT, database INTEGER NOT NULL DEFAULT 0, documentId INTEGER, postId INTEGER, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX clientPapersByClient ON clientPapers(clientId, kind);`
