interface Target {
  configured: boolean
  local: boolean
  host: string | null
  model: string | null
  masked: boolean
}
/** Which model gets what, and where it runs. Stands wherever something is about to be sent. */
export const sentTo = (t: Target, what: string): string =>
  !t.configured ? 'Es ist kein KI-Modell eingerichtet, gesendet wird nichts.'
  : t.local ? `${what} gehen an ${t.model} im eigenen Netz (${t.host}).${t.masked ? ' Bekannte Namen, Anschriften und Nummern werden vorher ersetzt.' : ''}`
  : `${what} gehen an ${t.model} bei ${t.host}. ${t.masked ? 'Bekannte Namen, Anschriften und Nummern werden vorher ersetzt.' : 'Namen und Nummern gehen im Klartext mit.'}`
