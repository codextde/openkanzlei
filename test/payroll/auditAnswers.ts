/** Files as the DSRV sends them back, by the positions in Anlage 4 and the examples in Anlage 5 (euBP, from 1 January 2025). */
const pad = (text: string, length: number) => text.padEnd(length).slice(0, length)
const digits = (n: number | string, length: number) => String(n).padStart(length, '0')
const office = pad('66667777', 15)
const errors = (list: string[]) => list.map((e) => `DBFE${pad(e, 72)}`).join('').trimEnd()

export const auditFile = (sender: string, mark: string, records: string[]): string =>
  [`VOSZ${mark}${office}${pad(sender, 15)}20261231000001${pad('Deutsche Rentenversicherung Bund', 50)}01`, ...records, `NCSZ${mark}${office}${pad(sender, 15)}20261231000001${digits(records.length, 8)}01`].join('\r\n')

/** The frame of our file comes back, wrong records in between, and what it says of the whole at its end. */
export function protocol(mark: 'AGBPL' | 'AGBPF', own: { number: number; stamp: string; sender: string }, wrong: [string, string[]][], whole: string[]): string {
  const head = `${mark}${pad(own.sender, 15)}${office}20261230${digits(own.number, 6)}`
  return auditFile(own.sender, mark === 'AGBPL' ? 'RVBPL' : 'RVBPF', [
    `VOSZ${head}${pad('Kanzlei Sommer', 50)}01`, `DSKOEUBP ${pad(own.sender, 15)}${office}04${own.stamp}00${pad(own.sender, 15)}765432112345678${pad('Kanzlei Sommer', 90)}`,
    ...wrong.map(([record, list]) => record + errors(list)), `NCSZ${head}0000001001${errors(whole)}`,
  ])
}
const front = (name: string, sender: string, version: string) => `${name}EUBP ${office}${pad(sender, 15)}${version}2026123112004800100`
export const status = (s: { sender: string; number: number; company: string; code: string; text: string }, more: string[] = []): string =>
  auditFile(s.sender, s.code.startsWith('F') ? 'RVBPF' : 'RVBPL', [`${front('DSSM', s.sender, '05')}${digits(s.number, 6)}${pad('3.5.0', 8)}${pad(s.company, 15)}${pad('10001', 50)}${pad(s.code, 3)}${pad(s.text, 150)}E`, ...more])
export const correction = (c: { sender: string; number: string; name: string; first: string; parts: { from: string; to: string; amount: number }[] }): string =>
  `${front('DSGM', c.sender, '05')}${pad('12345671', 15)}${pad('12345671', 100)}${pad(c.number, 20)}${pad('49010170A001', 12)}${pad(c.name, 30)}${pad('', 30)}${pad(c.first, 30)}19700101${digits(c.parts.length, 3)}${c.parts
    .map((p) => `${p.from}${p.to}1111${pad('05174740', 15)}${`${p.amount < 0 ? '-' : '+'}${digits(Math.abs(p.amount), 10)}`.repeat(2)}`).join('')}E`
/** The registration the differences belong to, right behind them. */
export const original = (c: { sender: string; name: string; first: string; from: string; to: string; pay: number; reason: string }): string =>
  `${front('DSUM', c.sender, '06')}${pad('12345671', 15)}${pad('49010170A001', 12)}${pad(c.name, 30)}${pad('', 30)}${pad(c.first, 30)}19700101001${pad('00283700000159', 32)}${pad('17', 20)}${c.from}${c.to}+${digits(c.pay, 10)}+${digits(0, 10)}1111${pad('05174740', 15)}101${c.reason}4201991100${pad('', 6)}E`
