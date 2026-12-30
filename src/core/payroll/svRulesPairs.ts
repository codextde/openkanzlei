import type { FieldValues, Say } from './recordFormat.ts'

/** Rules of the EEL catalogue that tie one field to another inside a block: field, other field, error number. */
const table = (text: string): string[][] => text.trim().split('\n').map((l) => l.trim().split(' '))
/** Empty as long as the other one is empty. */
const emptyWithout = table(`
  DBAL kug-ende kug-beginn DBAL141
  DBAL lag-ende-1 lag-beginn-1 DBAL171
  DBAL lag-ende-2 lag-beginn-2 DBAL191
  DBAE eaz-ende-2 eaz-beginn-2 DBAE141
  DBAE eaz-ende-3 eaz-beginn-3 DBAE181
  DBZA azende-2 azbeginn-2 DBZA081
  DBZA azbeginn-3 azbeginn-2 DBZA101
  DBZA azende-3 azbeginn-3 DBZA111
  DBFR bezfreist-bis bezfreist-vom DBFR102
  DBLT netto-sb brutto-sb DBLT211
  DBSF dheu kzdheu DBSF101
  DBSF heu-netto kzdheu DBSF111
  DBMU ende-1 beginn-1 DBMU151
  DBMU beginn-2 beginn-1 DBMU211
  DBMU ende-2 beginn-2 DBMU221
  DBMU bezaz-2 beginn-2 DBMU236
  DBMU mastd-2 beginn-2 DBMU243
  DBMU az-unent-std-2 beginn-2 DBMU252
  DBMU az-unent-tage-2 beginn-2 DBMU256
  DBMU az-entsch-std-2 beginn-2 DBMU262
  DBMU az-entsch-tage-2 beginn-2 DBMU267
  DBMU netto-2 beginn-2 DBMU274
  DBMU beginn-3 beginn-2 DBMU281
  DBMU ende-3 beginn-3 DBMU291
  DBMU bezaz-3 beginn-3 DBMU306
  DBMU mastd-3 beginn-3 DBMU313
  DBMU az-unent-std-3 beginn-3 DBMU322
  DBMU az-unent-tage-3 beginn-3 DBMU327
  DBMU az-entsch-std-3 beginn-3 DBMU333
  DBMU az-entsch-tage-3 beginn-3 DBMU337
  DBMU netto-3 beginn-3 DBMU344
  DBMU az-woech bezaz-1 DBMU351`)
/** Filled as soon as the other one is. */
const filledWith = table(`
  DBSF dheu kzdheu DBSF102
  DBSF heu-netto kzdheu DBSF112
  DBMU ende-1 beginn-1 DBMU152
  DBMU beginn-2 beginn-1 DBMU212
  DBMU ende-2 beginn-2 DBMU222
  DBMU beginn-3 beginn-1 DBMU284
  DBMU ende-3 beginn-3 DBMU292
  DBMU bv-gekuend ende-bv-am DBMU071`)
/** Maternity: hours only with an hourly pay (1), days only with the other kinds (2, 3). */
const byKind = table(`
  bezaz-1 1 DBMU162
  az-unent-std-1 1 DBMU181
  az-entsch-std-1 1 DBMU191
  az-unent-tage-1 23 DBMU184
  az-entsch-tage-1 23 DBMU194
  bezaz-2 1 DBMU232
  az-unent-std-2 1 DBMU251
  az-entsch-std-2 1 DBMU261
  az-unent-tage-2 23 DBMU258
  az-entsch-tage-2 23 DBMU269
  bezaz-3 1 DBMU302
  az-unent-std-3 1 DBMU321
  az-entsch-std-3 1 DBMU331
  az-unent-tage-3 23 DBMU329
  az-entsch-tage-3 23 DBMU339`)
/** Highest value. */
const atMost = table(`
  DBAW tage-1 31 DBAW040
  DBAW tage-2 31 DBAW070
  DBAW tage-3 31 DBAW100
  DBMU az-unent-std-1 36000 DBMU180
  DBMU az-entsch-std-1 36000 DBMU190
  DBMU az-unent-std-2 36000 DBMU250
  DBMU az-entsch-std-2 36000 DBMU260
  DBMU az-unent-std-3 36000 DBMU320
  DBMU az-entsch-std-3 36000 DBMU330
  DBMU az-unent-tage-1 30 DBMU182
  DBMU az-entsch-tage-1 30 DBMU192
  DBMU az-unent-tage-2 30 DBMU253
  DBMU az-entsch-tage-2 30 DBMU263
  DBMU az-unent-tage-3 30 DBMU323
  DBMU az-entsch-tage-3 30 DBMU335`)
