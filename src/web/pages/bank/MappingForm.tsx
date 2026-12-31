import { useState } from 'react'
import type { CsvField, CsvMapping } from '~/core/bank/csv.ts'
import type { ImportResult } from '~/server/modules/bank/importer.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Details, Dialog, Field, Fields, Form, Select, Switch } from '../../kit/index.ts'

type Question = Extract<ImportResult, { state: 'mapping' }>
const main: [CsvField, string][] = [['date', 'Buchungstag'], ['amount', 'Betrag'], ['name', 'Name'], ['iban', 'IBAN des anderen']]
const more: [CsvField, string][] = [['debit', 'Soll, wenn getrennt'], ['credit', 'Haben, wenn getrennt'], ['valueDate', 'Wertstellung'], ['nameOut', 'Name bei Ausgängen'], ['type', 'Art des Umsatzes'], ['fee', 'Einbehaltene Gebühr'], ['endToEndId', 'Kundenreferenz'], ['mandateRef', 'Mandatsreferenz'], ['reference', 'Eindeutige Nummer'], ['balance', 'Saldo'], ['currency', 'Währung']]

/** Which column is what. Asked once per kind of file, then remembered for all clients. */
export function MappingForm({ question: q, busy, onSave, onSheet, onClose }: { question: Question; busy: boolean; onSave: (accountId: number, mapping: CsvMapping) => void; onSheet: (accountId: number | null, sheet: string) => void; onClose: () => void }) {
  const client = useClient()
  const { data: accounts } = api.bank.accounts.use({ clientId: client.id })
  const [accountId, setAccountId] = useState(q.accountId)
  const [m, setM] = useState<Partial<CsvMapping> & Pick<CsvMapping, 'text' | 'dateFormat' | 'decimal'>>(q.mapping ?? { text: [], dateFormat: 'dmy', decimal: ',' })
  const set = (part: Partial<CsvMapping>) => setM({ ...m, ...part })
  const columns = q.header.filter(Boolean).map((h) => ({ value: h, label: h }))
  const cell = (row: string[], column: string | undefined) => (column ? row[q.header.indexOf(column)] : '')
  const complete = Boolean(accountId && m.date && (m.amount || (m.debit && m.credit)))
  const field = ([key, label]: [CsvField, string]) => <Field key={key} label={label}><Select value={m[key] ?? ''} empty="nicht vorhanden" onChange={(v) => set({ [key]: v || undefined })} options={columns} /></Field>
  return (
    <Dialog open size="lg" onClose={onClose} title="Spalten zuordnen" hint={q.preset ? `${q.file}, erkannt als ${q.preset}` : `${q.file}. OpenKanzlei merkt sich die Zuordnung für die nächste Datei dieser Art.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="mapping" disabled={!complete} busy={busy}>Einlesen</Button></>}>
      <Form id="mapping" className="grid gap-4" onSubmit={() => complete && onSave(accountId!, m as CsvMapping)}>
        {accounts?.length === 0 ? <Callout tone="warn" title="Es gibt noch kein Bankkonto" actions={<Button href="/bankkonten">Konto anlegen</Button>}>Tabellen nennen ihr Konto oft nicht. Legen Sie es bitte zuerst an.</Callout> : (
          <Fields>
            <Field label="Gehört zu"><Select value={accountId} onChange={setAccountId} options={(accounts ?? []).filter((a) => a.active).map((a) => ({ value: a.id, label: `${a.name}, Konto ${a.account}` }))} /></Field>
            {q.sheets && <Field label="Tabellenblatt" hint="Eingelesen wird nur dieses."><Select value={q.sheet} disabled={busy} onChange={(sheet) => onSheet(accountId, sheet)} options={q.sheets.map((s) => ({ value: s, label: s }))} /></Field>}
          </Fields>
        )}
        <Fields columns={3}>
          {main.map(field)}
          <Field label="Verwendungszweck"><Select value={m.text[0] ?? ''} empty="nicht vorhanden" onChange={(v) => set({ text: v ? [v, ...m.text.slice(1)] : [] })} options={columns} /></Field>
          <Field label="Weiterer Text"><Select value={m.text[1] ?? ''} empty="keiner" onChange={(v) => set({ text: [m.text[0], v].filter((x): x is string => Boolean(x)) })} options={columns} /></Field>
        </Fields>
        <Details label="Weitere Spalten und Schreibweise">
          <div className="grid gap-3.5">
            <Fields columns={3}>
              {more.map(field)}
              <Field label="Datum"><Select value={m.dateFormat} onChange={(dateFormat) => set({ dateFormat })} options={{ dmy: '31.12.2026', ymd: '2026-12-31', mdy: '12/31/2026' }} /></Field>
              <Field label="Beträge"><Select value={m.decimal} onChange={(decimal) => set({ decimal })} options={{ ',': '1.234,56', '.': '1,234.56' }} /></Field>
            </Fields>
            <Switch checked={Boolean(m.invert)} onChange={(invert) => set({ invert })} label="Vorzeichen umdrehen" hint="Für Kreditkarten, die Einkäufe ohne Minus schreiben" />
          </div>
        </Details>
        <div>
          <div className="text-sm font-medium text-muted mb-1">So werden die ersten Zeilen gelesen</div>
          <div className="overflow-x-auto border border-line rounded-lg">
            <table className="grid-table">
              <thead><tr><th>Datum</th><th>Name</th><th>Verwendungszweck</th><th className="text-right!">Betrag</th></tr></thead>
              <tbody>{q.rows.map((row, i) => <tr key={i}><td className="whitespace-nowrap">{cell(row, m.date)}</td><td>{cell(row, m.name)}</td><td className="max-w-[32ch] truncate">{m.text.map((t) => cell(row, t)).filter(Boolean).join(' ')}</td><td className="text-right whitespace-nowrap">{m.amount ? cell(row, m.amount) : [cell(row, m.credit), cell(row, m.debit) && `−${cell(row, m.debit)}`].filter(Boolean).join(' ')}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </Form>
    </Dialog>
  )
}
