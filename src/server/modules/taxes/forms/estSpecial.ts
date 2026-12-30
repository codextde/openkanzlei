import { type Group, money, number, select, text, toggle, type Values } from './types.ts'

const filled = (...fields: string[]) => (v: Values) => fields.some((f) => Boolean(v[f]))
const earlier = filled('before', 'received')

/** Annex 34a: one entry for each business or share in a partnership. */
export const retained: Group = {
  id: 'retained', title: 'Nicht entnommene Gewinne', perPerson: true, list: 'Betrieb mit Antrag nach § 34a EStG', name: 'name', form: '34a', hint: 'Auf Antrag 28,25 % statt des persönlichen Steuersatzes; bei späterer Entnahme kommen 25 % dazu. Nur mit Bilanz. Betriebe in der Land- und Forstwirtschaft teilen Gewinn, Entnahmen und Einlagen auf die Kalenderjahre auf.',
  fields: [
    text('name', 'Betrieb oder Gesellschaft'), select('kind', 'Einkunftsart', { trade: 'Gewerbe', free: 'Freier Beruf', farm: 'Land- und Forstwirtschaft' }), { id: 'client', label: 'Buchführung hier', type: 'client', info: true, hint: 'Dann kommen Gewinn, Entnahmen und Einlagen von dort' },
    number('share', 'Anteil am Gewinn in %', { hint: 'Nur bei Gesellschaften. Der Antrag braucht mehr als 10 % oder mehr als 10.000 € Gewinnanteil.' }),
    money('profit', 'Gewinn laut Steuerbilanz', { hint: 'Vor Korrekturen außerhalb der Bilanz; bei Gesellschaften mit Sonder- und Ergänzungsbilanz' }), money('tradeTax', 'Gewerbesteuer, die ihn gemindert hat'), money('withdrawals', 'Entnahmen'), money('deposits', 'Einlagen'),
    money('taxable', 'Steuerpflichtiger Gewinn'), money('excluded', 'Darin Verkaufsgewinn mit Freibetrag oder ermäßigtem Satz', { hint: '§ 16 Abs. 4 oder § 34 Abs. 3 EStG; dafür gibt es keinen Antrag' }), money('wanted', 'Betrag, der ermäßigt besteuert werden soll', { hint: 'Die Berechnung nennt den höchsten möglichen Betrag' }),
    money('before', 'Nachversteuerungspflichtiger Betrag, Ende Vorjahr', { hint: 'Laut Feststellung des Finanzamts' }), money('received', 'Dazu übernommen', { hint: 'Mit einem Wirtschaftsgut, einem Betrieb oder einem Anteil (§ 34a Abs. 5, 7 EStG)' }),
    money('inheritance', 'Entnommen für Erbschaft- oder Schenkungsteuer auf diesen Betrieb', { when: earlier }), money('moved', 'Buchwert der Wirtschaftsgüter, die in einen anderen eigenen Betrieb gingen', { hint: 'Auf Antrag geht der Betrag mit; Geld zählt nicht (§ 34a Abs. 5 EStG)', when: earlier }), money('handed', 'Mit dem Betrieb oder Anteil weitergegeben', { hint: 'Unentgeltlich an eine Person oder nach § 24 UmwStG (§ 34a Abs. 7 EStG)', when: earlier }),
    select('ended', 'Ende der Begünstigung', { sold: 'Verkauft oder aufgegeben', company: 'In eine Kapitalgesellschaft eingebracht oder umgewandelt', given: 'Unentgeltlich an eine Körperschaft', cash: 'Keine Bilanz mehr' }, { hint: 'Dann wird der ganze Betrag nachversteuert. Bei Verkauf und Umwandlung lässt sich die Steuer auf Antrag über höchstens zehn Jahre zinslos verteilen (§ 34a Abs. 6 EStG).', once: true, when: earlier }),
    money('partly', 'Anteilig nachzuversteuern', { hint: 'Nach Verkauf, Einbringung oder Übertragung eines Teils', when: earlier }), money('requested', 'Freiwillig nachversteuern', { when: earlier }),
  ],
}

/** § 2a EStG, page 2 of the annex AUS. */
export const thirdCountry: Group = {
  id: 'thirdCountry', title: 'Verluste außerhalb von EU und EWR', perPerson: true, list: 'Staat und Art der Einkünfte', name: 'state', form: 'AUS', hint: 'Solche Verluste zählen nur gegen Gewinne derselben Art aus demselben Staat, auch in späteren Jahren (§ 2a EStG). Der Betrag steht schon in der passenden Anlage; bis zum Ausgleich trägt man auch Gewinne ein.',
  fields: [
    text('state', 'Staat'),
    select('kind', 'Art', {
      '1': 'Land- und Forstwirtschaft', '2': 'Gewerbliche Betriebsstätte', '3': 'Anteile im Betriebsvermögen', '4': 'Verkauf von GmbH-Anteilen (§ 17 EStG)', '5': 'Stille Beteiligung, partiarisches Darlehen', '6a': 'Vermietung von Grundstücken', '6b': 'Überlassung von Schiffen', '6c': 'Grundstücke und Schiffe im Betriebsvermögen', '7': 'Über eine Gesellschaft in EU oder EWR',
    }, { hint: 'Eine Betriebsstätte mit Herstellung, Handel oder Dienstleistung gehört nicht hierher; das ist nachzuweisen (§ 2a Abs. 2 EStG)' }),
    money('income', 'Ergebnis im Jahr', { hint: 'Verluste mit Minus; bei Anteilen der steuerpflichtige Teil von 60 %' }), money('before', 'Verlust aus Vorjahren', { hint: 'Laut Feststellung des Finanzamts' }),
    toggle('exempt', 'Nach dem Abkommen steuerfrei', { hint: 'Dann geht es nur um den Steuersatz; der Betrag steht bei den steuerfreien ausländischen Einkünften' }),
  ],
}

