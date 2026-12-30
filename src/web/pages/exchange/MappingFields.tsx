import { useState } from 'react'
import { isTableKind, type Mapping, type TableKind, tableKinds } from '~/core/exchange/tableWords.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, DateInput, Details, Field, Fields, Segmented, Select } from '../../kit/index.ts'

type Check = Out<'exchange', 'importCheck'>
type File = Check['file']
type Kind = 'csvBookings' | 'balances' | 'csvPartners' | 'csvAccounts' | 'unknown'
const kinds: Record<Kind, string> = { csvBookings: 'Buchungen', balances: 'Summen und Salden', csvPartners: 'Debitoren und Kreditoren', csvAccounts: 'Kontenbeschriftungen', unknown: 'Nicht übernehmen' }
/** The usual fields; the others wait behind "Weitere Spalten". */
const first: Record<TableKind, string[]> = {
  csvBookings: ['date', 'amount', 'account', 'contra', 'doc1', 'text', 'taxKey', 'side'], balances: ['account', 'name', 'balance', 'balanceSide', 'debit', 'credit', 'balanceDebit', 'balanceCredit'],
  csvPartners: ['account', 'name', 'street', 'zip', 'city', 'country', 'iban', 'vatId'], csvAccounts: ['account', 'name'], documents: ['file', 'title', 'number', 'date', 'partner', 'amount', 'kind', 'folder'],
}
const needed: Record<TableKind, string[]> = { csvBookings: ['date'], balances: ['account'], csvPartners: ['account', 'name'], csvAccounts: ['account', 'name'], documents: ['file'] }

/** Which column holds what; remembered for the next table with the same headings. */
export function MappingFields({ file, layout }: { file: File; layout: 'pairs' | 'lines' | null }) {
  const client = useClient()
  const kind = isTableKind(file.kind) ? file.kind : null
  const columns = api.exchange.importColumns.use({ clientId: client.id, id: file.id }).data
  const save = api.exchange.saveImport.useMutation()
  const [mapping, setMapping] = useState<Mapping<string>>(file.options.mapping ?? {})
  const [date, setDate] = useState(file.options.date)
  const [purpose, setPurpose] = useState(file.options.purpose)
  const changeKind = (k: Kind) => save.mutate({ clientId: client.id, id: file.id, kind: k, options: {} })
  const heading = kind === 'documents' ? <h3 className="font-semibold">Angaben aus {file.info.list?.name}</h3> : (
    <div className="flex flex-wrap items-center gap-3"><h3 className="font-semibold">Die Tabelle enthält</h3><div className="w-64"><Select value={kind ?? 'unknown'} onChange={(k) => changeKind(k as Kind)} options={kinds} /></div></div>
  )
  if (!kind) return heading
  const fields = tableKinds[kind].fields as Record<string, string>
  const complete = needed[kind].every((f) => mapping[f] !== undefined)
  const dirty = JSON.stringify(mapping) !== JSON.stringify(file.options.mapping ?? {}) || date !== file.options.date || purpose !== file.options.purpose
  const field = (key: string) => {
    const chosen = mapping[key]
    return (
      <Field key={key} label={fields[key]} hint={chosen !== undefined && columns?.[chosen]?.examples.length ? columns[chosen].examples.join(', ') : undefined}>
        <Select value={chosen === undefined ? null : String(chosen)} empty="Keine Spalte" options={(columns ?? []).map((c, i) => ({ value: String(i), label: c.name || `Spalte ${i + 1}` }))} onChange={(v) => setMapping({ ...mapping, [key]: v === '' ? undefined : Number(v) })} />
      </Field>
    )
  }
  const others = Object.keys(fields).filter((k) => !first[kind].includes(k))
  return (
    <section className="grid gap-4">
      {heading}
      {kind === 'balances' && (
        <Fields>
          <Field label="Verwendung" hint={{ control: 'Es wird nichts gebucht, nur mit den Salden hier verglichen.', opening: 'Bucht die Salden als EB-Werte gegen 9000, Personenkonten gegen 9008 und 9009.', turnover: 'Bucht die Umsätze je Konto in einer Summe, zum Beispiel für Vorjahreswerte.' }[purpose]}>
            <Select value={purpose} onChange={setPurpose} options={{ control: 'Zum Vergleich', opening: 'Eröffnungswerte buchen', turnover: 'Umsätze in Summen buchen' }} />
          </Field>
          <Field label={purpose === 'opening' ? 'Erster Tag des Wirtschaftsjahres' : 'Stichtag'}><DateInput value={date} onChange={setDate} /></Field>
        </Fields>
      )}
      {layout && (
        <Field label="Aufbau" hint={layout === 'lines' ? 'Zeilen mit derselben Buchungsnummer oder demselben Tag und Beleg werden zu einer Buchung, die Steuer kommt wieder zu ihrem Betrag.' : undefined}>
          <Segmented label="Aufbau der Tabelle" value={layout} onChange={(l) => save.mutate({ clientId: client.id, id: file.id, options: { layout: l } })} items={[{ value: 'pairs', label: 'Eine Zeile je Buchung' }, { value: 'lines', label: 'Eine Zeile je Konto' }]} />
        </Field>
      )}
      <Fields columns={4}>{first[kind].map(field)}</Fields>
      {others.length > 0 && <Details label="Weitere Spalten" open={others.some((k) => mapping[k] !== undefined)}><Fields columns={4}>{others.map(field)}</Fields></Details>}
      {(dirty || !file.options.mapping) && <div><Button disabled={!complete} busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, id: file.id, options: { mapping, date, purpose } })}>Zuordnung übernehmen</Button></div>}
    </section>
  )
}
