export interface CalendarEvent {
  /** Stays the same when the day moves, so that calendars move the entry instead of adding one. */
  uid: string
  /** "2026-12-31", or "2026-12-31T10:30" as people in Germany read the clock. */
  at: string
  title: string
  text?: string | null
  place?: string | null
  /** Day of the reminder, at nine. */
  remind?: string | null
}

const compact = (iso: string) => iso.replace(/[-:]/g, '')
const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`)

/** RFC 5545, 3.1: lines of at most 75 octets, continued with a space; characters are never split. */
export function foldLine(line: string): string {
  const parts: string[] = []
  let part = ''
  let size = 0
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length
    if (size + bytes > 75) {
      parts.push(part)
      part = ' '
      size = 1
    }
    part += char
    size += bytes
  }
  return [...parts, part].join('\r\n')
}

/** Berlin time as UTC. */
export function berlinToUtc(local: string): string {
  const guess = Date.parse(`${local}:00Z`)
  const shown = (ms: number) => Date.parse(`${new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(' ', 'T')}Z`)
  const first = guess - (shown(guess) - guess)
  return new Date(guess - (shown(first) - first)).toISOString().slice(0, 19)
}
/** The last minute of a day in Germany, as a stored moment. */
export const endOfDay = (day: string): string => `${berlinToUtc(`${day}T23:59`)}.000Z`
const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)

/** A calendar people subscribe to: whole days for deadlines, an hour for appointments. */
export function calendar(name: string, events: CalendarEvent[], now: string): string {
  const stamp = `${compact(now.slice(0, 19))}Z`
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OpenKanzlei//Fristen//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escape(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT2H', 'X-PUBLISHED-TTL:PT2H']
  for (const e of events) {
    const timed = e.at.length > 10
    const start = timed ? berlinToUtc(e.at) : e.at
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`)
    if (timed) lines.push(`DTSTART:${compact(start)}Z`, `DTEND:${compact(new Date(Date.parse(`${start}Z`) + 3_600_000).toISOString().slice(0, 19))}Z`)
    else lines.push(`DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(dayAfter(start))}`, 'TRANSP:TRANSPARENT')
    lines.push(`SUMMARY:${escape(e.title)}`)
    if (e.text) lines.push(`DESCRIPTION:${escape(e.text)}`)
    if (e.place) lines.push(`LOCATION:${escape(e.place)}`)
    if (e.remind) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(e.title)}`, `TRIGGER;VALUE=DATE-TIME:${compact(berlinToUtc(`${e.remind}T09:00`))}Z`, 'END:VALARM')
    lines.push('END:VEVENT')
  }
  return `${[...lines, 'END:VCALENDAR'].map(foldLine).join('\r\n')}\r\n`
}

export interface Invitation {
  uid: string
  /** Goes up with every change; calendars replace the entry they have (RFC 5546, 2.1.4). */
  sequence: number
  at: string
  minutes: number
  title: string
  text?: string | null
  place?: string | null
  url?: string | null
  organizer: { name: string; email: string }
  attendee: { name: string; email: string }
  cancelled?: boolean
}
const person = (p: { name: string; email: string }) => `CN="${p.name.replace(/["\r\n]/g, '')}":mailto:${p.email}`

/** One appointment for a mail: a request, or its cancellation (RFC 5546, 3.2.2 and 3.2.5). */
export function invitation(i: Invitation, now: string): string {
  const start = berlinToUtc(i.at)
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OpenKanzlei//Termine//DE', 'CALSCALE:GREGORIAN', `METHOD:${i.cancelled ? 'CANCEL' : 'REQUEST'}`, 'BEGIN:VEVENT', `UID:${i.uid}`, `SEQUENCE:${i.sequence}`, `DTSTAMP:${compact(now.slice(0, 19))}Z`,
    `DTSTART:${compact(start)}Z`, `DTEND:${compact(new Date(Date.parse(`${start}Z`) + i.minutes * 60_000).toISOString().slice(0, 19))}Z`, `SUMMARY:${escape(i.title)}`, `STATUS:${i.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `ORGANIZER;${person(i.organizer)}`, `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE;${person(i.attendee)}`,
  ]
  if (i.text) lines.push(`DESCRIPTION:${escape(i.text)}`)
  if (i.place) lines.push(`LOCATION:${escape(i.place)}`)
  if (i.url) lines.push(`URL:${i.url.replace(/[\r\n]/g, '')}`)
  return `${[...lines, 'END:VEVENT', 'END:VCALENDAR'].map(foldLine).join('\r\n')}\r\n`
}
