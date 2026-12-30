/** Kinds of tills and of their security devices as the report to the tax office asks for them (§ 146a Abs. 4 AO). */
export const tillKinds = { computer: 'Computergestützte Kasse', tablet: 'Tablet- oder App-Kasse', electronic: 'Elektronische Registrierkasse', taxi: 'Taxameter', odometer: 'Wegstreckenzähler', other: 'Anderes Kassensystem' } as const
export const tseKinds = { usb: 'USB', sd: 'SD-Karte', microsd: 'microSD', cloud: 'Cloud-TSE', network: 'Netzwerk-TSE', other: 'Andere Bauform' } as const
/** Mostly filled in from the list; the field itself is free text. */
export const retireReasons = ['Verkauf', 'Verschrottung', 'Zerstörung', 'Diebstahl', 'Defekt', 'Wechsel der Betriebsstätte', 'Rückgabe nach Leihe oder Leasing', 'Schenkung'] as const

export interface NoticeTill {
  kind: keyof typeof tillKinds
  serial: string
  maker: string | null
  model: string | null
  software: string | null
  version: string | null
  tseKind: keyof typeof tseKinds | null
  tseSerial: string | null
  tseCertificate: string | null
  tseStarted: string | null
  place: string | null
  note: string | null
  acquired: string
  started: string | null
  retired: string | null
  reason: string | null
  reportedAt: string | null
  retiredReportedAt: string | null
}

/** "BSI-K-TR-0456-2023" goes into the form as "0456-2023". */
export const tseId = (text: string): string | null => /(?:^|[^\d])(\d{4}-20\d\d)$/.exec(text.trim())?.[1] ?? null

/** What the form of Mein ELSTER still needs, after its help page (themaGlobal=help_aufzeichnung146a, read on 29 December 2026). */
export function noticeGaps(t: NoticeTill): string[] {
  const vehicle = t.kind === 'taxi' || t.kind === 'odometer'
  const gaps = [!t.maker && 'Hersteller', !t.model && 'Modell', !t.software && !vehicle && 'Software', vehicle && !t.note && 'Kfz-Kennzeichen unter „Bemerkung“']
  if (!t.tseKind && !t.tseSerial) gaps.push(t.started !== null && 'TSE: „keine Angabe“ gilt nur für eine Kasse, die noch nicht in Betrieb ist')
  else {
    const length = t.tseSerial?.length ?? 0
    if (!length) gaps.push('Seriennummer der TSE')
    else if (!/^[0-9a-f]{64}$/i.test(t.tseSerial!)) gaps.push(`Seriennummer der TSE: 64 Zeichen aus 0 bis 9 und A bis F${length === 64 ? '' : `, hier sind es ${length}`}`)
    gaps.push(!t.tseKind && 'Bauform der TSE', !t.tseCertificate && 'BSI-Zertifizierungs-ID')
  }
  return gaps.filter((g): g is string => Boolean(g))
}

export type TillChange = 'new' | 'retired' | null
/** The next notice of one place. It always names all of its systems (BMF 28.06.2024). */
export function noticeOf<T extends NoticeTill>(tills: T[]): { kind: 'first' | 'change' | 'closed' | 'none'; count: number; tills: { till: T; change: TillChange }[] } {
  const marked = tills.map((till) => ({ till, change: (!till.reportedAt ? 'new' : till.retired && !till.retiredReportedAt ? 'retired' : null) as TillChange }))
  const count = tills.filter((t) => !t.retired).length
  const kind = marked.every((m) => m.change === null) ? 'none' : tills.every((t) => !t.reportedAt) ? 'first' : count === 0 ? 'closed' : 'change'
  return { kind, count, tills: marked }
}
