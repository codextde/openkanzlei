import { date, type FormDef, select, text, toggle } from './types.ts'

/** The irrevocable application to be taxed like a corporation, § 1a KStG. Read on 2026-12-29. */
export const corporateOption: FormDef = {
  kind: 'other',
  forms: { main: 'Antrag nach § 1a KStG' },
  topics: [
    {
      id: 'antrag', title: 'Antrag', text: 'Die Gesellschaft zahlt danach selbst Körperschaftsteuer, und die Gesellschafter versteuern nur noch, was sie entnehmen. Der Antrag lässt sich nicht widerrufen, nur für ein späteres Jahr umkehren.',
      groups: [
        { id: 'applicant', title: 'Gesellschaft', form: 'main', fields: [text('name', 'Name'), text('street', 'Straße und Hausnummer'), text('zip', 'Postleitzahl'), text('city', 'Ort'), text('taxNumber', 'Steuernummer'), text('register', 'Register und Nummer')] },
        {
          id: 'option', title: 'Option', form: 'main',
          fields: [
            select('kind', 'Beantragt wird', { option: 'Besteuerung wie eine Kapitalgesellschaft (§ 1a Abs. 1 KStG)', back: 'Rückkehr zur Besteuerung der Gesellschafter (§ 1a Abs. 4 KStG)' }),
            date('from', 'Ab dem Wirtschaftsjahr, das beginnt am', { hint: 'Der Antrag muss einen Monat vorher beim Finanzamt sein' }),
            toggle('consent', 'Alle Gesellschafter haben zugestimmt', { hint: 'Oder mindestens drei Viertel der Stimmen, wenn der Vertrag das erlaubt (§ 217 Abs. 1 UmwG)' }),
          ],
        },
      ],
    },
  ],
}
