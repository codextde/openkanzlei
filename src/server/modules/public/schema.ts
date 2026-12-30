export const publicSchema = [
  `CREATE TABLE publicProducts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, name TEXT NOT NULL, area TEXT NOT NULL, "group" TEXT NOT NULL,
     responsible TEXT, goal TEXT, active INTEGER NOT NULL DEFAULT 1, UNIQUE (clientId, nr));
   CREATE TABLE publicOfficers (
     clientId INTEGER NOT NULL REFERENCES clients(id), userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('order','cash')),
     payLimit INTEGER, PRIMARY KEY (clientId, userId));

   CREATE TABLE publicBudgets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), nr INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','adopted','published')), adoptedOn TEXT, notifiedOn TEXT, publishedOn TEXT,
     cut INTEGER NOT NULL DEFAULT 0, liquidityLimit INTEGER NOT NULL DEFAULT 0, rates TEXT NOT NULL DEFAULT '{}', concept TEXT, report TEXT, UNIQUE (fiscalYearId, nr));
   CREATE TABLE publicMeasures (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, name TEXT NOT NULL, product TEXT NOT NULL, start INTEGER, "end" INTEGER, total INTEGER NOT NULL DEFAULT 0, note TEXT,
     UNIQUE (clientId, nr));
   CREATE TABLE publicBudgetLines (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), budgetId INTEGER NOT NULL REFERENCES publicBudgets(id) ON DELETE CASCADE,
     product TEXT NOT NULL, account TEXT NOT NULL, measure TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0, plan1 INTEGER NOT NULL DEFAULT 0, plan2 INTEGER NOT NULL DEFAULT 0, plan3 INTEGER NOT NULL DEFAULT 0,
     commit1 INTEGER NOT NULL DEFAULT 0, commit2 INTEGER NOT NULL DEFAULT 0, commit3 INTEGER NOT NULL DEFAULT 0, note TEXT, UNIQUE (budgetId, product, account, measure));
   CREATE TABLE publicBudgetChanges (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), kind TEXT NOT NULL CHECK (kind IN ('over','extra','transfer','carry','lock')),
     product TEXT NOT NULL, account TEXT NOT NULL, measure TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, coverProduct TEXT, coverAccount TEXT, coverMeasure TEXT, coverIncome INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','refused','lifted')), council INTEGER NOT NULL DEFAULT 0,
     requestedBy INTEGER NOT NULL, requestedAt TEXT NOT NULL, decidedBy INTEGER, decidedAt TEXT);
   CREATE INDEX publicBudgetChangesByYear ON publicBudgetChanges(clientId, fiscalYearId);
   CREATE TABLE publicPools (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, products TEXT NOT NULL DEFAULT '[]', accounts TEXT NOT NULL DEFAULT '[]', income INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE publicReservations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), kind TEXT NOT NULL CHECK (kind IN ('note','order')), nr INTEGER NOT NULL,
     date TEXT NOT NULL, payYear INTEGER NOT NULL, product TEXT NOT NULL, account TEXT NOT NULL, measure TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
     partnerId INTEGER REFERENCES partners(id), text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), createdBy INTEGER NOT NULL);
   CREATE INDEX publicReservationsByYear ON publicReservations(clientId, payYear);

   CREATE TABLE publicTariffs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, name TEXT NOT NULL, levy TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'yearly' CHECK (mode IN ('yearly','use')),
     due TEXT NOT NULL DEFAULT 'quarter', product TEXT NOT NULL, law TEXT, UNIQUE (clientId, key));
   CREATE TABLE publicRates (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, validFrom TEXT NOT NULL, value REAL NOT NULL, law TEXT, UNIQUE (clientId, key, validFrom));
   CREATE TABLE publicObjects (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('land','trade','dog','fee')), reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id),
     name TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', start TEXT NOT NULL, "end" TEXT, note TEXT);
   CREATE INDEX publicObjectsByReference ON publicObjects(clientId, reference);
   CREATE TABLE publicBases (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), objectId INTEGER NOT NULL REFERENCES publicObjects(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('basis','advance','final','use')),
     year INTEGER NOT NULL, amount REAL NOT NULL, noticeDate TEXT, note TEXT, UNIQUE (objectId, kind, year));
   CREATE TABLE publicLevyRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('annual','change')), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','released')),
     data TEXT NOT NULL, count INTEGER NOT NULL, total INTEGER NOT NULL, documentId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, createdAt TEXT NOT NULL, releasedBy INTEGER, releasedAt TEXT);
   CREATE TABLE publicNotices (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), runId INTEGER NOT NULL REFERENCES publicLevyRuns(id), nr TEXT NOT NULL, kind TEXT NOT NULL, year INTEGER NOT NULL, reference TEXT NOT NULL,
     partnerId INTEGER NOT NULL REFERENCES partners(id), date TEXT NOT NULL, effective TEXT NOT NULL, total INTEGER NOT NULL, lines TEXT NOT NULL, documentId INTEGER REFERENCES documents(id));
   CREATE INDEX publicNoticesByReference ON publicNotices(clientId, reference, year);

   CREATE TABLE publicItems (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), direction TEXT NOT NULL CHECK (direction IN ('in','out')), kind TEXT NOT NULL CHECK (kind IN ('main','cost','interest','surcharge')),
     reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), text TEXT NOT NULL, amount INTEGER NOT NULL, date TEXT NOT NULL, due TEXT NOT NULL, originalDue TEXT NOT NULL,
     account TEXT NOT NULL, counter TEXT NOT NULL, product TEXT NOT NULL, measure TEXT NOT NULL DEFAULT '', levy TEXT, objectId INTEGER REFERENCES publicObjects(id), year INTEGER,
     noticeId INTEGER REFERENCES publicNotices(id), orderId INTEGER, parentId INTEGER REFERENCES publicItems(id), entryId INTEGER, hold TEXT, holdUntil TEXT, reminded INTEGER NOT NULL DEFAULT 0, enforcedOn TEXT, cancelled INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX publicItemsByReference ON publicItems(clientId, reference);
   CREATE INDEX publicItemsByObject ON publicItems(objectId, year);
   CREATE TABLE publicSettlements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), itemId INTEGER NOT NULL REFERENCES publicItems(id), date TEXT NOT NULL, amount INTEGER NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('payment','clearing','offset','writeoff','waiver')), paymentId INTEGER, runId INTEGER, pairId INTEGER, entryId INTEGER, reversed INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX publicSettlementsByItem ON publicSettlements(itemId);
   CREATE INDEX publicSettlementsByEntry ON publicSettlements(entryId);
   CREATE TABLE publicOrders (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), date TEXT NOT NULL, due TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id),
     reference TEXT NOT NULL, amount INTEGER NOT NULL, text TEXT NOT NULL, invoice TEXT, product TEXT NOT NULL, account TEXT NOT NULL, measure TEXT NOT NULL DEFAULT '', reservationId INTEGER REFERENCES publicReservations(id), documentId INTEGER REFERENCES documents(id),
     status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','determined','approved','cancelled')), createdBy INTEGER NOT NULL, createdAt TEXT NOT NULL, determinedBy INTEGER, determinedAt TEXT, approvedBy INTEGER, approvedAt TEXT, note TEXT, UNIQUE (clientId, nr));
   CREATE TABLE publicPayments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL, open INTEGER NOT NULL DEFAULT 0, name TEXT, iban TEXT, text TEXT NOT NULL DEFAULT '', key TEXT, entryId INTEGER, createdBy INTEGER);
   CREATE UNIQUE INDEX publicPaymentsByKey ON publicPayments(clientId, account, key) WHERE key IS NOT NULL;
   CREATE TABLE publicPaymentRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), direction TEXT NOT NULL CHECK (direction IN ('in','out')), date TEXT NOT NULL, account TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','released')),
     lines TEXT NOT NULL, total INTEGER NOT NULL, createdBy INTEGER NOT NULL, createdAt TEXT NOT NULL, releasedBy INTEGER, releasedAt TEXT, confirmedOn TEXT);
   CREATE TABLE publicBankBalances (clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (clientId, account, date));
   CREATE TABLE publicDays (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, "from" TEXT NOT NULL, accounts TEXT NOT NULL, difference INTEGER NOT NULL, note TEXT, documentId INTEGER REFERENCES documents(id), closedBy INTEGER NOT NULL, closedAt TEXT NOT NULL, UNIQUE (clientId, date));
   CREATE TABLE publicReminders (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), items TEXT NOT NULL, amount INTEGER NOT NULL, fee INTEGER NOT NULL, surcharge INTEGER NOT NULL, deadline TEXT NOT NULL, documentId INTEGER REFERENCES documents(id));
   CREATE TABLE publicReliefs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('deferral','suspension','writeoff','waiver')), reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id),
     items TEXT NOT NULL, amount INTEGER NOT NULL, plan TEXT NOT NULL DEFAULT '[]', interest INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','refused')),
     requestedBy INTEGER NOT NULL, decidedBy INTEGER, decidedAt TEXT, documentId INTEGER REFERENCES documents(id));

   CREATE TABLE publicLives (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, section TEXT NOT NULL, name TEXT NOT NULL, "from" INTEGER NOT NULL, "to" INTEGER NOT NULL, source TEXT NOT NULL, UNIQUE (clientId, key));
   CREATE TABLE publicAssets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, name TEXT NOT NULL, account TEXT NOT NULL, product TEXT NOT NULL, lifeKey TEXT, acquired TEXT NOT NULL, start TEXT NOT NULL, cost INTEGER NOT NULL, months INTEGER,
     lifeReason TEXT, location TEXT, note TEXT, orderId INTEGER REFERENCES publicOrders(id), builtAs TEXT, movedOn TEXT, disposedOn TEXT, disposalNote TEXT, UNIQUE (clientId, nr));
   CREATE TABLE publicAdditions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER NOT NULL REFERENCES publicAssets(id) ON DELETE CASCADE, date TEXT NOT NULL, amount INTEGER NOT NULL, orderId INTEGER REFERENCES publicOrders(id));
   CREATE TABLE publicGrants (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER NOT NULL REFERENCES publicAssets(id) ON DELETE CASCADE, name TEXT NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL, start TEXT NOT NULL);
   CREATE TABLE publicFeeCalcs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, product TEXT NOT NULL, "from" INTEGER NOT NULL, "to" INTEGER NOT NULL, data TEXT NOT NULL, updatedAt TEXT NOT NULL);
   CREATE TABLE publicTexts (clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), key TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (clientId, fiscalYearId, key));`,
  `CREATE TABLE publicPlans (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), date TEXT NOT NULL, rates TEXT NOT NULL, fee INTEGER NOT NULL DEFAULT 0,
     endedOn TEXT, endReason TEXT, documentId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL);
   CREATE TABLE publicSeizures (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), kind TEXT NOT NULL CHECK (kind IN ('bank','wage','other')), date TEXT NOT NULL,
     holder TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, fee INTEGER NOT NULL, expense INTEGER NOT NULL, servedOn TEXT, declaration TEXT, liftedOn TEXT, liftReason TEXT,
     documentId INTEGER REFERENCES documents(id), copyId INTEGER REFERENCES documents(id), liftId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicErrands (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), officer TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL,
     result TEXT, doneOn TEXT, report TEXT, paid INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, travel INTEGER NOT NULL DEFAULT 0, documentId INTEGER REFERENCES documents(id), reportId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicRequests (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), date TEXT NOT NULL, officeId INTEGER NOT NULL REFERENCES partners(id), theirNr TEXT NOT NULL DEFAULT '',
     reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), claims TEXT NOT NULL, amount INTEGER NOT NULL, forwarded INTEGER NOT NULL DEFAULT 0, closedOn TEXT, result TEXT, documentId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicActivities (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, products TEXT NOT NULL, accounts TEXT NOT NULL, sovereign INTEGER NOT NULL DEFAULT 0, assets INTEGER NOT NULL DEFAULT 0, lease INTEGER NOT NULL DEFAULT 0,
     competition INTEGER NOT NULL DEFAULT 0, vatRule TEXT NOT NULL DEFAULT '', note TEXT, booksId INTEGER REFERENCES clients(id), settling TEXT, mapping TEXT NOT NULL DEFAULT '{}', UNIQUE (clientId, name));`,
  `ALTER TABLE publicOrders ADD COLUMN vat TEXT;
   ALTER TABLE publicOrders ADD COLUMN share REAL;
   ALTER TABLE publicOrders ADD COLUMN cost INTEGER;
   ALTER TABLE publicOrders ADD COLUMN purpose TEXT;
   ALTER TABLE publicItems ADD COLUMN vat TEXT;
   ALTER TABLE publicItems ADD COLUMN tax INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE publicItems ADD COLUMN whole INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE publicItems ADD COLUMN deducted INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE publicTariffs ADD COLUMN vat TEXT;
   CREATE TABLE publicVatKeys (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), product TEXT NOT NULL, year INTEGER NOT NULL, basis TEXT NOT NULL, share REAL NOT NULL, used REAL, total REAL, final REAL, note TEXT, UNIQUE (clientId, product, year));
   ALTER TABLE publicActivities ADD COLUMN kind TEXT NOT NULL DEFAULT 'regie';
   ALTER TABLE publicActivities ADD COLUMN lasting INTEGER;
   ALTER TABLE publicActivities ADD COLUMN lossReason TEXT;
   ALTER TABLE publicActivities ADD COLUMN lossSelf INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE publicActivities ADD COLUMN lossNote TEXT;
   CREATE TABLE publicYields (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), activityId INTEGER NOT NULL REFERENCES publicActivities(id) ON DELETE CASCADE, year INTEGER NOT NULL, profit INTEGER, turnover INTEGER,
     kept INTEGER NOT NULL DEFAULT 0, keptOn TEXT, invested INTEGER NOT NULL DEFAULT 0, paidOut INTEGER NOT NULL DEFAULT 0, paidOutOn TEXT, adoptedOn TEXT, released INTEGER NOT NULL DEFAULT 0, releasedOn TEXT, hidden INTEGER NOT NULL DEFAULT 0,
     paidIn INTEGER NOT NULL DEFAULT 0, equity INTEGER, nominal INTEGER NOT NULL DEFAULT 0, opening INTEGER, certified INTEGER NOT NULL DEFAULT 0, note TEXT, UNIQUE (activityId, year));
   CREATE TABLE publicYieldReturns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), activityId INTEGER NOT NULL REFERENCES publicActivities(id) ON DELETE CASCADE, year INTEGER NOT NULL, month TEXT NOT NULL, filedOn TEXT NOT NULL, taxed INTEGER NOT NULL, tax INTEGER NOT NULL, note TEXT);
   CREATE TABLE publicDisclosures (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), date TEXT NOT NULL, office TEXT, checkedOn TEXT, again TEXT,
     day TEXT, time TEXT, place TEXT, amount INTEGER NOT NULL, fee INTEGER NOT NULL DEFAULT 0, feeItemId INTEGER, servedOn TEXT, result TEXT, heldOn TEXT, assets TEXT, depositedOn TEXT,
     entryReason TEXT, entryOn TEXT, entryServedOn TEXT, entrySentOn TEXT, entryEndedOn TEXT, documentId INTEGER REFERENCES documents(id), recordId INTEGER REFERENCES documents(id), entryId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicSales (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), date TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('onSite','online','free')),
     day TEXT NOT NULL, time TEXT, place TEXT NOT NULL, reason TEXT, officer TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','cancelled')), doneOn TEXT, proceeds INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, expense INTEGER NOT NULL DEFAULT 0,
     surplus INTEGER NOT NULL DEFAULT 0, paymentId INTEGER, documentId INTEGER REFERENCES documents(id), noticeId INTEGER REFERENCES documents(id), statementId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicGoods (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), errandId INTEGER NOT NULL REFERENCES publicErrands(id), reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), name TEXT NOT NULL, value INTEGER NOT NULL, metal INTEGER NOT NULL DEFAULT 0,
     taken INTEGER NOT NULL DEFAULT 0, seizedOn TEXT NOT NULL, saleId INTEGER REFERENCES publicSales(id), price INTEGER, buyer TEXT, status TEXT NOT NULL DEFAULT 'seized' CHECK (status IN ('seized','sold','released')), endedOn TEXT, endReason TEXT);
   CREATE INDEX publicGoodsByReference ON publicGoods(clientId, reference);
   CREATE TABLE publicMortgages (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), date TEXT NOT NULL, office TEXT NOT NULL, plots TEXT NOT NULL, amount INTEGER NOT NULL, claims TEXT NOT NULL, burden INTEGER NOT NULL DEFAULT 0,
     fee INTEGER NOT NULL DEFAULT 0, enteredOn TEXT, entry TEXT, refusedOn TEXT, note TEXT, clearedOn TEXT, documentId INTEGER REFERENCES documents(id), copyId INTEGER REFERENCES documents(id), clearedId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));`,
  `-- The chart, product frame and statement forms a town loads for a state the program does not carry.
   CREATE TABLE publicFrames (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL UNIQUE REFERENCES clients(id), base TEXT NOT NULL, data TEXT NOT NULL, parts TEXT NOT NULL, changedAt TEXT NOT NULL);`,
  `-- Group accounts of a town. Shares, methods and links stand in the tables of the group accounts; here is what only a town has.
   CREATE TABLE publicBodies (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bodyId INTEGER REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL, via INTEGER REFERENCES publicBodies(id) ON DELETE SET NULL,
     influence TEXT NOT NULL, share REAL NOT NULL, price INTEGER NOT NULL DEFAULT 0, nominal INTEGER, outside TEXT, rows TEXT NOT NULL DEFAULT '{}', texts TEXT NOT NULL DEFAULT '{}', UNIQUE (clientId, bodyId));
   CREATE TABLE publicBodyYears (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), rowId INTEGER NOT NULL REFERENCES publicBodies(id) ON DELETE CASCADE, year INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE (rowId, year));
   CREATE TABLE publicGroupYears (clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (clientId, year));
   CREATE TABLE publicValuations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bodyId INTEGER NOT NULL REFERENCES clients(id), day TEXT NOT NULL, text TEXT NOT NULL, debit TEXT NOT NULL, credit TEXT NOT NULL, amount INTEGER NOT NULL,
     lasting INTEGER NOT NULL DEFAULT 1, years REAL, wear TEXT);`,
  `-- Arrest, sale and receivership of land, files for the central enforcement court and proof of service.
   CREATE TABLE publicArrests (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), reference TEXT, date TEXT NOT NULL, court TEXT, claims TEXT NOT NULL, amount INTEGER NOT NULL, deposit INTEGER NOT NULL, reason TEXT NOT NULL,
     signedOn TEXT, receivedOn TEXT, refusedOn TEXT, note TEXT, servedOn TEXT, liftedOn TEXT, liftReason TEXT, endedOn TEXT, documentId INTEGER REFERENCES documents(id), liftId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicArrestActs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), arrestId INTEGER NOT NULL REFERENCES publicArrests(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('bank','wage','other','goods','land')), date TEXT NOT NULL, holder TEXT NOT NULL,
     subject TEXT NOT NULL DEFAULT '', fee INTEGER NOT NULL DEFAULT 0, servedOn TEXT, endedOn TEXT, seizureId INTEGER REFERENCES publicSeizures(id), documentId INTEGER REFERENCES documents(id), copyId INTEGER REFERENCES documents(id), liftId INTEGER REFERENCES documents(id));
   CREATE TABLE publicLandCases (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, reference TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), kind TEXT NOT NULL CHECK (kind IN ('sale','receivership','both','claim')), joined INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL,
     court TEXT NOT NULL, plots TEXT NOT NULL, claims TEXT NOT NULL, amount INTEGER NOT NULL, tried TEXT NOT NULL DEFAULT '', fee INTEGER NOT NULL DEFAULT 0, feeItemId INTEGER, courtNr TEXT, seizedOn TEXT, hearingOn TEXT, endedOn TEXT, result TEXT, note TEXT,
     documentId INTEGER REFERENCES documents(id), copyId INTEGER REFERENCES documents(id), claimId INTEGER REFERENCES documents(id), endId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL, UNIQUE (clientId, nr));
   CREATE TABLE publicServices (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), subjectId INTEGER NOT NULL REFERENCES documents(id), partnerId INTEGER REFERENCES partners(id), receiver TEXT NOT NULL, way TEXT NOT NULL, sentOn TEXT NOT NULL, reason TEXT, place TEXT NOT NULL DEFAULT '', note TEXT,
     servedOn TEXT, failedOn TEXT, documentId INTEGER REFERENCES documents(id), proofId INTEGER REFERENCES documents(id), createdBy INTEGER NOT NULL);
   CREATE INDEX publicServicesBySubject ON publicServices(clientId, subjectId);
   ALTER TABLE publicDisclosures ADD COLUMN identity TEXT;
   CREATE TABLE publicCourtFiles (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), disclosureId INTEGER NOT NULL REFERENCES publicDisclosures(id), kind TEXT NOT NULL CHECK (kind IN ('assets','entry')), change TEXT, key TEXT NOT NULL, at TEXT NOT NULL, xml TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','entered','held','refused','dropped')), number TEXT, answer TEXT, answeredOn TEXT, createdBy INTEGER NOT NULL);`,
]
