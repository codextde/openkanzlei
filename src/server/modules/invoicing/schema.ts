export const invoicingSchema = `
  CREATE TABLE articles (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number TEXT NOT NULL, name TEXT NOT NULL, details TEXT, category TEXT,
    kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service')), unit TEXT NOT NULL DEFAULT 'H87', price REAL NOT NULL DEFAULT 0, cost REAL,
    rate REAL NOT NULL DEFAULT 19, account TEXT, costCenter TEXT, stock INTEGER NOT NULL DEFAULT 0, minStock REAL, supplierId INTEGER REFERENCES partners(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL);
  CREATE UNIQUE INDEX articlesByNumber ON articles(clientId, number);
  CREATE TABLE priceLists (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, discountPercent REAL NOT NULL DEFAULT 0);
  CREATE UNIQUE INDEX priceListsByName ON priceLists(clientId, name);
  CREATE TABLE articlePrices (
    articleId INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE, priceListId INTEGER NOT NULL DEFAULT 0, minQuantity REAL NOT NULL DEFAULT 1, price REAL NOT NULL,
    PRIMARY KEY (articleId, priceListId, minQuantity));
  CREATE TABLE salesCustomers (
    partnerId INTEGER PRIMARY KEY REFERENCES partners(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), priceListId INTEGER REFERENCES priceLists(id) ON DELETE SET NULL,
    discountPercent REAL, language TEXT, format TEXT, buyerReference TEXT, taxCase TEXT, delivery TEXT, paymentMeans TEXT);

  CREATE TABLE salesDocs (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final','accepted','rejected','done','cancelled')),
    number TEXT, counter INTEGER, counterYear INTEGER, date TEXT NOT NULL, partnerId INTEGER REFERENCES partners(id), buyer TEXT NOT NULL DEFAULT '{}',
    language TEXT NOT NULL DEFAULT 'de', currency TEXT NOT NULL DEFAULT 'EUR', fxRate REAL, taxCase TEXT NOT NULL DEFAULT 'domestic', grossPrices INTEGER NOT NULL DEFAULT 0,
    deliveryDate TEXT, periodStart TEXT, periodEnd TEXT, dueDate TEXT, validUntil TEXT, skontoDays INTEGER, skontoPercent REAL, discountPercent REAL,
    intro TEXT, closing TEXT, exemptionReason TEXT, buyerReference TEXT, orderNumber TEXT, contractNumber TEXT, title TEXT, format TEXT NOT NULL DEFAULT 'zugferd', paymentMeans TEXT NOT NULL DEFAULT 'transfer',
    advances TEXT NOT NULL DEFAULT '[]', net INTEGER NOT NULL DEFAULT 0, tax INTEGER NOT NULL DEFAULT 0, gross INTEGER NOT NULL DEFAULT 0, prepaid INTEGER NOT NULL DEFAULT 0, netEuro INTEGER NOT NULL DEFAULT 0,
    sourceId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, orderId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, subscriptionId INTEGER,
    entryIds TEXT NOT NULL DEFAULT '[]', documentId INTEGER, xmlDocumentId INTEGER, finalizedAt TEXT, finalizedBy INTEGER, sentAt TEXT, sentTo TEXT,
    createdAt TEXT NOT NULL, createdBy INTEGER, updatedAt TEXT NOT NULL);
  CREATE UNIQUE INDEX salesDocsByNumber ON salesDocs(clientId, number) WHERE number IS NOT NULL AND kind <> 'purchase';
  CREATE INDEX salesDocsByKind ON salesDocs(clientId, kind, date);
  CREATE INDEX salesDocsByPartner ON salesDocs(clientId, partnerId);
  CREATE INDEX salesDocsByOrder ON salesDocs(orderId);
  CREATE TRIGGER salesDocsLocked BEFORE UPDATE OF number, date, buyer, taxCase, currency, net, tax, gross, dueDate, deliveryDate, intro, closing ON salesDocs
    WHEN OLD.status <> 'draft' AND OLD.kind IN ('invoice','advance','final','credit','cancel')
    BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben. Ändern geht nur mit einer Stornorechnung.'); END;
  CREATE TRIGGER salesDocsKept BEFORE DELETE ON salesDocs WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Dieses Dokument ist festgeschrieben und lässt sich nicht löschen.'); END;

  CREATE TABLE salesLines (
    id INTEGER PRIMARY KEY, docId INTEGER NOT NULL REFERENCES salesDocs(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, position INTEGER NOT NULL, type TEXT NOT NULL DEFAULT 'item',
    articleId INTEGER REFERENCES articles(id) ON DELETE SET NULL, articleNumber TEXT, name TEXT NOT NULL, details TEXT, quantity REAL NOT NULL, unit TEXT NOT NULL, unitPrice REAL NOT NULL, discountPercent REAL,
    rate REAL NOT NULL, costCenter TEXT, rootLineId INTEGER, net INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX salesLinesByDoc ON salesLines(docId, position);
  CREATE INDEX salesLinesByRoot ON salesLines(rootLineId) WHERE rootLineId IS NOT NULL;
  CREATE INDEX salesLinesByArticle ON salesLines(clientId, articleId);
  CREATE TRIGGER salesLinesLocked BEFORE UPDATE OF docId, position, name, details, quantity, unit, unitPrice, discountPercent, rate, net ON salesLines
    WHEN (SELECT status <> 'draft' AND kind IN ('invoice','advance','final','credit','cancel') FROM salesDocs WHERE id = OLD.docId)
    BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben. Ändern geht nur mit einer Stornorechnung.'); END;
  CREATE TRIGGER salesLinesKept BEFORE DELETE ON salesLines WHEN (SELECT status <> 'draft' AND kind IN ('invoice','advance','final','credit','cancel') FROM salesDocs WHERE id = OLD.docId)
    BEGIN SELECT RAISE(ABORT, 'Diese Rechnung ist festgeschrieben.'); END;
  CREATE TABLE numberCounters (clientId INTEGER NOT NULL REFERENCES clients(id), circle TEXT NOT NULL, year INTEGER NOT NULL, next INTEGER NOT NULL, PRIMARY KEY (clientId, circle, year));

  CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), template TEXT NOT NULL,
    months INTEGER NOT NULL, day INTEGER NOT NULL, nextDate TEXT NOT NULL, endDate TEXT, period TEXT NOT NULL DEFAULT 'current' CHECK (period IN ('current','previous','none')),
    mode TEXT NOT NULL DEFAULT 'draft' CHECK (mode IN ('draft','final','send')), active INTEGER NOT NULL DEFAULT 1, lastRun TEXT, lastError TEXT, createdAt TEXT NOT NULL);
  CREATE INDEX subscriptionsDue ON subscriptions(active, nextDate);

  CREATE TABLE stockMoves (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), articleId INTEGER NOT NULL REFERENCES articles(id), date TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('opening','receipt','delivery','return','correction','count')), quantity REAL NOT NULL, cost REAL, docId INTEGER REFERENCES salesDocs(id), rootLineId INTEGER, text TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX stockMovesByArticle ON stockMoves(clientId, articleId, date);
  CREATE INDEX stockMovesByRoot ON stockMoves(rootLineId) WHERE rootLineId IS NOT NULL;`

