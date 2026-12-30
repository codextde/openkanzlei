import type { ZmLine } from '../vat/zm.ts'
import { zmPeriodCode } from '../vat/zm.ts'
import { parsePeriod } from '../vat/periods.ts'
import { el, type XmlNode } from '../xml.ts'
import type { Sender } from './anmeldung.ts'

/** Splits "Musterstr. 1a" into street, number and addition. */
export function splitStreet(street: string): { street: string; number: string | null; addition: string | null } {
  const match = street.trim().match(/^(.*?\D)\s*(\d+)\s*([a-zA-Z]{0,3}(?:\s*[-/]\s*\d+\s*[a-zA-Z]?)?)$/)
  return match ? { street: match[1]!.trim(), number: match[2]!, addition: match[3]!.trim() || null } : { street: street.trim(), number: null, addition: null }
}

export interface ZmHead {
  period: string
  vatId: string
  /** The reporting business itself, not the tax firm. */
  business: Sender & { country?: string }
  corrected?: boolean
  /** Announces monthly reports although quarterly ones are allowed (§ 18a Abs. 1 Satz 5 UStG). */
  announceMonthly?: boolean
  withdrawMonthly?: boolean
}

/** Message for ERiC, data type ZMDO. */
export function zmPayload(head: ZmHead, lines: ZmLine[]): XmlNode {
  const { street, number, addition } = splitStreet(head.business.street)
  return el('zm', { xmlns: 'http://www.elster.de/elsterxml/schema/v11', version: '000005' },
    el('unternehmer', null,
      el('knri', null, head.vatId),
      el('zulassNr', null, el('zulnr1', null, 'N'), el('zulnr2', null, '1111111')),
      el('anschrift', null, el('name', null, head.business.name), el('strasse', null, street), number && el('hausnr', null, number), addition && el('hausnrzusatz', null, addition), el('plz', null, head.business.zip), el('ort', null, head.business.city), el('staat', null, head.business.country ?? 'DE')),
      el('zm-zeilen', { waehrung: 1, meldeart: head.corrected ? 11 : 10 },
        el('anzeige', null, String(Boolean(head.announceMonthly))),
        el('widerruf', null, String(Boolean(head.withdrawMonthly))),
        el('mzr', null, el('quart', null, zmPeriodCode(head.period)), el('jahr', null, parsePeriod(head.period).year)),
        lines.map((l) => el('zeile', { umsatzart: l.kind }, el('knre', null, l.vatId), el('betrag', null, l.amount / 100))))))
}

export interface ZmReport {
  /** Unique ids of the report and its lines, given by the caller. */
  id: string
  head: ZmHead
  lines: (ZmLine & { id: string })[]
}

/** Bulk file for the BZSt (ELMA, ZMDO_000008): many businesses in one file. */
export function zmBulk(options: { account: string; inputId: string; created: string }, reports: ZmReport[]): XmlNode {
  return el('n1:ELMA', { 'xmlns:n1': 'http://www.itzbund.de/elan', 'xmlns:elan': 'http://www.itzbund.de/elan/elemente', 'xmlns:zm': 'http://www.itzbund.de/ZM/01', verfVersion: '8.0.0', elmaVersion: '2' },
    el('elan:ELMAHeader', null,
      el('elan:BenutzerkontoID', null, options.account),
      el('elan:Transportweg', null, el('elan:Datenart', null, 'ZMDO'), el('elan:Umgebung', null, 'PRODUKTION')),
      el('elan:Identifizierung', null, el('elan:EingangsID', null, options.inputId)),
      el('elan:Zeitpunkte', null, el('elan:Erstellung', null, options.created))),
    el('zm:zms', { version: '000008' }, reports.map(({ id, head, lines }) => {
      const { street, number, addition } = splitStreet(head.business.street)
      return el('zm:unternehmer', null,
        el('zm:deUStIdNr', null, head.vatId),
        el('zm:zulassNr', null, el('zm:zulnr1', null, 'L'), el('zm:zulnr2', null, '1111111')),
        el('zm:anschrift', null, el('zm:name', null, head.business.name), el('zm:strasse', null, street), el('zm:hausnr', null, number ?? '0'), addition && el('zm:hausnrzusatz', null, addition), el('zm:plz', null, head.business.zip), el('zm:ort', null, head.business.city), el('zm:staat', null, head.business.country ?? 'DE')),
        el('zm:zm', { uuid: id, meldeart: head.corrected ? 11 : 10 },
          el('zm:mzr', null, el('zm:quart', null, zmPeriodCode(head.period)), el('zm:jahr', null, parsePeriod(head.period).year)),
          head.withdrawMonthly ? el('zm:widerruf', null, 'true') : el('zm:anzeige', null, String(Boolean(head.announceMonthly))),
          lines.map((l) => el('zm:zmZeile', { uuid: l.id }, el('zm:lkz', null, l.vatId.slice(0, 2)), el('zm:auslUStIdNrOhneLKZ', null, l.vatId.slice(2)), el('zm:umsatzart', null, l.kind), el('zm:betrag', null, l.amount / 100)))))
    })))
}
