import { XMLParser } from 'fast-xml-parser'

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, isArray: (name) => ['FehlerRegelpruefung', 'Hinweis', 'NutzdatenHeader', 'Rueckgabe'].includes(name) })
const parse = (xml: string): Record<string, any> => {
  try {
    return xml.trim() ? parser.parse(xml) : {}
  } catch {
    return {}
  }
}

export interface EricNote {
  /** Field name such as Kz83 or E3009801. */
  field: string | null
  text: string
}
/** Errors and hints of the plausibility check. */
export function readResult(xml: string): { errors: EricNote[]; hints: EricNote[] } {
  const root = parse(xml).EricBearbeiteVorgang ?? {}
  const notes = (list: Record<string, string>[] | undefined): EricNote[] => (list ?? []).map((n) => ({ field: n.Feldidentifikator || null, text: String(n.Text ?? n.RegelName ?? 'Ohne Text') }))
  return { errors: notes(root.FehlerRegelpruefung), hints: notes(root.Hinweis) }
}

/** Ticket and return codes of the tax administration's server. */
export function readServerAnswer(xml: string): { ticket: string | null; codes: { code: string; text: string }[] } {
  const root = parse(xml).Elster ?? {}
  const header = root.TransferHeader ?? {}
  const block = root.DatenTeil?.Nutzdatenblock
  const blocks = (Array.isArray(block) ? block : [block]).filter(Boolean) as Record<string, any>[]
  const returns = [header.RC, ...blocks.flatMap((b) => (b.NutzdatenHeader ?? []).map((h: Record<string, any>) => h.RC))]
  return {
    ticket: header.TransferTicket ? String(header.TransferTicket) : null,
    codes: returns.flatMap((rc) => (rc?.Rueckgabe ?? []).map((r: Record<string, string>) => ({ code: String(r.Code ?? ''), text: String(r.Text ?? '') }))).filter((r) => r.code && Number(r.code) !== 0),
  }
}

/** What people can do about the codes they will meet. */
export const ericAdvice: Record<number, string> = {
  610001016: 'Die HerstellerID ist nicht zugelassen. Bitte unter „ELSTER“ prüfen.',
  610001020: 'Diese ERiC-Version ist eine Vorabversion und sendet nur Testfälle. Bitte die freigegebene Version einspielen.',
  610001028: 'Dieses Zertifikat ist dafür nicht zugelassen. Nötig ist eine Zertifikatsdatei aus Mein ELSTER.',
  610001034: 'Die Steuernummer stimmt nicht.',
  610001035: 'Die Steuernummer stimmt nicht.',
  610001036: 'Die Steuernummer stimmt nicht.',
  610001042: 'Diese ERiC-Version kennt die Datenart oder das Jahr nicht. Bitte ERiC aktualisieren.',
  610001228: 'Diese ERiC-Version kennt die Datenart oder das Jahr nicht. Bitte ERiC aktualisieren.',
  610001045: 'ERiC findet seine Plugins nicht. Der Ordner muss auch das Verzeichnis „plugins“ enthalten.',
  610001851: 'Die Finanzverwaltung nimmt diese ERiC-Version nicht mehr an. Bitte ERiC aktualisieren.',
  610101278: 'Der Server der Finanzverwaltung ist nicht erreichbar. Es wurde nichts gesendet.',
  610101279: 'Der Server der Finanzverwaltung hat nicht geantwortet. Bitte in Mein ELSTER prüfen, ob die Übermittlung angekommen ist.',
  610101283: 'Zeitüberschreitung beim Server der Finanzverwaltung. Bitte in Mein ELSTER prüfen, ob die Übermittlung angekommen ist.',
  610201105: 'Die Zertifikatsdatei lässt sich nicht öffnen.',
  610201106: 'Die PIN des Zertifikats stimmt nicht.',
  610201107: 'Das Zertifikat ist nach zu vielen falschen PINs gesperrt.',
  610301202: 'Auch für Tests ist eine eigene HerstellerID nötig.',
}
/** The message may have arrived although no answer came: never send again on its own. */
export const isUnclear = (code: number): boolean => code === 610101279 || code === 610101283
export const ERIC_HINTS = 610001003
