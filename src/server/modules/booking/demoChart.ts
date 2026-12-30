import { readChart } from '../../../core/ledger/chartTable.ts'
import type { Db } from '../../db.ts'
import { places } from '../ledger/accounts.ts'
import { standardChart } from '../ledger/chart.ts'
import { importChart } from '../ledger/ownCharts.ts'

/** Chart of an invented sports association with its own five-digit numbers; one account still waits for its function, one has a suggestion. */
const rows = `Konto;Bezeichnung;Wie Konto;Steuer;Art;BWA
02100;Sportgeräte;0690;;;
02200;Büroausstattung;0650;;;
10100;Hauptkasse;1600;;;
12100;Bank Vereinskonto;1800;;;
12200;Bank Turniere;1810;;;
14000;Forderungen aus Lieferungen und Leistungen;;;;
14060;Abziehbare Vorsteuer 19 %;;;;
14010;Abziehbare Vorsteuer 7 %;;;;
20000;Vereinsvermögen;2010;;;
30000;Darlehen Sportbund;3150;;;
33000;Verbindlichkeiten aus Lieferungen und Leistungen;;;;
38060;Umsatzsteuer 19 %;;;;
38010;Umsatzsteuer 7 %;;;;
40100;Beiträge der Mitgliedsvereine;4100;;;
41100;Eintritt Turniere;4300;;;
41200;Startgelder;4300;;;
42100;Verkauf Speisen und Getränke;4400;;;
42200;Werbung an der Bande;4400;;;
52100;Einkauf Speisen und Getränke;5200;;;
60100;Gehälter Geschäftsstelle;6020;;;
60200;Löhne Platzwart;6010;;;
61100;Gesetzliche soziale Aufwendungen;;;;
63100;Hallenmiete;6310;;;
63200;Reinigung Sporthalle;;;;
64100;Versicherungen;;;;
66100;Reisekosten Trainer;6660;;;
68000;Porto;;;;
68050;Telefon;;;;
68210;Fortbildung Übungsleiter;6821;;;
69100;Preise und Pokale;;;Aufwand;sonstige
69200;Schiedsrichter;;;;`

export const demoChart = (db: Db, userId: number | null): void => void importChart(db, 'Kontenplan Sportverband', 'skr04', readChart(rows.split('\n').map((r) => r.split(';')), standardChart('skr04'), places), userId)
