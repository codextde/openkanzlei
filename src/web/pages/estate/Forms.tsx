import { FileDown, Table2 } from 'lucide-react'
import { entryAid } from '~/core/tax/estate/forms.ts'
import { Button, Callout, Card, Details } from '../../kit/index.ts'
import type { Editing } from './shared.tsx'

/** Entry aid in the order of the official forms. */
export function Forms({ e, r, open }: Editing) {
  const forms = entryAid(e, r)
  return (
    <>
      <Callout title="Zum Übertragen in Mein ELSTER oder in den Vordruck">
        OpenKanzlei sendet diese Erklärung nicht, weil uns die amtliche Schnittstelle dafür fehlt. Die Zeilen folgen den Vordrucken der bayerischen Steuerverwaltung, Stand Dezember 2026.
        <div className="flex gap-2 mt-3"><Button size="sm" icon={FileDown} onClick={() => open('forms.pdf')}>PDF</Button><Button size="sm" icon={Table2} onClick={() => open('forms.csv')}>CSV</Button></div>
      </Callout>
      {forms.map((f, n) => (
        <Card key={n} title={f.about ? `${f.form}: ${f.about}` : f.form}>
          <Details label={`${f.sections.reduce((sum, s) => sum + s.rows.length, 0)} Angaben`} open={n === 0}>
            <div className="grid gap-5">
              {f.sections.map((s, m) => (
                <section key={m}>
                  <h3 className="font-semibold mb-1">{s.title}</h3>
                  <ul>
                    {s.rows.map((x, k) => (
                      <li key={k} className="grid grid-cols-[52px_minmax(0,1fr)_minmax(0,auto)] gap-x-3 py-1.5 border-t border-line">
                        <span className="text-faint tabular-nums">{x.line}</span><span className="text-muted min-w-0 break-words">{x.label}</span><span className="text-right tabular-nums min-w-0 break-words">{x.value}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </Details>
        </Card>
      ))}
    </>
  )
}
