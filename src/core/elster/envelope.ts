import { escapeXml } from '../xml.ts'
import { manufacturerPlaceholder } from './anmeldung.ts'

/** How each kind of filing travels: procedure, data type and the plugin that checks it. */
interface Route {
  procedure: string
  dataType: string
  plugin: (version: string) => string
  /** Fixed recipient; the tax office of the tax number when missing. */
  recipient?: string
}
const yearly = (dataType: string): Route => ({ procedure: 'ElsterErklaerung', dataType, plugin: (v) => `${dataType}_${v}` })
const routes: Record<string, Route> = {
  UStVA: { procedure: 'ElsterAnmeldung', dataType: 'UStVA', plugin: (v) => `UStVA_${v}` },
  UStDV: { procedure: 'ElsterAnmeldung', dataType: 'UStVA', plugin: (v) => `UStVA_${v}` },
  UStSVA: { procedure: 'ElsterAnmeldung', dataType: 'UStVA', plugin: (v) => `UStVA_${v}` },
  LStA: { procedure: 'ElsterAnmeldung', dataType: 'LStA', plugin: (v) => `LStA_${v}` },
  ZM: { procedure: 'ElsterExtern', dataType: 'ZMDO', plugin: () => 'ZMDO', recipient: 'BF' },
  USt: yearly('USt'),
  EUER: yearly('EUER'),
  EBilanz: { procedure: 'ElsterBilanz', dataType: 'Bilanz', plugin: (v) => `Bilanz_${v}` },
}

/** Kinds ERiC can send. Everything else is filed in the portal by hand, also EÜR, ESt, KSt and GewSt: their field codes stand only in the schema for registered makers. */
export const sendable = (type: string): boolean => type in routes && type !== 'EUER'
export const pluginName = (type: string, version: string): string => routes[type]!.plugin(version)

/** The server deletes messages with this mark on arrival. */
export const testMark = '700000004'

export interface EnvelopeInput {
  type: string
  version: string
  /** Rendered payload, with or without XML declaration. */
  payload: string
  /** Five digits, issued by the tax administration for this installation. */
  manufacturerId: string
  sender: string
  /** 13-digit tax number for types whose payload has none. */
  taxNumber?: string | null
  /** Own id of the message, comes back in errors. */
  ticket: string
  productVersion: string
  test: boolean
}

export const payloadTaxNumber = (payload: string): string | null => payload.match(/<(?:Steuernummer|StNr)>(\d{13})</)?.[1] ?? null

/** The whole message (eXML, schema v11) around a payload. */
export function envelope(i: EnvelopeInput): string {
  const route = routes[i.type]
  if (!route) throw new Error(`No ELSTER route for ${i.type}`)
  const office = route.recipient ?? (payloadTaxNumber(i.payload) ?? i.taxNumber ?? '').slice(0, 4)
  const payload = i.payload
    .replace(/^<\?xml[^>]*\?>\s*/, '')
    .replace(`<Kz09>${manufacturerPlaceholder}</Kz09>`, `<Kz09>${i.manufacturerId}</Kz09>`)
    .trimEnd()
    .split('\n')
    .map((line) => `        ${line}`)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<Elster xmlns="http://www.elster.de/elsterxml/schema/v11">
  <TransferHeader version="11">
    <Verfahren>${route.procedure}</Verfahren>
    <DatenArt>${route.dataType}</DatenArt>
    <Vorgang>send-Auth</Vorgang>
${i.test ? `    <Testmerker>${testMark}</Testmerker>\n` : ''}    <HerstellerID>${escapeXml(i.manufacturerId)}</HerstellerID>
    <DatenLieferant>${escapeXml(i.sender)}</DatenLieferant>
    <Datei>
      <Verschluesselung>CMSEncryptedData</Verschluesselung>
      <Kompression>GZIP</Kompression>
      <TransportSchluessel/>
    </Datei>
  </TransferHeader>
  <DatenTeil>
    <Nutzdatenblock>
      <NutzdatenHeader version="11">
        <NutzdatenTicket>${escapeXml(i.ticket.slice(0, 32))}</NutzdatenTicket>
        <Empfaenger id="${route.recipient ? 'L' : 'F'}">${office}</Empfaenger>
        <Hersteller>
          <ProduktName>OpenKanzlei</ProduktName>
          <ProduktVersion>${escapeXml(i.productVersion)}</ProduktVersion>
        </Hersteller>
      </NutzdatenHeader>
      <Nutzdaten>
${payload}
      </Nutzdaten>
    </Nutzdatenblock>
  </DatenTeil>
</Elster>
`
}
