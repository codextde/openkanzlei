export const exchangeSchema = [
  `CREATE TABLE exchangeExports (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER REFERENCES fiscalYears(id),
     kind TEXT NOT NULL CHECK (kind IN ('datev','documents','z3')), name TEXT NOT NULL, options TEXT NOT NULL, files TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '[]',
     count INTEGER NOT NULL, total INTEGER NOT NULL, sha TEXT, cancelledAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX exchangeExportsByClient ON exchangeExports(clientId, id);
   CREATE TABLE exchangeSent (
     exportId INTEGER NOT NULL REFERENCES exchangeExports(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, entity TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL,
     PRIMARY KEY (exportId, entity, key)) WITHOUT ROWID;
   CREATE INDEX exchangeSentByKey ON exchangeSent(clientId, entity, key);

   CREATE TABLE exchangeImports (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), package TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
     kind TEXT NOT NULL, name TEXT NOT NULL, sha TEXT NOT NULL, info TEXT NOT NULL DEFAULT '{}', options TEXT NOT NULL DEFAULT '{}',
     status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','running','done','failed','undone')), done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
     result TEXT, error TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, finishedAt TEXT, undoneAt TEXT, undoneBy INTEGER);
   CREATE INDEX exchangeImportsByClient ON exchangeImports(clientId, id);
   CREATE TABLE exchangeImportItems (
     id INTEGER PRIMARY KEY, importId INTEGER NOT NULL REFERENCES exchangeImports(id) ON DELETE CASCADE, entity TEXT NOT NULL, key TEXT NOT NULL, before TEXT);
   CREATE INDEX exchangeImportItemsByImport ON exchangeImportItems(importId);
   CREATE TABLE exchangeTerms (
     clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, name TEXT NOT NULL, days INTEGER NOT NULL, discountDays INTEGER, discountPercent REAL, PRIMARY KEY (clientId, nr));
   CREATE TABLE exchangeGuids (clientId INTEGER NOT NULL REFERENCES clients(id), guid TEXT NOT NULL, documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, PRIMARY KEY (clientId, guid));
   CREATE TABLE exchangeWaiting (entryId INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, guid TEXT NOT NULL);
   CREATE INDEX exchangeWaitingByGuid ON exchangeWaiting(clientId, guid);
   CREATE TABLE exchangeMappings (clientId INTEGER NOT NULL REFERENCES clients(id), purpose TEXT NOT NULL, signature TEXT NOT NULL, mapping TEXT NOT NULL, usedAt TEXT NOT NULL, PRIMARY KEY (clientId, purpose, signature));

   CREATE TABLE exchangeControls (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), asOf TEXT NOT NULL,
     name TEXT NOT NULL, rows TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, fiscalYearId));
   CREATE TABLE exchangeMoves (clientId INTEGER PRIMARY KEY REFERENCES clients(id), state TEXT NOT NULL, updatedAt TEXT NOT NULL);

   CREATE TABLE exchangeAuditors (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), userId INTEGER NOT NULL REFERENCES users(id), office TEXT,
     start TEXT NOT NULL, "end" TEXT NOT NULL, validFrom TEXT NOT NULL, validUntil TEXT NOT NULL, documents INTEGER NOT NULL DEFAULT 1, note TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, endedAt TEXT);
   CREATE INDEX exchangeAuditorsByUser ON exchangeAuditors(userId);
   CREATE INDEX exchangeAuditorsByClient ON exchangeAuditors(clientId);

   CREATE TABLE procedureDocs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), version INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','final')),
     answers TEXT NOT NULL, facts TEXT, changes TEXT, validFrom TEXT, documentId INTEGER REFERENCES documents(id), createdAt TEXT NOT NULL, createdBy INTEGER, finalAt TEXT, finalBy INTEGER,
     UNIQUE (clientId, version));
   CREATE TRIGGER procedureDocsFixed BEFORE UPDATE ON procedureDocs WHEN OLD.status = 'final' BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben.'); END;
   CREATE TRIGGER procedureDocsKept BEFORE DELETE ON procedureDocs WHEN OLD.status = 'final' BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist festgeschrieben.'); END;`,
  `CREATE TABLE exchangeConnections (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, tokenHash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL, scopes TEXT NOT NULL, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     createdAt TEXT NOT NULL, lastUsed TEXT, endedAt TEXT, endedBy INTEGER);
   CREATE INDEX exchangeConnectionsByClient ON exchangeConnections(clientId);
   CREATE INDEX exchangeConnectionsByUser ON exchangeConnections(userId);
   CREATE TABLE exchangeCalls (connectionId INTEGER NOT NULL REFERENCES exchangeConnections(id) ON DELETE CASCADE, key TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (connectionId, key)) WITHOUT ROWID;
   CREATE TABLE exchangeDeliveries (
     id INTEGER PRIMARY KEY, connectionId INTEGER NOT NULL REFERENCES exchangeConnections(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, entity TEXT NOT NULL, refId INTEGER NOT NULL, externalId TEXT, createdAt TEXT NOT NULL);
   CREATE UNIQUE INDEX exchangeDeliveriesByExternal ON exchangeDeliveries(connectionId, entity, externalId) WHERE externalId IS NOT NULL;
   CREATE INDEX exchangeDeliveriesByRef ON exchangeDeliveries(connectionId, entity, refId);
   CREATE TABLE exchangeProposals (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), connectionId INTEGER REFERENCES exchangeConnections(id) ON DELETE SET NULL, source TEXT NOT NULL, data TEXT NOT NULL, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','booked','rejected')), entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, reason TEXT, createdAt TEXT NOT NULL, decidedAt TEXT, decidedBy INTEGER);
   CREATE INDEX exchangeProposalsByClient ON exchangeProposals(clientId, status);
   CREATE INDEX exchangeProposalsByEntry ON exchangeProposals(entryId) WHERE entryId IS NOT NULL;
   CREATE INDEX exchangeProposalsByDocument ON exchangeProposals(documentId) WHERE documentId IS NOT NULL;`,
]
