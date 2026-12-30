import { Card } from '../../kit/index.ts'

const own = /^(localhost|127\.|10\.\d|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|internal|lan|home\.arpa)$/
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : '')

/** Says plainly what is sent where, before anything is switched on. */
export function DataNotice({ url, mask, matters, keeps }: { url: string; mask: boolean; /** Files of the legal part are switched on. */ matters: boolean; /** The chosen model needs requests to be stored for a while. */ keeps: boolean }) {
  const host = hostOf(url)
  if (own.test(host)) return <Card title="Welche Daten das Haus verlassen"><p>Keine, solange der Server unter {host} im eigenen Netz selbst rechnet und nichts weitergibt.</p></Card>
  return (
    <Card title="Welche Daten das Haus verlassen">
      <div className="flex flex-col gap-2.5">
        <p>Für jeden freigegebenen Mandanten gehen an {host || 'den Anbieter'}:</p>
        <ul className="list-disc pl-5 flex flex-col gap-1">
          <li>beim Lesen {mask ? 'der erkannte Text des Belegs' : 'der Beleg selbst, als Datei oder erkannter Text, mit Name und USt-IdNr. des Mandanten'}</li>
          <li>bei Fragen die Frage und alles, was das Modell dazu nachsieht: Salden, Buchungen, offene Posten, {!mask && 'Namen von Kunden und Lieferanten, '}Text von Dokumenten</li>
          <li>bei Briefen der Auftrag, das gewählte Dokument und ebenso Nachgesehenes</li>
          {matters && <li>bei Akten der Rechtsberatung Angaben der Akte, Vermerke und die Texte der Dokumente{!mask && ', bei Diktaten die Aufnahme'}</li>}
          <li>dazu {!mask && 'Name, '}Mandantennummer, Rechtsform, Branche und Wirtschaftsjahre</li>
        </ul>
        {mask && <p>Bekannte Namen, Anschriften und Nummern sind darin durch Platzhalter wie NAME_3 ersetzt.</p>}
        <p>Mandanten ohne Freigabe sind nie dabei, Zugangsdaten auch nicht.</p>
        {keeps && <p>Claude Opus 5.6 setzt voraus, dass Anthropic die Anfragen 30 Tage speichert. Wer mit Anthropic einen Vertrag ohne Speicherung hat, nimmt Claude Opus 5.5.</p>}
        <p className="text-muted">Vorher klären Sie selbst: Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO), Verpflichtung des Anbieters zur Verschwiegenheit (§ 62a StBerG, § 203 StGB), Verarbeitung außerhalb der EU. Den Vertrag schließt die Kanzlei mit dem Anbieter, OpenKanzlei bringt keinen mit.</p>
      </div>
    </Card>
  )
}
