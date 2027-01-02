import { berlinDay } from '../../rows.ts'

export const documentsSchema = [
  `ALTER TABLE documents ADD COLUMN readState TEXT;
   ALTER TABLE documents ADD COLUMN internal INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE documents ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE documents ADD COLUMN dueDate TEXT;
   ALTER TABLE documents ADD COLUMN duplicateOf INTEGER;
   ALTER TABLE documents ADD COLUMN bookedAt TEXT;
   ALTER TABLE documents ADD COLUMN bookedBy INTEGER;
   ALTER TABLE documents ADD COLUMN deletedBy INTEGER;
   ALTER TABLE documents ADD COLUMN deleteReason TEXT;
   CREATE INDEX documentsToRead ON documents(readState) WHERE readState = 'waiting';
   CREATE INDEX documentsByNumber ON documents(clientId, number);

   CREATE TABLE documentTags (documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, tag TEXT NOT NULL, PRIMARY KEY (documentId, tag)) WITHOUT ROWID;
   CREATE TABLE documentVersions (
     id INTEGER PRIMARY KEY, documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, version INTEGER NOT NULL, sha TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
     note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (documentId, version));
   CREATE TABLE documentEntries (documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE, PRIMARY KEY (documentId, entryId)) WITHOUT ROWID;
   CREATE INDEX documentEntriesByEntry ON documentEntries(entryId);

   CREATE INDEX IF NOT EXISTS entriesByAmount ON entries(clientId, amount);

   CREATE TABLE bookingMemory (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), direction TEXT NOT NULL CHECK (direction IN ('in','out')), partnerId INTEGER REFERENCES partners(id) ON DELETE CASCADE, partnerName TEXT, words TEXT NOT NULL DEFAULT '',
     account TEXT NOT NULL, taxKey TEXT, cost1 TEXT, cost2 TEXT, settle TEXT, category TEXT NOT NULL, rate REAL NOT NULL, text TEXT, date TEXT NOT NULL,
     documentId INTEGER REFERENCES documents(id) ON DELETE CASCADE, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX bookingMemoryByPartner ON bookingMemory(clientId, partnerId, date);

   CREATE TABLE approvalSteps (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, round INTEGER NOT NULL, position INTEGER NOT NULL,
     name TEXT NOT NULL, needed INTEGER NOT NULL, people TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','open','approved','rejected','withdrawn')),
     openedAt TEXT, finishedAt TEXT, remindedAt TEXT, UNIQUE (documentId, round, position));
   CREATE INDEX approvalStepsOpen ON approvalSteps(status, clientId);
   CREATE TABLE approvalVotes (id INTEGER PRIMARY KEY, stepId INTEGER NOT NULL REFERENCES approvalSteps(id) ON DELETE CASCADE, userId INTEGER NOT NULL, vote TEXT NOT NULL CHECK (vote IN ('yes','no')), comment TEXT, at TEXT NOT NULL, UNIQUE (stepId, userId));

   CREATE TABLE documentMessages (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('question','answer','note')),
     text TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL, userId INTEGER);
   CREATE INDEX documentMessagesByDocument ON documentMessages(documentId);
   CREATE INDEX documentMessagesByClient ON documentMessages(clientId, open);

   CREATE TABLE documentMailboxes (
     clientId INTEGER PRIMARY KEY REFERENCES clients(id), host TEXT NOT NULL, port INTEGER NOT NULL, user TEXT NOT NULL, password TEXT NOT NULL, folder TEXT NOT NULL DEFAULT 'INBOX', active INTEGER NOT NULL DEFAULT 1,
     lastRun TEXT, lastError TEXT, imported INTEGER NOT NULL DEFAULT 0);

   CREATE VIRTUAL TABLE documentText USING fts5(title, name, number, partnerName, text, content='documents', content_rowid='id', tokenize='trigram remove_diacritics 1');
   INSERT INTO documentText(documentText) VALUES ('rebuild');
   CREATE TRIGGER documentTextInsert AFTER INSERT ON documents BEGIN
     INSERT INTO documentText(rowid, title, name, number, partnerName, text) VALUES (NEW.id, NEW.title, NEW.name, NEW.number, NEW.partnerName, NEW.text); END;
   CREATE TRIGGER documentTextDelete AFTER DELETE ON documents BEGIN
     INSERT INTO documentText(documentText, rowid, title, name, number, partnerName, text) VALUES ('delete', OLD.id, OLD.title, OLD.name, OLD.number, OLD.partnerName, OLD.text); END;
   CREATE TRIGGER documentTextUpdate AFTER UPDATE OF title, name, number, partnerName, text ON documents BEGIN
     INSERT INTO documentText(documentText, rowid, title, name, number, partnerName, text) VALUES ('delete', OLD.id, OLD.title, OLD.name, OLD.number, OLD.partnerName, OLD.text);
     INSERT INTO documentText(rowid, title, name, number, partnerName, text) VALUES (NEW.id, NEW.title, NEW.name, NEW.number, NEW.partnerName, NEW.text); END;`,
  `ALTER TABLE documents ADD COLUMN readTries INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE documents ADD COLUMN typeId INTEGER;
   ALTER TABLE documents ADD COLUMN engagementId INTEGER;
   ALTER TABLE documents ADD COLUMN lockedBy INTEGER;
   ALTER TABLE documents ADD COLUMN lockedAt TEXT;
   ALTER TABLE documents ADD COLUMN lockNote TEXT;
   ALTER TABLE documents ADD COLUMN finalAt TEXT;
   ALTER TABLE documents ADD COLUMN finalBy INTEGER;
   ALTER TABLE documents ADD COLUMN hold TEXT;
   ALTER TABLE documents ADD COLUMN holdBy INTEGER;
   ALTER TABLE documents ADD COLUMN holdAt TEXT;
   ALTER TABLE documents ADD COLUMN limited INTEGER NOT NULL DEFAULT 0;
   -- "amount" is always in euro, as in the ledger; what is printed in another currency stands beside it.
   ALTER TABLE documents ADD COLUMN fxAmount INTEGER;
   ALTER TABLE documents ADD COLUMN fxRate REAL;
   ALTER TABLE documents ADD COLUMN fxDate TEXT;
   UPDATE documents SET fxAmount = amount, amount = NULL WHERE currency IS NOT NULL AND currency <> 'EUR' AND status <> 'booked';
   ALTER TABLE documentVersions ADD COLUMN finalAt TEXT;
   ALTER TABLE documentVersions ADD COLUMN finalBy INTEGER;
   ALTER TABLE approvalVotes ADD COLUMN forUserId INTEGER;
   CREATE INDEX documentsByEngagement ON documents(engagementId) WHERE engagementId IS NOT NULL;
   CREATE INDEX documentsByKeep ON documents(keepUntil);

   CREATE TRIGGER documentFinalUpdate BEFORE UPDATE OF sha, name, mime, size, kind, number, date, amount, fxAmount, finalAt, finalBy ON documents WHEN OLD.finalAt IS NOT NULL AND NEW.version = OLD.version
     AND (NEW.sha <> OLD.sha OR NEW.name <> OLD.name OR NEW.mime <> OLD.mime OR NEW.size <> OLD.size OR NEW.kind <> OLD.kind OR NEW.number IS NOT OLD.number OR NEW.date IS NOT OLD.date OR NEW.amount IS NOT OLD.amount OR NEW.fxAmount IS NOT OLD.fxAmount OR NEW.finalAt IS NOT OLD.finalAt OR NEW.finalBy IS NOT OLD.finalBy)
     BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben und lässt sich nicht ändern.'); END;
   CREATE TRIGGER documentFinalDelete BEFORE DELETE ON documents WHEN OLD.finalAt IS NOT NULL AND OLD.keepUntil >= date('now')
     BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben und wird noch aufbewahrt.'); END;
   CREATE TRIGGER versionFinalUpdate BEFORE UPDATE ON documentVersions WHEN OLD.finalAt IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben und lässt sich nicht ändern.'); END;
   CREATE TRIGGER versionFinalDelete BEFORE DELETE ON documentVersions WHEN OLD.finalAt IS NOT NULL AND EXISTS (SELECT 1 FROM documents WHERE id = OLD.documentId)
     BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben und bleibt erhalten.'); END;

   CREATE TABLE documentGroups (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE documentGroupMembers (groupId INTEGER NOT NULL REFERENCES documentGroups(id) ON DELETE CASCADE, userId INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY (groupId, userId)) WITHOUT ROWID;
   CREATE INDEX documentGroupsByUser ON documentGroupMembers(userId);
   CREATE TABLE documentAccess (documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('user','group')), refId INTEGER NOT NULL, PRIMARY KEY (documentId, kind, refId)) WITHOUT ROWID;

   CREATE TABLE documentTypes (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, folder TEXT, keepYears INTEGER, fields TEXT NOT NULL DEFAULT '[]', archived INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE documentValues (documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (documentId, field)) WITHOUT ROWID;
   CREATE INDEX documentValuesByValue ON documentValues(field, value);

   CREATE TABLE approvalSubstitutes (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), substituteId INTEGER NOT NULL REFERENCES users(id), "from" TEXT NOT NULL, until TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, CHECK (userId <> substituteId AND "from" <= until));
   CREATE INDEX approvalSubstitutesByPerson ON approvalSubstitutes(substituteId, until);

   CREATE TABLE documentFlows (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, clientId INTEGER REFERENCES clients(id), kinds TEXT NOT NULL DEFAULT '[]', typeIds TEXT NOT NULL DEFAULT '[]', auto INTEGER NOT NULL DEFAULT 0, stages TEXT NOT NULL,
     archived INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE documentRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, flowId INTEGER, name TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','rejected','cancelled')), note TEXT, startedAt TEXT NOT NULL, startedBy INTEGER, finishedAt TEXT);
   CREATE INDEX documentRunsByDocument ON documentRuns(documentId);
   CREATE TABLE documentRunSteps (
     id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES documentRuns(id) ON DELETE CASCADE, position INTEGER NOT NULL, name TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('work','sign')), needed INTEGER NOT NULL, people TEXT NOT NULL, groups TEXT NOT NULL,
     days INTEGER, status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','open','done','rejected','cancelled')), openedAt TEXT, due TEXT, finishedAt TEXT, remindedAt TEXT, UNIQUE (runId, position));
   CREATE INDEX documentRunStepsOpen ON documentRunSteps(status);
   CREATE TABLE documentRunVotes (
     id INTEGER PRIMARY KEY, stepId INTEGER NOT NULL REFERENCES documentRunSteps(id) ON DELETE CASCADE, userId INTEGER NOT NULL, forUserId INTEGER, vote TEXT NOT NULL CHECK (vote IN ('yes','no')), comment TEXT, sha TEXT NOT NULL, at TEXT NOT NULL, UNIQUE (stepId, userId));

   CREATE TABLE documentDisposals (
     id INTEGER PRIMARY KEY, year INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','released','done','cancelled')), note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER,
     releasedAt TEXT, releasedBy INTEGER, doneAt TEXT, doneBy INTEGER, deleted INTEGER, bytes INTEGER, hash TEXT);
   CREATE TABLE documentDisposalItems (
     disposalId INTEGER NOT NULL REFERENCES documentDisposals(id) ON DELETE CASCADE, documentId INTEGER NOT NULL, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL, date TEXT, keepUntil TEXT NOT NULL, size INTEGER NOT NULL, sha TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'listed' CHECK (state IN ('listed','kept','deleted')), reason TEXT, PRIMARY KEY (disposalId, documentId)) WITHOUT ROWID;`,
  // Deletion runs with a second person and a proof that stays; holds; numbers that are never given twice.
  `DROP TABLE documentDisposalItems;
   DROP TABLE documentDisposals;
   CREATE TABLE documentDisposals (
     id INTEGER PRIMARY KEY, year INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','waiting','released','done','cancelled')), note TEXT, skipped TEXT NOT NULL DEFAULT '[]',
     createdAt TEXT NOT NULL, createdBy INTEGER, submittedAt TEXT, submittedBy INTEGER, releasedAt TEXT, releasedBy INTEGER, alone INTEGER NOT NULL DEFAULT 0, doneAt TEXT, deleted INTEGER, bytes INTEGER, hash TEXT);
   CREATE TABLE documentDisposalItems (
     disposalId INTEGER NOT NULL REFERENCES documentDisposals(id) ON DELETE CASCADE, documentId INTEGER NOT NULL, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL, date TEXT, keepUntil TEXT NOT NULL, size INTEGER NOT NULL, sha TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'listed' CHECK (state IN ('listed','kept','deleted')), reason TEXT, PRIMARY KEY (disposalId, documentId)) WITHOUT ROWID;
   CREATE TRIGGER documentDisposalsKept BEFORE DELETE ON documentDisposals WHEN OLD.status = 'done' BEGIN SELECT RAISE(ABORT, 'Ein Löschprotokoll bleibt erhalten.'); END;
   CREATE TRIGGER documentDisposalsFixed BEFORE UPDATE ON documentDisposals WHEN OLD.status = 'done' BEGIN SELECT RAISE(ABORT, 'Ein Löschprotokoll lässt sich nicht ändern.'); END;
   CREATE TRIGGER documentDisposalItemsKept BEFORE DELETE ON documentDisposalItems WHEN (SELECT status FROM documentDisposals WHERE id = OLD.disposalId) = 'done' BEGIN SELECT RAISE(ABORT, 'Ein Löschprotokoll bleibt erhalten.'); END;
   CREATE TRIGGER documentDisposalItemsFixed BEFORE UPDATE ON documentDisposalItems WHEN (SELECT status FROM documentDisposals WHERE id = OLD.disposalId) = 'done' BEGIN SELECT RAISE(ABORT, 'Ein Löschprotokoll lässt sich nicht ändern.'); END;
   CREATE TRIGGER documentHoldDelete BEFORE DELETE ON documents WHEN OLD.hold IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Auf diesem Dokument liegt eine Löschsperre.'); END;

   CREATE TABLE documentNumbers (last INTEGER NOT NULL);
   INSERT INTO documentNumbers VALUES (0);
   CREATE TRIGGER documentNumberGone AFTER DELETE ON documents WHEN OLD.id > (SELECT last FROM documentNumbers) BEGIN UPDATE documentNumbers SET last = OLD.id; END;`,

  // One list of substitutes for the whole firm, see system/service.ts.
  `INSERT INTO substitutes (userId, substituteId, start, "end", note, createdAt, createdBy) SELECT userId, substituteId, "from", until, note, createdAt, createdBy FROM approvalSubstitutes;
   DROP TABLE approvalSubstitutes;`,

  // The day in Germany: in UTC it begins one or two hours later.
  `DROP TRIGGER documentFinalDelete;
   CREATE TRIGGER documentFinalDelete BEFORE DELETE ON documents WHEN OLD.finalAt IS NOT NULL AND OLD.keepUntil >= ${berlinDay("strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")}
     BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben und wird noch aufbewahrt.'); END;`,
]
