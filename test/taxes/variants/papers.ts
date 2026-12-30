import type { Variant } from './assessments.ts'

/** Certificates. `values`: group, field and amount in euros. */
const v = (name: string, kind: string, issuer: string, values: Record<string, number>, text: string): Variant => ({ name, truth: { kind, issuer, values }, text })
const person = `Identifikationsnummer  65929970489
Vorname  Eva
Name  Muster`

export const papers: Variant[] = [
  v('Lohn', 'wage', 'Beispiel Technik GmbH', { 'job.gross': 50000, 'job.wageTax': 8900, 'job.church': 712 }, `Veranlagungszeitraum: 2025
Lohnsteuerbescheinigung
Arbeitnehmer
${person}
Arbeitgeber
Name des Arbeitgebers  Beispiel Technik GmbH
Arbeitslohn
Bruttoarbeitslohn  50.000,00
Einbehaltene Lohnsteuer  8.900,00
Einbehaltene Kirchensteuer des Arbeitnehmers  712,00`),
  v('Lohn mit Versicherung', 'wage', 'Muster & Sohn OHG', { 'job.gross': 36000, 'job.wageTax': 4200, 'job.pensionEmployer': 3348, 'job.pensionOwn': 3348, 'job.health': 3078, 'job.care': 648, 'job.unemployment': 468 }, `Lohnsteuerbescheinigung für 2025
Arbeitnehmer
${person}
Arbeitgeber
Name  Muster & Sohn OHG
Bruttoarbeitslohn  36.000,00
Einbehaltene Lohnsteuer  4.200,00
Arbeitgeberanteil zur gesetzlichen Rentenversicherung  3.348,00
Arbeitnehmeranteil zur gesetzlichen Rentenversicherung  3.348,00
Arbeitnehmerbeiträge zur gesetzlichen Krankenversicherung  3.078,00
Arbeitnehmerbeiträge zur sozialen Pflegeversicherung  648,00
Arbeitnehmerbeiträge zur Arbeitslosenversicherung  468,00`),
  v('gedruckte Bescheinigung', 'wage', 'Beispiel Bau AG', { 'job.gross': 41200, 'job.wageTax': 5100, 'job.soli': 12.5 }, `Ausdruck der elektronischen Lohnsteuerbescheinigung für 2025
Anschrift und Steuernummer des Arbeitgebers:
Beispiel Bau AG
Identifikationsnummer:  65929970489
3. Bruttoarbeitslohn einschl. Sachbezüge ohne 9. und 10.  41.200,00
4. Einbehaltene Lohnsteuer von 3.  5.100,00
5. Einbehaltener Solidaritätszuschlag von 3.  12,50`),
  v('Euro und Cent getrennt', 'wage', 'Beispiel Bau AG', { 'job.gross': 41200, 'job.wageTax': 5100.75 }, `Ausdruck der elektronischen Lohnsteuerbescheinigung für 2025
Anschrift und Steuernummer des Arbeitgebers:
Beispiel Bau AG
Identifikationsnummer:  65929970489
3. Bruttoarbeitslohn einschl. Sachbezüge ohne 9. und 10.  41.200  00
4. Einbehaltene Lohnsteuer von 3.  5.100  75`),
  v('Krankenversicherung', 'health', 'Beispiel Kranken AG', { 'insurance.health': 3200, 'insurance.care': 420 }, `Veranlagungszeitraum 2025
Kranken- und Pflegeversicherung
Versicherungsnehmer
${person}
Versicherer
Name  Beispiel Kranken AG
Beiträge zur Krankenversicherung (Basisabsicherung)  3.200,00
Beiträge zur Pflege-Pflichtversicherung  420,00`),
  v('Krankenversicherung mit Erstattung', 'health', 'Musterkasse', { 'insurance.health': 2750, 'insurance.care': 510 }, `Kalenderjahr: 2025
Krankenversicherung
Versicherungsnehmer
${person}
Krankenkasse  Musterkasse
Beiträge zur Krankenversicherung  2.900,00 EUR
Beitragsrückerstattung  150,00 EUR
Beiträge zur Pflegeversicherung  510,00 EUR`),
  v('Krankenversicherung mit Wahlleistung', 'health', 'Beispiel Kranken AG', { 'insurance.health': 4100, 'insurance.care': 380, 'insurance.extra': 960 }, `Veranlagungszeitraum 2025
Kranken- und Pflegeversicherung
Versicherungsnehmer
${person}
Versicherer
Name  Beispiel Kranken AG
Beiträge zur Krankenversicherung (Basisabsicherung)  4.100,00
Beiträge zur Pflege-Pflichtversicherung  380,00
Beiträge für Wahlleistungen  960,00`),
  v('Rente', 'pension', 'Rentenkasse Musterland', { 'pension.amount': 14400, 'insurance.health': 1100 }, `Veranlagungszeitraum 2025
Rentenbezugsmitteilung
Leistungsempfänger
${person}
Mitteilungspflichtige Stelle
Name  Rentenkasse Musterland
Rentenbetrag  14.400,00
Beiträge zur Krankenversicherung  1.100,00`),
  v('Rente mit Anpassung', 'pension', 'Rentenkasse Musterland', { 'pension.amount': 18120, 'pension.adjusted': 2010.6, 'insurance.health': 1450, 'insurance.care': 610 }, `Veranlagungszeitraum 2025
Rentenbezugsmitteilung
Leistungsempfänger
${person}
Mitteilungspflichtige Stelle
Name  Rentenkasse Musterland
Rentenbetrag  18.120,00
Anpassungsbetrag  2.010,60
Beiträge zur Krankenversicherung  1.450,00
Beiträge zur Pflegeversicherung  610,00`),
  v('Rente mit Zuschuss', 'pension', 'Rentenkasse Musterland', { 'pension.amount': 9600, 'insurance.health': 640 }, `Veranlagungszeitraum 2025
Rentenbezugsmitteilung
Leistungsempfänger
${person}
Mitteilungspflichtige Stelle
Name  Rentenkasse Musterland
Rentenbetrag  9.600,00
Beiträge zur Krankenversicherung  740,00
Zuschuss zur Krankenversicherung  100,00`),
  v('Basisrente', 'basic', 'Beispiel Leben AG', { 'insurance.basic': 2400 }, `Beitragsjahr: 2025
Basisrente
Versicherungsnehmer
${person}
Anbieter
Name  Beispiel Leben AG
Beiträge zur Basisrente  2.400,00`),
  v('Riester', 'riester', 'Beispiel Bank', { 'riester.contribution': 1925, 'riester.allowance': 175 }, `Beitragsjahr: 2025
Riester-Vertrag
Vertragsinhaber
${person}
Anbieter
Name  Beispiel Bank
Beiträge zum Altersvorsorgevertrag  1.925,00
Zulage  175,00`),
  v('Elterngeld', 'replacement', 'Elterngeldstelle Musterstadt', { 'replacement.parental': 8400 }, `Leistungsjahr: 2025
Elterngeld
Leistungsempfänger
${person}
Leistungsträger
Name  Elterngeldstelle Musterstadt
Höhe der Leistung  8.400,00`),
  v('Arbeitslosengeld', 'replacement', 'Agentur Musterstadt', { 'replacement.unemployment': 5210.4 }, `Leistungsjahr: 2025
Arbeitslosengeld
Leistungsempfänger
${person}
Leistungsträger
Name  Agentur Musterstadt
Höhe der Leistung  5.210,40`),
  v('Krankengeld', 'replacement', 'Musterkasse', { 'replacement.sick': 2380 }, `Leistungsjahr: 2025
Krankengeld
Leistungsempfänger
${person}
Krankenkasse  Musterkasse
Höhe der Leistung  2.380,00`),
  v('freigestellte Kapitalerträge', 'capital', 'Beispiel Bank', { 'bank.allowance': 640.25 }, `Meldejahr: 2025
Freigestellte Kapitalerträge
Gläubiger
${person}
Kreditinstitut
Name  Beispiel Bank
Freigestellte Zinsen und Dividenden  640,25`),
  v('gezeichnete Tabelle', 'wage', 'Beispiel Technik GmbH', { 'job.gross': 50000, 'job.wageTax': 8900 }, `Lohnsteuerbescheinigung für 2025
Arbeitnehmer
${person}
Arbeitgeber
Name  Beispiel Technik GmbH
| Bruttoarbeitslohn | 50.000,00 |
| Einbehaltene Lohnsteuer | 8.900,00 |`),
  v('Pension eines früheren Arbeitgebers', 'wage', 'Land Musterland', { 'civil.amount': 31000, 'civil.wageTax': 3900 }, `Lohnsteuerbescheinigung für 2025
Arbeitnehmer
${person}
Arbeitgeber
Name  Land Musterland
Bruttoarbeitslohn  31.000,00
Darin enthaltene Versorgungsbezüge  31.000,00
Einbehaltene Lohnsteuer  3.900,00`),
  v('Kurzarbeit', 'wage', 'Beispiel Technik GmbH', { 'job.gross': 28000, 'job.wageTax': 2400, 'job.benefits': 3150 }, `Lohnsteuerbescheinigung für 2025
Arbeitnehmer
${person}
Arbeitgeber
Name  Beispiel Technik GmbH
Bruttoarbeitslohn  28.000,00
Einbehaltene Lohnsteuer  2.400,00
Kurzarbeitergeld, Zuschuss zum Mutterschaftsgeld und andere Leistungen  3.150,00`),
  v('mit Eurozeichen', 'health', 'Musterkasse', { 'insurance.health': 1899.6, 'insurance.care': 402.36 }, `Kalenderjahr: 2025
Krankenversicherung
Versicherungsnehmer
${person}
Krankenkasse  Musterkasse
Beiträge zur Krankenversicherung  1.899,60 €
Beiträge zur Pflegeversicherung  402,36 €`),
]
