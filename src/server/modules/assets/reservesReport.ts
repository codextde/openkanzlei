import { type Report, type ReportColumn, type ReportScope, addUp } from './reports.ts'
import { loadReserves, reserveYear } from './reserves.ts'

/** Development of the tax reserves in a year, each on its own as R 6b.2 Abs. 3 Satz 2 EStR asks. */
export function reservesReport({ db, client, fy }: ReportScope): Report {
  const columns: ReportColumn[] = [
    { label: 'Rücklage', wide: true }, { label: 'Vorschrift' }, { label: 'Gebildet', type: 'date' }, { label: 'Stand Beginn', type: 'money' }, { label: 'Zuführung', type: 'money' }, { label: 'Übertragen', type: 'money' }, { label: 'Aufgelöst', type: 'money' }, { label: 'Stand Ende', type: 'money' },
    { label: 'Frist', type: 'date' }, { label: 'Gewinnzuschlag', type: 'money' },
  ]
  const list = loadReserves(db, client).filter((r) => r.date <= fy.end)
  const rows = list.map((r) => ({ r, y: reserveYear(r, fy.start, fy.end) })).filter(({ y }) => y.opening || y.formed || y.closing || y.transferred || y.released).map(({ r, y }) => ({
    cells: [r.name, r.law, r.date, y.opening, y.formed, y.transferred, y.released, y.closing, y.closing ? r.end : null, y.surcharge],
  }))
  const moved = list.flatMap((r) => r.uses.filter((u) => u.kind === 'transfer' && u.date >= fy.start && u.date <= fy.end).map((u) => ({
    cells: [`${r.name} auf ${u.asset}`, r.law, u.date, null, null, u.reduction, null, null, null, null],
  })))
  return {
    title: 'Steuerliche Rücklagen', subtitle: `Wirtschaftsjahr ${fy.name}`, columns,
    rows: [...rows, ...(rows.length ? [addUp(columns, rows, 'Summe')] : []), ...(moved.length ? [{ level: 'head' as const, cells: [`Minderung der Anschaffungskosten ${fy.name}`] }, ...moved] : [])],
    notes: moved.some((m) => list.some((r) => r.date >= fy.start && m.cells[0]!.toString().startsWith(`${r.name} auf`))) ? ['Was schon im Jahr des Verkaufs auf eine Anlage übergeht, wird nicht in die Rücklage eingestellt (§ 6b Abs. 1 EStG).'] : [],
  }
}