/** Projects with times and expenses. `docId`: the invoice they are on; free again when the draft is deleted or the invoice cancelled. */
export const projectsSchema = `
  ALTER TABLE salesDocs ADD COLUMN timeSheet INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE salesWorkers (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, employeeId INTEGER REFERENCES employees(id) ON DELETE SET NULL, rate REAL, active INTEGER NOT NULL DEFAULT 1);
  CREATE UNIQUE INDEX salesWorkersByEmployee ON salesWorkers(employeeId) WHERE employeeId IS NOT NULL;
  CREATE INDEX salesWorkersByClient ON salesWorkers(clientId);
  CREATE TABLE salesProjects (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, partnerId INTEGER NOT NULL REFERENCES partners(id), rate REAL, billable INTEGER NOT NULL DEFAULT 1,
    budgetMinutes INTEGER, budget INTEGER, costCenter TEXT, note TEXT, closed INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
  CREATE INDEX salesProjectsByClient ON salesProjects(clientId, closed);
  CREATE TABLE salesRates (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES salesProjects(id) ON DELETE CASCADE,
    workerId INTEGER REFERENCES salesWorkers(id) ON DELETE CASCADE, articleId INTEGER REFERENCES articles(id) ON DELETE CASCADE, price REAL NOT NULL);
  CREATE INDEX salesRatesByProject ON salesRates(projectId);
  CREATE TABLE salesTimes (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES salesProjects(id), workerId INTEGER NOT NULL REFERENCES salesWorkers(id), date TEXT NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440), articleId INTEGER REFERENCES articles(id), text TEXT, billable INTEGER NOT NULL DEFAULT 1, rate REAL,
    docId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX salesTimesByDate ON salesTimes(clientId, date);
  CREATE INDEX salesTimesByProject ON salesTimes(projectId, docId);
  CREATE INDEX salesTimesByDoc ON salesTimes(docId) WHERE docId IS NOT NULL;
  CREATE TABLE salesTimers (
    userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES salesProjects(id) ON DELETE CASCADE,
    workerId INTEGER NOT NULL REFERENCES salesWorkers(id) ON DELETE CASCADE, articleId INTEGER REFERENCES articles(id) ON DELETE SET NULL, text TEXT, startedAt TEXT NOT NULL);
  CREATE TABLE salesExpenses (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES salesProjects(id), workerId INTEGER REFERENCES salesWorkers(id), date TEXT NOT NULL,
    text TEXT NOT NULL, amount INTEGER NOT NULL, vatRate REAL NOT NULL DEFAULT 19, billable INTEGER NOT NULL DEFAULT 1, documentId INTEGER, docId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX salesExpensesByProject ON salesExpenses(projectId, docId);
  CREATE INDEX salesExpensesByDoc ON salesExpenses(docId) WHERE docId IS NOT NULL;`

/** Fixed price of a project with its payment plan. `orderId`: the order the invoices belong to; `lineId`: its position that a part invoice bills. */
export const projectPlanSchema = `
  ALTER TABLE salesProjects ADD COLUMN price INTEGER;
  ALTER TABLE salesProjects ADD COLUMN priceRate REAL;
  ALTER TABLE salesProjects ADD COLUMN orderId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL;
  CREATE UNIQUE INDEX salesProjectsByOrder ON salesProjects(orderId) WHERE orderId IS NOT NULL;
  CREATE TABLE salesInstalments (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), projectId INTEGER NOT NULL REFERENCES salesProjects(id) ON DELETE CASCADE, position INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('advance','part')), name TEXT NOT NULL, percent REAL, amount INTEGER, milestone INTEGER NOT NULL DEFAULT 0, due TEXT, reachedAt TEXT,
    lineId INTEGER REFERENCES salesLines(id) ON DELETE SET NULL, docId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL);
  CREATE INDEX salesInstalmentsByProject ON salesInstalments(projectId, position);
  CREATE INDEX salesInstalmentsByClient ON salesInstalments(clientId, due);`

/** Pieces and trips with the tax in the margin, see the module "margin". */
export const marginLinesSchema = `
  ALTER TABLE salesLines ADD COLUMN marginItemId INTEGER REFERENCES marginItems(id);
  ALTER TABLE salesLines ADD COLUMN marginTripId INTEGER REFERENCES marginTrips(id);`
