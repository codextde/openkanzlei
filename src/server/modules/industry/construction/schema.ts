export const constructionSchema: string[] = [
  `CREATE TABLE buildProjects (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL,
     contract INTEGER NOT NULL DEFAULT 0, estimate INTEGER NOT NULL DEFAULT 0, percentDone REAL, reverse INTEGER NOT NULL DEFAULT 0, consumer INTEGER NOT NULL DEFAULT 0,
     retentionPercent REAL NOT NULL DEFAULT 0, warrantyMonths INTEGER NOT NULL DEFAULT 60, acceptedOn TEXT, finalDocId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, finalDoc1 TEXT, note TEXT,
     UNIQUE (clientId, nr));
   CREATE TABLE buildSupplements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES buildProjects(id) ON DELETE CASCADE,
     date TEXT NOT NULL, text TEXT NOT NULL, amount INTEGER NOT NULL, agreedOn TEXT);
   CREATE TABLE buildSteps (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES buildProjects(id) ON DELETE CASCADE,
     text TEXT NOT NULL, percent REAL, amount INTEGER, dueDate TEXT, docId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, doc1 TEXT);
   CREATE TABLE buildRetentions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER REFERENCES buildProjects(id) ON DELETE SET NULL, direction TEXT NOT NULL CHECK (direction IN ('customer','supplier')),
     partnerId INTEGER NOT NULL REFERENCES partners(id), doc1 TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), kind TEXT NOT NULL CHECK (kind IN ('performance','warranty')),
     dueDate TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','released','guarantee')), endedOn TEXT, guarantor TEXT, guaranteeNr TEXT, vatRate REAL NOT NULL DEFAULT 0,
     deferred INTEGER NOT NULL DEFAULT 0, reason TEXT, account TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX buildRetentionsByDoc ON buildRetentions(clientId, doc1);
   CREATE TABLE buildCertificates (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('exemption','builder')), partnerId INTEGER REFERENCES partners(id) ON DELETE CASCADE,
     number TEXT, office TEXT, validFrom TEXT NOT NULL, validTo TEXT NOT NULL, onlyFor TEXT, checkedOn TEXT);
   CREATE INDEX buildCertificatesByPartner ON buildCertificates(clientId, partnerId);
   CREATE TABLE buildPartners (
     clientId INTEGER NOT NULL REFERENCES clients(id), partnerId INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE, office TEXT, officeIban TEXT, PRIMARY KEY (clientId, partnerId));
   CREATE TABLE buildWithheld (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partnerId INTEGER NOT NULL REFERENCES partners(id), doc1 TEXT, docDate TEXT NOT NULL, paidOn TEXT NOT NULL,
     base INTEGER NOT NULL, amount INTEGER NOT NULL, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, declaredOn TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE buildLabour (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partnerId INTEGER NOT NULL REFERENCES partners(id), projectId INTEGER REFERENCES buildProjects(id) ON DELETE SET NULL,
     doc1 TEXT NOT NULL, docDate TEXT NOT NULL, paidOn TEXT NOT NULL, place TEXT, text TEXT NOT NULL, labour INTEGER NOT NULL, travel INTEGER NOT NULL, machine INTEGER NOT NULL, material INTEGER NOT NULL,
     vatRate REAL NOT NULL, byTransfer INTEGER NOT NULL, funded INTEGER NOT NULL DEFAULT 0, documentId INTEGER);
   CREATE TABLE buildValuations (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), rows TEXT NOT NULL, withAdmin INTEGER NOT NULL, entryIds TEXT NOT NULL, bookedAt TEXT NOT NULL, bookedBy INTEGER,
     PRIMARY KEY (clientId, fiscalYearId));`,
]
