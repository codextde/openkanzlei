import { addDays, formatDate } from '../../../core/dates.ts'
import { AppError } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { type Section, sectionContent } from '../reports/render.ts'
import { accountInterest, accountScales, type InterestInput } from './helpers/accountInterest.ts'
import { type HelperScope, workInput } from './helpers/frame.ts'

/** Zinsstaffel for the partner: every balance with its days, Zinszahl and interest. */
export function scalePdf(s: HelperScope): Promise<Uint8Array> {
  const scales = accountScales(s, workInput(s.db, s.fy, 'accountInterest', accountInterest.input) as InterestInput)
  if (!scales.length) throw new AppError('Es wird kein Konto verzinst.', undefined, 404)
  const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
  const content = scales.flatMap((x) => {
    const section: Section = {
      heading: `${x.account} ${x.name}`,
      columns: [{ label: 'ab', width: '*' }, { label: 'Saldo', type: 'money' }, { label: '', width: 'auto' }, { label: 'Tage', type: 'number' }, { label: 'Zinszahl', type: 'number' }, { label: 'Zinsen', type: 'money' }],
      rows: [
        ...x.rows.map((r) => ({ cells: [formatDate(addDays(r.from, 1)), Math.abs(r.balance), r.balance < 0 ? 'Haben' : 'Soll', r.days, r.number, r.interest] })),
        ...(x.debit ? [{ cells: [`Zinsen auf die Schuld, ${percent(x.rates.debit)}`, null, null, null, null, x.debit], look: 'sum' as const }] : []), ...(x.credit ? [{ cells: [`Zinsen auf das Guthaben, ${percent(x.rates.credit)}`, null, null, null, null, -x.credit], look: 'sum' as const }] : []),
      ],
      text: [x.rates.count === '30/360' ? 'Gerechnet mit 30 Tagen im Monat und 360 Tagen im Jahr.' : 'Gerechnet nach genauen Tagen, das Jahr mit 365 Tagen.'],
    }
    return sectionContent(section)
  })
  return reportPdf(s.db, s.client, { title: `Zinsstaffel ${s.fy.name}`, subtitle: `${formatDate(s.fy.start)} bis ${formatDate(s.fy.end)}`, content })
}
