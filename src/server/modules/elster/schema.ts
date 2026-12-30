export const elsterSchema = [
  `CREATE TABLE filings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), type TEXT NOT NULL, period TEXT NOT NULL, version TEXT NOT NULL,
     title TEXT NOT NULL, xml TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '[]', amount INTEGER, corrected INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','checked','approved','sent','accepted','failed','manual')),
     ticket TEXT, error TEXT, hints TEXT NOT NULL DEFAULT '[]', envelope TEXT, answer TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, sentAt TEXT, sentBy INTEGER, documentId INTEGER REFERENCES documents(id));
   CREATE INDEX filingsByClient ON filings(clientId, type, period);
   CREATE UNIQUE INDEX filingsOpen ON filings(clientId, type, period) WHERE status IN ('draft','checked','approved','failed');
   CREATE TRIGGER filingsFixed BEFORE UPDATE OF clientId, type, period, version, title, xml, summary, amount, corrected, status, ticket, sentAt, envelope, answer ON filings
     WHEN OLD.status IN ('accepted','manual')
     BEGIN SELECT RAISE(ABORT, 'Diese Übermittlung ist abgeschlossen und festgeschrieben. Änderungen gehen als berichtigte Anmeldung.'); END;
   CREATE TRIGGER filingsKept BEFORE DELETE ON filings WHEN OLD.status IN ('sent','accepted','manual')
     BEGIN SELECT RAISE(ABORT, 'Diese Übermittlung ist festgeschrieben und bleibt als Nachweis erhalten.'); END;

   CREATE TABLE filingLog (
     id INTEGER PRIMARY KEY, filingId INTEGER NOT NULL REFERENCES filings(id) ON DELETE CASCADE, at TEXT NOT NULL, userId INTEGER, action TEXT NOT NULL, detail TEXT);
   CREATE INDEX filingLogByFiling ON filingLog(filingId, id);`,
  // What the tax office fixed after a return, beside what the return said. Income, corporation and trade tax have their own table (taxAssessments).
  `CREATE TABLE filingAssessments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), filingId INTEGER NOT NULL REFERENCES filings(id), date TEXT NOT NULL,
     delivery TEXT NOT NULL CHECK (delivery IN ('post','electronic','abroad','served')), received TEXT, delivered TEXT NOT NULL, objectionEnd TEXT NOT NULL,
     declared INTEGER NOT NULL, amount INTEGER NOT NULL, lines TEXT NOT NULL DEFAULT '{}', documentId INTEGER REFERENCES documents(id), postId INTEGER REFERENCES postItems(id) ON DELETE SET NULL,
     note TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted')), createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX filingAssessmentsByFiling ON filingAssessments(filingId, id);`,
]