/** One of a few values. */
const oneOf = table(`
  DBAL grundbeend 0,1,2,3,4,5,6 DBAL090
  DBAL kinder-unter-25 0,2,3,4,5 DBAL105
  DBAL mm-kug 0,1,2,3,4 DBAL120
  DBFR kinder-unter-25 0,2,3,4,5 DBFR150
  DBMU bv-gekuend 0,1,2,3,4,5,6 DBMU070
  DBMU fehlzeit 0,1,2,3,4,99 DBMU110
  DBMU entgart 0,1,2,3 DBMU130`)
/** Never empty where the block stands. */
const always = table(`
  DBAP name-ap DBAP030
  DBAP tel-ap DBAP040
  DBAP email-ap DBAP050
  DBAP name1 DBAP060
  DBAP plz DBAP070
  DBAP ort DBAP080
  DBTK brutto-soll DBTK020
  DBTK netto-soll DBTK030
  DBTK transfer-kug DBTK040`)

const ongoing = '99999999'
const empty = (b: FieldValues, field: string): boolean => /^0*$/.test(String(b[field] ?? '')) || b[field] === ongoing
const none = (b: FieldValues, field: string): boolean => /^0*$/.test(String(b[field] ?? ''))
export function pairRules(blocks: Record<string, FieldValues | null>, say: Say): void {
  const each = (rows: string[][], broken: (b: FieldValues, field: string, x: string) => boolean, words: string) => {
    for (const [name, field, x, code] of rows) {
      const b = blocks[name!]
      if (b && broken(b, field!, x!)) say(field!.toUpperCase(), code ?? x!, words)
    }
  }
  each(emptyWithout, (b, f, other) => !none(b, f) && (none(b, other) || (b[other] === ongoing && b[f] !== ongoing)), 'muss leer bleiben')
  each(filledWith, (b, f, other) => none(b, f) && !none(b, other), 'fehlt')
  each(atMost, (b, f, x) => Number(b[f]) > Number(x), 'ist zu groß')
  each(oneOf, (b, f, x) => !x.split(',').some((n) => Number(n) === Number(b[f] || 0)), 'hat einen unzulässigen Wert')
  each(always, (b, f) => none(b, f), 'fehlt')
  const birth = blocks.DBMU
  if (birth && birth.entgart !== '0') each(byKind.map(([f, kinds, code]) => ['DBMU', f!, kinds!, code!]), (b, f, kinds) => !empty(b, f) && !kinds.includes(String(b.entgart)), 'passt nicht zur Entgeltart')
  // The second and third period of supplements and absences need such a period of pay or hours.
  const [pay, hours] = [blocks.DBAE, blocks.DBZA]
  const hourly = pay?.entgart === '1'
  const start = (n: number) => (hourly ? hours && !none(hours, `azbeginn-${n}`) : pay && !none(pay, `eaz-beginn-${n}`))
  if (pay) for (const [name, field, n, byMonth, byHour] of [['DBAW', 'tage-2', 2, 'DBAW071', 'DBAW072'], ['DBAW', 'tage-3', 3, 'DBAW101', 'DBAW102'], ['DBUN', 'zuschl-2', 2, 'DBUN051', 'DBUN052'], ['DBUN', 'zuschl-3', 3, 'DBUN061', 'DBUN062']] as const) {
    const b = blocks[name]
    if (b && !none(b, field) && !start(n)) say(field.toUpperCase(), hourly ? byHour : byMonth, 'steht ohne einen solchen Zeitraum')
  }
  const sea = blocks.DBSF
  if (sea && pay && !none(sea, 'kzdheu')) for (const [field, code] of [['waehreel-brutto', 'DBSF091'], ['brutto-1', 'DBSF092'], ['ezkv', 'DBSF093'], ['ezrv', 'DBSF094'], ['ezalv', 'DBSF095'], ['umgewae', 'DBSF096']] as const) if (!none(pay, field)) say(field.toUpperCase(), code, 'muss bei der Durchschnittsheuer 0 sein')
  const transfer = blocks.DBTK
  if (transfer) for (const [net, gross, code] of [['netto-soll', 'brutto-soll', 'DBTK031'], ['netto-ist', 'brutto-ist', 'DBTK061']] as const) if (Number(transfer[net] || 0) > Number(transfer[gross] || 0)) say(net.toUpperCase(), code, 'ist größer als das Brutto')
}
