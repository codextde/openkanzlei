export const reportsSchema = [
  `CREATE TABLE reportShifts (
     clientId INTEGER NOT NULL REFERENCES clients(id), entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
     fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), PRIMARY KEY (clientId, entryId));
   CREATE TABLE reportTemplates (
     id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), chart TEXT NOT NULL, name TEXT NOT NULL,
     definition TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE INDEX reportTemplatesByClient ON reportTemplates(clientId);
   CREATE TABLE reportRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     month TEXT NOT NULL, title TEXT NOT NULL, comment TEXT, documentId INTEGER NOT NULL REFERENCES documents(id),
     sentTo TEXT, sentAt TEXT, publishedAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX reportRunsByClient ON reportRuns(clientId, month);`,
  `CREATE TABLE reportChecks (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, checkedAt TEXT NOT NULL,
     locked INTEGER NOT NULL, findings TEXT NOT NULL, clientAt TEXT, doneAt TEXT, note TEXT, UNIQUE (clientId, month));`,
  `CREATE TABLE reportTalks (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     slides TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER, PRIMARY KEY (clientId, fiscalYearId));`,
  `CREATE TABLE reportGroups (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('own', 'import')), year INTEGER, source TEXT, figures TEXT, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE TABLE reportGroupMembers (
     groupId INTEGER NOT NULL REFERENCES reportGroups(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), PRIMARY KEY (groupId, clientId));
   CREATE INDEX reportGroupsByClient ON reportGroupMembers(clientId);`,
  `CREATE TABLE bwaSchemes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, definition TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER);`,
]
