import { useState } from 'react'
import { FileSpreadsheet, FileText } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, cx, Empty, Select, Spacer, Spinner, Toolbar } from '../../kit/index.ts'
import { AssetsFrame, type Book, BookSwitch, reportUrl, useBooks, useMainBook } from './parts.tsx'

const names = {
  spiegel: 'Anlagenspiegel', inventar: 'Inventarverzeichnis', zugaenge: 'Zugänge', abgaenge: 'Abgänge', vorschau: 'Vorschau auf kommende Jahre', aveuer: 'Anlage AVEÜR', versicherung: 'Versicherungswerte', verpflichtungen: 'Leasing und Darlehen', ruecklagen: 'Rücklagen § 6b und R 6.6', abzug: 'Abzugsbeträge und Korrekturen', wahlrechte: 'Steuerliche Wahlrechte', ifrs: 'Überleitung auf IFRS', bewertungen: 'Bewertungen im Vergleich',
} as const
type Name = keyof typeof names
const byBook: Name[] = ['spiegel', 'inventar', 'zugaenge', 'abgaenge', 'vorschau']

export default function Reports() {
  const client = useClient()
  const { year } = usePeriod()
  const main = useMainBook()
  const books = useBooks()
  const [name, setName] = useState<Name>(main === 'tax' ? 'aveuer' : 'spiegel')
  const [chosen, setBook] = useState<Book>(main)
  const book = byBook.includes(name) ? chosen : main
  const { data, error } = api.assets.report.use({ clientId: client.id, name, fiscalYearId: year.id, book })
  // Wide tables leave out amounts that are zero everywhere, so that the book value stays in view
  const shown = data?.columns.map((c, i) => ({ ...c, i })).filter((c) => data.columns.length < 10 || c.type !== 'money' || data.rows.some((r) => r.cells[c.i])) ?? []
  const options = (Object.keys(names) as Name[]).filter((n) => (n !== 'aveuer' || main === 'tax') && (n !== 'wahlrechte' || main === 'hgb') && (n !== 'ifrs' || books.includes('ifrs'))).map((value) => ({ value, label: names[value] }))
  return (
    <AssetsFrame actions={<><Button icon={FileSpreadsheet} href={reportUrl(client.id, name, year.id, book, true)}>Excel</Button><Button icon={FileText} href={reportUrl(client.id, name, year.id, book)}>PDF</Button></>}>
      <Toolbar>
        <Select className="w-auto! min-w-60" aria-label="Auswertung" value={name} onChange={setName} options={options} />
        <Spacer />
        {byBook.includes(name) && <BookSwitch value={book} onChange={setBook} books={books} />}
      </Toolbar>
      {error && <Callout tone="bad" title={error.message} />}
      {!data && !error && <Spinner />}
      {data && (
        <Card flush title={data.title} actions={<span className="text-muted">{data.subtitle}</span>}>
          {data.rows.every((r) => r.level) ? <Empty title="Keine Einträge">Für {year.name} gibt es hier nichts zu zeigen.</Empty> : (
            <div className="overflow-x-auto">
              <table className={cx('w-full', shown.length > 9 && 'text-sm')}>
                <thead>
                  <tr className="border-b border-line text-sm text-muted">
                    {shown.map((c) => <th key={c.i} className={cx('px-2 first:pl-4 last:pr-4 py-2 font-medium align-bottom', c.type === 'money' || c.type === 'number' ? 'text-right' : 'text-left')}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, n) => (
                    <tr key={n} className={cx('border-b border-line last:border-0', r.level === 'head' && 'bg-sunken font-semibold', (r.level === 'sum' || r.level === 'total') && 'font-semibold', r.level === 'total' && 'bg-sunken')}>
                      {r.level === 'head' ? <td colSpan={shown.length} className="px-4 py-1.5">{r.cells[0]}</td> : shown.map((c) => {
                        const v = r.cells[c.i]
                        const right = c.type === 'money' || c.type === 'number'
                        return <td key={c.i} className={cx('px-2 first:pl-4 last:pr-4 py-1.5', right ? 'text-right whitespace-nowrap' : c.wide ? 'min-w-40' : '')}>{v === null || v === undefined ? '' : c.type === 'money' ? (v === 0 ? <span className="text-faint">0,00</span> : formatCents(Number(v))) : c.type === 'date' ? formatDate(String(v)) : typeof v === 'number' ? v.toLocaleString('de-DE') : v}{r.capture && c.i === 0 && <Link href="/anlagen/erfassen" className="ml-2 font-medium text-accent hover:underline">Erfassen</Link>}</td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {shown.length < data.columns.length && <p className="px-4 py-3 text-sm text-muted border-t border-line">Spalten ohne Beträge sind hier ausgeblendet. PDF und Excel enthalten alle.</p>}
          {data.notes?.map((t) => <p key={t} className="px-4 py-3 text-sm text-muted border-t border-line">{t}</p>)}
        </Card>
      )}
    </AssetsFrame>
  )
}