/** § 50a EStG for people without a home in Germany. */
export const withheld: Group = {
  id: 'withheld', title: 'Einkünfte mit Steuerabzug nach § 50a', perPerson: true, list: 'Vergütung', name: 'payer', form: 'ESt1A', hint: 'Nur mit Wohnsitz im Ausland. Beträge und Steuer stehen in der Bescheinigung des Auftraggebers.',
  fields: [
    text('payer', 'Auftraggeber'), select('kind', 'Art', { show: 'Auftritt, Sport', use: 'Verwertung eines Auftritts', rights: 'Lizenzen und Rechte', board: 'Aufsichtsrat' }),
    select('how', 'Besteuerung', { settled: 'Mit dem Steuerabzug erledigt', request: 'Veranlagung beantragen', business: 'Gehört zu einem Betrieb in Deutschland' }, { hint: 'Den Antrag gibt es nur für Staatsangehörige aus EU und EWR, die dort wohnen, und nicht für Lizenzen. Zuständig ist dann das Bundeszentralamt für Steuern (§ 50 Abs. 2 EStG).' }),
    money('income', 'Vergütung', { hint: 'Bei einem Betrieb in Deutschland steht sie schon in dessen Gewinn' }), money('costs', 'Kosten dazu', { when: (v) => v.how !== 'business' }), money('tax', 'Einbehaltene Steuer'), money('soli', 'Einbehaltener Solidaritätszuschlag'),
  ],
}

const yearly = (year: number, before: string): Group['fields'] => [
  money(`farming${year}`, `${year}: Einkünfte aus Land- und Forstwirtschaft`, { hint: 'Ohne Verkaufsgewinne, begünstigtes Schadholz und nicht entnommene Gewinne' }), money(`positive${year}`, `${year}: Summe der positiven Einkünfte`, { hint: 'Jede Einkunftsart für sich, Verluste einer Art nicht abgezogen' }),
  money(`taxable${year}`, `${year}: Zu versteuerndes Einkommen`), toggle(`splitting${year}`, `${year}: Splittingtarif`), money(`part${year}`, `${year}: Steuer auf die Land- und Forstwirtschaft`), money(`average${year}`, `${year}: Dieselbe Steuer mit dem Durchschnitt`, { hint: before }),
]

/** Annex 32c, only with the return for 2025: the three years 2023 to 2025. */
export const farmAverage: Group = {
  id: 'farmAverage', title: 'Durchschnitt über drei Jahre', perPerson: true, form: '32c', hint: 'Nur in der Erklärung für 2025: Schwankende Gewinne aus der Land- und Forstwirtschaft werden wie der Durchschnitt aus 2023 bis 2025 besteuert, wenn das günstiger ist (§ 32c EStG). Bei Zusammenveranlagung beide zusammen, nur bei der ersten Person.',
  fields: [
    toggle('claimed', 'Tarifermäßigung beantragen', { once: true }),
    ...[...yearly(2023, 'Gerechnet mit dem Tarif 2023; Freibeträge, die sich mit dem Einkommen ändern, sind nicht neu berechnet'), ...yearly(2024, 'Mit unserer Erklärung für 2024 vollständig neu berechnet, sonst nur mit dem Tarif')].map((f) => ({ ...f, once: true, when: (v: Values) => v.claimed === true })),
    toggle('carryBack', 'Kein Verlust ging nach 2022 zurück, und auf keinen Rücktrag wurde verzichtet', { hint: 'Sonst entfällt die Ermäßigung (§ 32c Abs. 5 Satz 1 Nr. 1 bis 2 EStG)', once: true, when: (v) => v.claimed === true }),
    toggle('aid', 'Auch Forst oder Fischerei: Erklärungen zum Beihilferecht geprüft', { hint: 'Kein Unternehmen in Schwierigkeiten, keine offene Rückforderung von Beihilfen, Regeln der Fischereipolitik eingehalten (§ 32c Abs. 5 Satz 1 Nr. 3 bis 6 EStG). Reine Landwirtschaft braucht das nicht.', once: true, when: (v) => v.claimed === true }),
  ],
}
