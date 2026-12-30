import { latin1 } from '../recordFormat.ts'

/** The order record that goes beside an encrypted file: Gemeinsame Grundsätze Technik, Anlage 2, valid from 1 January 2025. 348 characters in ISO 8859-1. */
export interface Order {
  /** "EDUA0": E or T, procedure, version (Anlage 4). */
  mark: string
  /** Kind of the records, only in the procedure of the building fund: "URM". */
  special?: string | undefined
  /** 0 to 999, counts the files between sender and receiver. */
  transfer: number
  /** Number of the file, out of its first record. */
  file: number
  sender: string
  receiver: string
  /** German time, ISO. Together with sender and mark it names one sending and no other. */
  created: string
  plainSize: number
  size: number
  zipped: boolean
  mail: string
}
export const transferName = (o: Pick<Order, 'mark' | 'transfer'>): string => `${o.mark}${String(o.transfer % 1000).padStart(3, '0')}`
export const fileName = (o: Pick<Order, 'mark' | 'file'>): string => `${o.mark}${String(o.file).padStart(6, '0')}`

export function orderRecord(o: Order): string {
  const number = (value: number | string, length: number) => String(value).padStart(length, '0')
  const text = (value: string, length: number) => latin1(value).slice(0, length).padEnd(length)
  const moment = o.created.replace(/\D/g, '').slice(0, 14)
  return [
    '500000', '01', number(348, 8), '000', o.mark, number(o.transfer % 1000, 3), text(o.special ?? '', 5),
    text(o.sender, 15), text(o.sender, 15), text(o.receiver, 15), text(o.receiver, 15), number(0, 12),
    fileName(o), moment, moment, number(0, 28), number(0, 7), number(o.plainSize, 12), number(o.size, 12), 'I1', o.zipped ? '02' : '00', '03', '03',
    text('', 3), number(0, 13), ' ', number(0, 19), text('', 28), text(o.mail, 70), text('', 4),
  ].join('')
}
