export const payrollSchema = [
  `CREATE TABLE employees (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number INTEGER NOT NULL,
     state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('draft','active')),
     firstName TEXT NOT NULL, lastName TEXT NOT NULL, email TEXT, start TEXT NOT NULL, "end" TEXT,
     userId INTEGER REFERENCES users(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, number));
   CREATE INDEX employeesByUser ON employees(userId) WHERE userId IS NOT NULL;
   CREATE TABLE employeeChanges (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     validFrom TEXT NOT NULL, patch TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX employeeChangesByEmployee ON employeeChanges(employeeId, validFrom, id);
   CREATE TABLE employeeDocuments (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     documentId INTEGER NOT NULL REFERENCES documents(id), folder TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0, expires TEXT);
   CREATE INDEX employeeDocumentsByEmployee ON employeeDocuments(employeeId);

   CREATE TABLE wageTypes (
     clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, data TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (clientId, nr));
   CREATE TABLE payRecurring (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     nr TEXT NOT NULL, quantity REAL, rate INTEGER, amount INTEGER, months TEXT, start TEXT NOT NULL, "end" TEXT, cost TEXT, text TEXT);
   CREATE INDEX payRecurringByEmployee ON payRecurring(employeeId);
   CREATE TABLE payPlans (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     kind TEXT NOT NULL, provider TEXT NOT NULL, contract TEXT, employee INTEGER NOT NULL DEFAULT 0, employer INTEGER NOT NULL DEFAULT 0,
     start TEXT NOT NULL, "end" TEXT, iban TEXT, bic TEXT);
   CREATE INDEX payPlansByEmployee ON payPlans(employeeId);
   CREATE TABLE payClaims (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     kind TEXT NOT NULL, creditor TEXT NOT NULL, reference TEXT, served TEXT NOT NULL, total INTEGER, monthly INTEGER, exempt INTEGER,
     dependants INTEGER NOT NULL DEFAULT 0, paidBefore INTEGER NOT NULL DEFAULT 0, start TEXT NOT NULL, "end" TEXT, iban TEXT, bic TEXT, notes TEXT);
   CREATE INDEX payClaimsByEmployee ON payClaims(employeeId);
   CREATE TABLE payLoans (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     text TEXT NOT NULL, amount INTEGER NOT NULL, rate INTEGER NOT NULL, paidBefore INTEGER NOT NULL DEFAULT 0, start TEXT NOT NULL);
   CREATE INDEX payLoansByEmployee ON payLoans(employeeId);
   CREATE TABLE payMovements (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     month TEXT NOT NULL, nr TEXT NOT NULL, quantity REAL, rate INTEGER, amount INTEGER, cost TEXT, text TEXT,
     source TEXT NOT NULL DEFAULT 'manual', ref TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payMovementsByMonth ON payMovements(clientId, month, employeeId);
   CREATE UNIQUE INDEX payMovementsByRef ON payMovements(clientId, ref) WHERE ref IS NOT NULL;
   CREATE TABLE payAbsences (
     id INTEGER PRIMARY KEY, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     kind TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, days REAL, note TEXT, data TEXT NOT NULL DEFAULT '{}',
     ref TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payAbsencesByEmployee ON payAbsences(employeeId, start);
   CREATE UNIQUE INDEX payAbsencesByRef ON payAbsences(clientId, ref) WHERE ref IS NOT NULL;

   CREATE TABLE payRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, no INTEGER NOT NULL DEFAULT 1,
     status TEXT NOT NULL CHECK (status IN ('approved','locked')), payDate TEXT NOT NULL,
     approvedAt TEXT NOT NULL, approvedBy INTEGER, lockedAt TEXT, lockedBy INTEGER, bookedAt TEXT, paidAt TEXT,
     UNIQUE (clientId, month, no));
   CREATE TABLE payslips (
     id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES payRuns(id) ON DELETE CASCADE, clientId INTEGER NOT NULL,
     employeeId INTEGER NOT NULL REFERENCES employees(id), month TEXT NOT NULL, payMonth TEXT NOT NULL,
     gross INTEGER NOT NULL, tax INTEGER NOT NULL, social INTEGER NOT NULL, net INTEGER NOT NULL, payout INTEGER NOT NULL, cost INTEGER NOT NULL,
     data TEXT NOT NULL, replaces INTEGER REFERENCES payslips(id), UNIQUE (runId, employeeId, month));
   CREATE INDEX payslipsByEmployee ON payslips(employeeId, month);
   CREATE INDEX payslipsByMonth ON payslips(clientId, payMonth);
   CREATE TABLE payRecalc (
     clientId INTEGER NOT NULL, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, month TEXT NOT NULL, reason TEXT NOT NULL,
     PRIMARY KEY (employeeId, month));

   CREATE TABLE payCarry (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, year INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (employeeId, year));

   CREATE TABLE payStatements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), insurer TEXT NOT NULL, month TEXT NOT NULL,
     estimated INTEGER NOT NULL DEFAULT 0, groups TEXT NOT NULL, total INTEGER NOT NULL, carried INTEGER NOT NULL DEFAULT 0,
     submittedAt TEXT, submittedBy INTEGER, ticket TEXT, createdAt TEXT NOT NULL, UNIQUE (clientId, insurer, month));
   CREATE TABLE payNotices (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     key TEXT NOT NULL, reason TEXT NOT NULL, start TEXT NOT NULL, due TEXT NOT NULL, data TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','submitted','replaced')), cancels INTEGER REFERENCES payNotices(id),
     submittedAt TEXT, submittedBy INTEGER, ticket TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX payNoticesByKey ON payNotices(employeeId, key);

   CREATE TRIGGER payslipsLocked BEFORE UPDATE OF data, gross, tax, social, net, payout, cost, month, payMonth, employeeId ON payslips
     WHEN (SELECT status FROM payRuns WHERE id = OLD.runId) = 'locked' BEGIN SELECT RAISE(ABORT, 'Diese Abrechnung ist festgeschrieben.'); END;
   CREATE TRIGGER payslipsLockedDelete BEFORE DELETE ON payslips
     WHEN (SELECT status FROM payRuns WHERE id = OLD.runId) = 'locked' BEGIN SELECT RAISE(ABORT, 'Diese Abrechnung ist festgeschrieben.'); END;
   CREATE TRIGGER payRunsLocked BEFORE UPDATE OF status, month, no ON payRuns WHEN OLD.status = 'locked'
     BEGIN SELECT RAISE(ABORT, 'Diese Abrechnung ist festgeschrieben.'); END;
   CREATE TRIGGER payRunsLockedDelete BEFORE DELETE ON payRuns WHEN OLD.status = 'locked'
     BEGIN SELECT RAISE(ABORT, 'Diese Abrechnung ist festgeschrieben.'); END;`,
  // What the client paid without the payment list, by the references of payments.ts.
  `CREATE TABLE payPaid (
     clientId INTEGER NOT NULL REFERENCES clients(id), ref TEXT NOT NULL, date TEXT NOT NULL, userId INTEGER, PRIMARY KEY (clientId, ref)) WITHOUT ROWID;`,
  // Funds of the building trades: start values of the holiday accounts, and the months reported.
  `CREATE TABLE payHolidayCarry (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, year INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (employeeId, year)) WITHOUT ROWID;
   CREATE TABLE payFundReports (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, submittedAt TEXT NOT NULL, submittedBy INTEGER, ticket TEXT, PRIMARY KEY (clientId, month)) WITHOUT ROWID;`,
  // Short-time work: what the Agentur für Arbeit approved, and the claims of each month.
  `CREATE TABLE payShortTime (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('normal','seasonal')),
     department TEXT, companyNumber TEXT NOT NULL, kugNumber TEXT, caseNumber TEXT, agency TEXT, council INTEGER NOT NULL DEFAULT 0,
     start TEXT NOT NULL, "end" TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payShortTimeByClient ON payShortTime(clientId, start);
   CREATE TABLE payShortTimeClaims (
     id INTEGER PRIMARY KEY, caseId INTEGER NOT NULL REFERENCES payShortTime(id), clientId INTEGER NOT NULL, month TEXT NOT NULL,
     state TEXT NOT NULL CHECK (state IN ('submitted','paid')), amount INTEGER NOT NULL, corrected INTEGER NOT NULL DEFAULT 0,
     submittedAt TEXT NOT NULL, submittedBy INTEGER, paidAt TEXT, paidAmount INTEGER, UNIQUE (caseId, month));`,
  // Pay tables of a client, and the yearly pool of the Leistungsentgelt.
  `CREATE TABLE payTariffs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), data TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payTariffsByClient ON payTariffs(clientId);
   CREATE TABLE payBonusPools (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (clientId, year)) WITHOUT ROWID;`,
  // Notices of the payer of company pensions to the health insurers (§ 202 SGB V).
  `CREATE TABLE payPensionNotices (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     key TEXT NOT NULL, reason TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','submitted','replaced')), cancels INTEGER REFERENCES payPensionNotices(id),
     submittedAt TEXT, submittedBy INTEGER, ticket TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX payPensionNoticesByEmployee ON payPensionNotices(employeeId, key);`,
  // Several jobs: what the health insurer reported back for a month (§ 26 Abs. 4 SGB IV).
  `CREATE TABLE payInsurerAnswers (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, month TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (employeeId, month)) WITHOUT ROWID;`,
  // Certificates for insurers and offices in single cases; `sheet` keeps what was submitted.
  `CREATE TABLE payRequests (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', sheet TEXT,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','submitted')), submittedAt TEXT, submittedBy INTEGER, ticket TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payRequestsByClient ON payRequests(clientId, employeeId);`,
  // Answer to a garnishment within two weeks (§ 840 ZPO); `documentId`: the letter as it was sent.
  `CREATE TABLE payDebtorStatements (
     claimId INTEGER PRIMARY KEY REFERENCES payClaims(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','sent','waived')),
     data TEXT NOT NULL DEFAULT '{}', sentAt TEXT, sentBy INTEGER, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL);`,
  // Yearly notice on disabled employees (§ 163 SGB IX): proofs of a person, and figures of months without payroll.
  `CREATE TABLE payDisabilityProofs (
     employeeId INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, data TEXT NOT NULL);
   CREATE TABLE payDisabilityYears (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}', submittedAt TEXT, submittedBy INTEGER, ticket TEXT, PRIMARY KEY (clientId, year)) WITHOUT ROWID;`,
  // Verdiensterhebung of the statistical offices: what the business answers for a month.
  `CREATE TABLE paySurveyMonths (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', submittedAt TEXT, submittedBy INTEGER, PRIMARY KEY (clientId, month)) WITHOUT ROWID;`,
  // Payments of a municipality wait at its cash office; `reference` is the Kassenzeichen of their items there.
  `CREATE TABLE payCashLines (
     clientId INTEGER NOT NULL REFERENCES clients(id), ref TEXT NOT NULL, reference TEXT NOT NULL, name TEXT NOT NULL, iban TEXT NOT NULL, amount INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (clientId, ref)) WITHOUT ROWID;`,
  // Files with records for the social security bodies; the number counts up for each sender, procedure and receiver.
  `CREATE TABLE payFiles (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), sender TEXT NOT NULL, procedure TEXT NOT NULL, receiver TEXT NOT NULL, number INTEGER NOT NULL,
     content TEXT NOT NULL, text TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX payFilesByClient ON payFiles(clientId, id);
   CREATE INDEX payFilesByNumber ON payFiles(sender, procedure, receiver, number);
   CREATE TABLE payClaimNotes (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, month TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (employeeId, month, kind)) WITHOUT ROWID;`,
  // A credit can be paid out in several months: the month belongs to the key.
  `UPDATE payMovements SET ref = ref || ':' || month WHERE (ref LIKE 'credit:%' OR ref LIKE 'retirement:%') AND ref NOT LIKE '%:%:%';`,
  // What a claim for Kurzarbeitergeld said about each person: a corrected claim marks who has changed.
  'ALTER TABLE payShortTimeClaims ADD COLUMN list TEXT;',
  // Answers of the insurers and offices, read from their files; `key` keeps a file from coming in twice, `reference` is the id of our record.
  `CREATE TABLE payAnswers (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, kind TEXT NOT NULL, employeeId INTEGER REFERENCES employees(id) ON DELETE CASCADE,
     reference TEXT, data TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','taken','noted')), createdAt TEXT NOT NULL, createdBy INTEGER, doneAt TEXT, doneBy INTEGER, UNIQUE (clientId, key));
   CREATE INDEX payAnswersByReference ON payAnswers(clientId, reference);`,
  // The way to the communication servers of the insurers and the pension insurance. A key without a certificate is a request on its way to the trust centre; without a client it is the firm's own.
  `ALTER TABLE payFiles ADD COLUMN month TEXT;
   CREATE TABLE svKeys (
     id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), number TEXT NOT NULL, firm TEXT NOT NULL, person TEXT NOT NULL, key TEXT NOT NULL, request TEXT NOT NULL,
     certificate TEXT, validFrom TEXT, validTo TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX svKeysOpen ON svKeys(number, COALESCE(clientId, 0)) WHERE certificate IS NULL;
   CREATE TABLE svSendings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fileId INTEGER NOT NULL REFERENCES payFiles(id), test INTEGER NOT NULL, server TEXT NOT NULL, name TEXT NOT NULL, request TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending','accepted','refused')), trackingId TEXT, text TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX svSendingsOnce ON svSendings(fileId) WHERE test = 0 AND state <> 'refused';
   CREATE INDEX svSendingsByClient ON svSendings(clientId, id);
   CREATE TABLE svInbox (
     id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), number TEXT NOT NULL, trackingId TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL, receiver TEXT NOT NULL, test INTEGER NOT NULL, code TEXT, text TEXT,
     data BLOB, unread INTEGER NOT NULL DEFAULT 0, fetchedAt TEXT NOT NULL, fetchedBy INTEGER, acknowledgedAt TEXT, UNIQUE (number, trackingId, name, hash));`,
  // What went out, one copy of every record at the moment of sending: marks, refusals, corrections and cancellations work from it. `freedAt`: since then it may go out again.
  // And the clients an administrator lets use the certificate of the firm, with the numbers this holds for.
  `CREATE TABLE svSent (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), sendingId INTEGER NOT NULL REFERENCES svSendings(id), employeeId INTEGER REFERENCES employees(id) ON DELETE SET NULL,
     record TEXT NOT NULL, who TEXT NOT NULL, title TEXT NOT NULL, about TEXT, content TEXT, freedAt TEXT);
   CREATE INDEX svSentByRecord ON svSent(clientId, record);
   CREATE INDEX svSentBySending ON svSent(sendingId);
   CREATE TABLE svReleases (
     clientId INTEGER PRIMARY KEY REFERENCES clients(id), sender TEXT NOT NULL, company TEXT NOT NULL, payer TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   ALTER TABLE payShortTimeClaims ADD COLUMN ticket TEXT;
   UPDATE svInbox SET data = NULL WHERE unread = 0;`,
  // What a sick note is for: after an accident at work or a cure somebody else pays.
  'ALTER TABLE payAbsences ADD COLUMN cause TEXT;',
  // Notices: `record` is what the master data said when it went out, `source` stands for the data it was worked out from ('' for those of earlier versions), `review` for what the program reports today although they have not changed.
  `ALTER TABLE payNotices ADD COLUMN record TEXT;
   ALTER TABLE payNotices ADD COLUMN source TEXT;
   ALTER TABLE payNotices ADD COLUMN review TEXT;
   UPDATE payNotices SET source = '' WHERE state = 'submitted';`,
  // Lohnnachweis: query and proof of a year for one Unternehmensnummer, kept with every name as they went out (Beitragsabrechnung). `key`: its name in the files. `answer`: classes and way of charging from the carrier. `change`: what a proof that is out would say today ('' = nothing any more); it waits for the user.
  `CREATE TABLE payAccidentProofs (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('query','proof')), year INTEGER NOT NULL, key TEXT NOT NULL, office TEXT NOT NULL, firm TEXT NOT NULL,
     due TEXT NOT NULL, data TEXT NOT NULL, answer TEXT, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','submitted','replaced')), cancels INTEGER REFERENCES payAccidentProofs(id),
     change TEXT, submittedAt TEXT, submittedBy INTEGER, ticket TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX payAccidentProofsByClient ON payAccidentProofs(clientId, year);`,
  // What a wage type was before: closed months keep it. [{until: "2026-06", data}], an empty data stands for the standard one.
  'ALTER TABLE wageTypes ADD COLUMN history TEXT;',
  // Sick notes with the same value are for the same illness: they share the six weeks of pay.
  'ALTER TABLE payAbsences ADD COLUMN sameRef TEXT;',
  // What the user says about a refund claim belongs to one illness, not to the month: `start` is its first day, empty for those of earlier versions.
  `CREATE TABLE payClaimNotesNew (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, month TEXT NOT NULL, kind TEXT NOT NULL, start TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, PRIMARY KEY (employeeId, month, kind, start)) WITHOUT ROWID;
   INSERT INTO payClaimNotesNew (employeeId, clientId, month, kind, data) SELECT employeeId, clientId, month, kind, data FROM payClaimNotes;
   DROP TABLE payClaimNotes;
   ALTER TABLE payClaimNotesNew RENAME TO payClaimNotes;`,
  // Refund claims that were handed in, as they were then. `record`: id in the file, empty when somebody has typed it into the SV-Meldeportal. `kept`: the difference the user has seen and leaves ('' = the claim is not due any more).
  `CREATE TABLE payLevyClaims (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, month TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('sick','ban','maternity')), start TEXT NOT NULL,
     data TEXT NOT NULL, record TEXT, state TEXT NOT NULL CHECK (state IN ('submitted','cancelling','cancelled')), submittedAt TEXT NOT NULL, submittedBy INTEGER, ticket TEXT, cancelledAt TEXT, cancelTicket TEXT, kept TEXT);
   CREATE INDEX payLevyClaimsByClient ON payLevyClaims(clientId, month);`,
  // Last day with pay in sickness as the employer has entered it; empty: six weeks by law.
  'ALTER TABLE payAbsences ADD COLUMN paidUntil TEXT;',
  // Certificates: a cancellation is a request of its own (`cancels` the first one, `cause` the reason the office asks for), a new application after it belongs to the same case (`follows`).
  `ALTER TABLE payRequests ADD COLUMN cancels INTEGER REFERENCES payRequests(id) ON DELETE CASCADE;
   ALTER TABLE payRequests ADD COLUMN cause TEXT;
   ALTER TABLE payRequests ADD COLUMN follows INTEGER REFERENCES payRequests(id) ON DELETE SET NULL;`,
  // Lump sums of a pension: the day of the payment, which the insurer is told. Empty: the pay day of the month.
  'ALTER TABLE payMovements ADD COLUMN paidOn TEXT;',
  // A first day moved to an earlier one stood before the record it belongs to: the record begins with the job.
  `UPDATE employeeChanges SET validFrom = (SELECT MIN(f.validFrom) FROM employeeChanges f WHERE f.employeeId = employeeChanges.employeeId)
     WHERE validFrom = (SELECT f.validFrom FROM employeeChanges f WHERE f.employeeId = employeeChanges.employeeId ORDER BY f.id LIMIT 1);`,
  // Entgeltumwandlung taken from one-time pay instead of the monthly pay.
  'ALTER TABLE payPlans ADD COLUMN fromOnce INTEGER NOT NULL DEFAULT 0;',
  // Certificates that are out: the changes since that the user has seen and leaves as they are.
  'ALTER TABLE payRequests ADD COLUMN kept TEXT;',
  // The employee has given up the tax-free amount of a pension contract for the Riester allowance.
  'ALTER TABLE payPlans ADD COLUMN taxed INTEGER NOT NULL DEFAULT 0;',
  // A release holds for every number that can stand in a report; NULL: from the time when it knew two of them.
  'ALTER TABLE svReleases ADD COLUMN numbers TEXT;',
  // Papers of an answer (base64, a JSON list) lie beside it; in the answer an empty text stands for each. What is settled needs none. The result of an audit is for those who see wages, not taxes.
  `ALTER TABLE payAnswers ADD COLUMN papers TEXT;
   UPDATE payAnswers SET papers = json_extract(data, '$.papers') WHERE json_valid(data) AND state = 'open' AND kind IN ('a1','clearance') AND json_array_length(data, '$.papers') > 0;
   UPDATE payAnswers SET papers = json_array(json_extract(data, '$.paper')) WHERE json_valid(data) AND state = 'open' AND kind = 'audit' AND json_extract(data, '$.paper') IS NOT NULL;
   UPDATE payAnswers SET data = json_set(data, '$.papers', json(CASE WHEN papers IS NULL THEN '[]' ELSE (SELECT json_group_array('') FROM json_each(papers)) END)) WHERE json_valid(data) AND kind IN ('a1','clearance');
   UPDATE payAnswers SET data = json_set(data, '$.paper', CASE WHEN papers IS NULL THEN NULL ELSE '' END) WHERE json_valid(data) AND kind = 'audit';
   UPDATE documents SET kind = 'payroll' WHERE source = 'sv' AND kind = 'assessment' AND finalAt IS NULL;`,
  // Benefits taxed at 30 percent have two wage types now: what comes every month is regular pay (§ 23a Abs. 1 Satz 2 Nr. 3 SGB IV). A client's own version of the old one keeps its rules.
  `UPDATE payRecurring SET nr = '3071' WHERE nr = '3070' AND months IS NULL AND NOT EXISTS (SELECT 1 FROM wageTypes w WHERE w.clientId = payRecurring.clientId AND w.nr = '3070' AND w.data <> '');`,
  // On Linux version 0.3.0 wrote the list of papers as a text.
  `UPDATE payAnswers SET data = json_set(data, '$.papers', json(json_extract(data, '$.papers'))) WHERE json_valid(data) AND kind IN ('a1','clearance') AND json_type(data, '$.papers') = 'text' AND json_valid(json_extract(data, '$.papers'));`,
  // Several pension funds of the public service for one client: the one there was becomes the first, with its numbers for the yearly notice.
  `UPDATE clients SET settings = json_set(settings, '$.payroll.publicPay', json_object('yearly', json(COALESCE(settings -> '$.payroll.publicPay.yearly', 'true')), 'care', json(COALESCE(settings -> '$.payroll.publicPay.care', 'false')), 'funds', json_array(json_object(
       'id', 'k1', 'kind', settings ->> '$.payroll.publicPay.fund', 'name', COALESCE(settings ->> '$.payroll.publicPay.fundName', ''), 'member', COALESCE(settings ->> '$.payroll.publicPay.fundMember', ''), 'iban', COALESCE(settings ->> '$.payroll.publicPay.fundIban', ''), 'from', NULL, 'until', NULL,
       'rates', json(COALESCE(settings -> '$.payroll.publicPay.rates', '[]')), 'flatMonth', COALESCE(settings ->> '$.payroll.publicPay.flatMonth', 8948)))))
     WHERE json_valid(settings) AND settings ->> '$.payroll.publicPay.fund' IN ('vbl-west','vbl-ost','own');
   UPDATE clients SET settings = json_set(settings, '$.payroll.publicPay', json_object('yearly', json(COALESCE(settings -> '$.payroll.publicPay.yearly', 'true')), 'care', json(COALESCE(settings -> '$.payroll.publicPay.care', 'false')), 'funds', json_array()))
     WHERE json_valid(settings) AND json_type(settings, '$.payroll.publicPay') = 'object' AND json_type(settings, '$.payroll.publicPay.funds') IS NULL;
   UPDATE clients SET settings = json_set(settings, '$."payroll.fundNotice"', json_object('k1', json(settings -> '$."payroll.fundNotice"')))
     WHERE json_valid(settings) AND json_type(settings, '$."payroll.fundNotice".admission') = 'text';`,
  // Short-time work in a transfer company is a third kind, with the conditions of § 111 SGB III.
  `CREATE TABLE payShortTimeNew (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('normal','seasonal','transfer')),
     department TEXT, companyNumber TEXT NOT NULL, kugNumber TEXT, caseNumber TEXT, agency TEXT, council INTEGER NOT NULL DEFAULT 0,
     start TEXT NOT NULL, "end" TEXT, note TEXT, conditions TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   INSERT INTO payShortTimeNew (id, clientId, kind, department, companyNumber, kugNumber, caseNumber, agency, council, start, "end", note, createdAt, createdBy)
     SELECT id, clientId, kind, department, companyNumber, kugNumber, caseNumber, agency, council, start, "end", note, createdAt, createdBy FROM payShortTime;
   CREATE TABLE payShortTimeClaimsNew (
     id INTEGER PRIMARY KEY, caseId INTEGER NOT NULL REFERENCES payShortTimeNew(id), clientId INTEGER NOT NULL, month TEXT NOT NULL,
     state TEXT NOT NULL CHECK (state IN ('submitted','paid')), amount INTEGER NOT NULL, corrected INTEGER NOT NULL DEFAULT 0,
     submittedAt TEXT NOT NULL, submittedBy INTEGER, paidAt TEXT, paidAmount INTEGER, list TEXT, ticket TEXT, UNIQUE (caseId, month));
   INSERT INTO payShortTimeClaimsNew (id, caseId, clientId, month, state, amount, corrected, submittedAt, submittedBy, paidAt, paidAmount, list, ticket)
     SELECT id, caseId, clientId, month, state, amount, corrected, submittedAt, submittedBy, paidAt, paidAmount, list, ticket FROM payShortTimeClaims;
   DROP TABLE payShortTimeClaims;
   DROP TABLE payShortTime;
   ALTER TABLE payShortTimeNew RENAME TO payShortTime;
   ALTER TABLE payShortTimeClaimsNew RENAME TO payShortTimeClaims;
   CREATE INDEX payShortTimeByClient ON payShortTime(clientId, start);`,
  // Jobs of less than a week: the first and the last day the hours and the pay of a movement are for.
  `ALTER TABLE payMovements ADD COLUMN day TEXT;
   ALTER TABLE payMovements ADD COLUMN until TEXT;`,
  // Versions 0.3.0 and 0.3.1 wrote the end of the insolvency levy into the settings, where it outlived the event and moved with later changes. The event itself ends it now (§ 358 SGB III), so the values since the last ones with the levy get it back. An event that was taken out again stands in the log; it counts only where the levy was on before.
  `UPDATE clients SET settings = json_set(settings, '$.payroll.insolvency', json('true'), '$.payroll.before', json((
       SELECT json_group_array(json(CASE WHEN b.value ->> '$.until' > COALESCE((SELECT MAX(l.value ->> '$.until') FROM json_each(clients.settings, '$.payroll.before') l WHERE l.value ->> '$.values.insolvency' = 1), '')
         THEN json_set(b.value, '$.values.insolvency', json('true')) ELSE b.value END))
       FROM json_each(clients.settings, '$.payroll.before') b)))
     WHERE json_valid(settings) AND legalForm <> 'kommune' AND settings ->> '$.payroll.insolvency' = 0
       AND (EXISTS (SELECT 1 FROM json_each(clients.settings, '$.payroll.events') e WHERE e.value ->> '$.kind' = 'insolvency')
         OR (EXISTS (SELECT 1 FROM auditLog a WHERE a.clientId = clients.id AND a.entity = 'payrollEvent' AND a.entityId = 'insolvency')
           AND EXISTS (SELECT 1 FROM json_each(clients.settings, '$.payroll.before') b WHERE b.value ->> '$.values.insolvency' = 1)));`,
]
