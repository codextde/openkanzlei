import { appointmentSchema } from './appointments.ts'

export const portalSchema = [
  `CREATE TABLE notices (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, clientId INTEGER REFERENCES clients(id),
     title TEXT NOT NULL, text TEXT, href TEXT, createdAt TEXT NOT NULL, readAt TEXT, mailedAt TEXT);
   CREATE INDEX noticesByUser ON notices(userId, readAt, id);

   CREATE TABLE approvals (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), ref TEXT NOT NULL, area TEXT NOT NULL,
     title TEXT NOT NULL, message TEXT, documentId INTEGER REFERENCES documents(id), sha TEXT, due TEXT, needed INTEGER NOT NULL DEFAULT 1,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected','withdrawn')),
     requestedBy INTEGER, requestedAt TEXT NOT NULL, remindedAt TEXT, proofId INTEGER REFERENCES documents(id));
   CREATE INDEX approvalsByRef ON approvals(ref, id);
   CREATE INDEX approvalsByClient ON approvals(clientId, status);
   CREATE UNIQUE INDEX approvalsOpen ON approvals(ref) WHERE status = 'open';
   CREATE TRIGGER approvalsFixed BEFORE UPDATE OF clientId, ref, title, message, documentId, sha, needed, requestedAt ON approvals
     BEGIN SELECT RAISE(ABORT, 'Eine Freigabe-Anfrage ändert sich nicht mehr. Bitte neu anfordern.'); END;
   CREATE TRIGGER approvalsAnswered BEFORE UPDATE OF status ON approvals WHEN OLD.status <> 'open'
     BEGIN SELECT RAISE(ABORT, 'Über diese Freigabe ist schon entschieden.'); END;

   CREATE TABLE approvalAnswers (
     id INTEGER PRIMARY KEY, approvalId INTEGER NOT NULL REFERENCES approvals(id), clientId INTEGER NOT NULL REFERENCES clients(id),
     userId INTEGER, name TEXT NOT NULL, email TEXT NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')), comment TEXT,
     method TEXT NOT NULL CHECK (method IN ('password','totp','paper')), at TEXT NOT NULL, sha TEXT, hash TEXT NOT NULL);
   CREATE INDEX approvalAnswersByApproval ON approvalAnswers(approvalId);
   CREATE INDEX approvalAnswersByClient ON approvalAnswers(clientId, id);
   CREATE TRIGGER approvalAnswersNoUpdate BEFORE UPDATE ON approvalAnswers BEGIN SELECT RAISE(ABORT, 'Der Nachweis ist festgeschrieben.'); END;
   CREATE TRIGGER approvalAnswersNoDelete BEFORE DELETE ON approvalAnswers BEGIN SELECT RAISE(ABORT, 'Der Nachweis ist festgeschrieben.'); END;

   CREATE TABLE portalThreads (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), area TEXT NOT NULL DEFAULT 'stammdaten', subject TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), assignedTo INTEGER REFERENCES users(id),
     createdAt TEXT NOT NULL, createdBy INTEGER, lastAt TEXT NOT NULL, lastFrom TEXT NOT NULL DEFAULT 'firm');
   CREATE INDEX portalThreadsByClient ON portalThreads(clientId, lastAt);
   CREATE TABLE portalMessages (
     id INTEGER PRIMARY KEY, threadId INTEGER NOT NULL REFERENCES portalThreads(id), clientId INTEGER NOT NULL REFERENCES clients(id),
     userId INTEGER REFERENCES users(id), side TEXT NOT NULL CHECK (side IN ('firm','client')), internal INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX portalMessagesByThread ON portalMessages(threadId, id);
   CREATE TABLE portalAttachments (messageId INTEGER NOT NULL REFERENCES portalMessages(id), documentId INTEGER NOT NULL REFERENCES documents(id), PRIMARY KEY (messageId, documentId));
   CREATE TABLE portalReads (threadId INTEGER NOT NULL REFERENCES portalThreads(id), userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, messageId INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (threadId, userId));

   CREATE TABLE portalRequests (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), area TEXT NOT NULL DEFAULT 'belege',
     kind TEXT NOT NULL CHECK (kind IN ('question','document')), title TEXT NOT NULL, text TEXT, ref TEXT, due TEXT,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','done','withdrawn')),
     answer TEXT, answeredBy INTEGER, answeredAt TEXT, createdBy INTEGER, createdAt TEXT NOT NULL, remindedAt TEXT);
   CREATE INDEX portalRequestsByClient ON portalRequests(clientId, status);
   CREATE UNIQUE INDEX portalRequestsByRef ON portalRequests(ref) WHERE ref IS NOT NULL AND status = 'open';
   CREATE TABLE portalRequestFiles (requestId INTEGER NOT NULL REFERENCES portalRequests(id), documentId INTEGER NOT NULL REFERENCES documents(id), PRIMARY KEY (requestId, documentId));

   CREATE TABLE portalShares (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), documentId INTEGER NOT NULL UNIQUE REFERENCES documents(id),
     area TEXT NOT NULL DEFAULT 'belege', folder TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('firm','client')),
     note TEXT, createdBy INTEGER, createdAt TEXT NOT NULL, seenAt TEXT, seenBy INTEGER);
   CREATE INDEX portalSharesByClient ON portalShares(clientId, folder);`,
  appointmentSchema,
]
