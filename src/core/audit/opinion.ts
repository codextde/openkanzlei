import { type Entity, from, norms, orderer } from '../closing/entity.ts'
import { formatDate } from '../dates.ts'

/** Texts for the result of an audit after § 322 HGB, for a cooperative with § 58 Abs. 2 GenG (as of 29 December 2026), in our own words; not the wording of the IDW. */

export const opinionKinds = { unqualified: 'Uneingeschränkt', qualified: 'Eingeschränkt', adverse: 'Versagt wegen Einwendungen', disclaimer: 'Versagt, weil kein Urteil möglich ist' } as const
export type OpinionKind = keyof typeof opinionKinds
/** What the audited accounts consist of and what the audit file shows. The text claims nothing beyond it. */
export interface AuditedAccounts {
  entity: Entity
  /** Notes, or statements below the balance sheet instead (§ 264 Abs. 1 Satz 5 HGB), or neither. */
  notes: 'full' | 'below' | 'none'
  management: boolean
  /** An audit required by law covers the management report too (§ 316 Abs. 1 HGB, § 53 Abs. 2 GenG). */
  managementDue: boolean
  samples: boolean
  goingConcern: boolean
  /** Below the largest class the association of a cooperative reports without an opinion (§ 58 Abs. 2 GenG). */
  optional: boolean
  /** A foundation: the section of the state law that widens the audit; null where it does not. */
  foundation?: { law: string | null } | null
}
/** What state law wants to know beside the accounts: is the capital kept, were the funds used for the purpose? */
export interface FoundationJudgement {
  capital: 'kept' | 'lost'
  use: 'met' | 'not'
  reason: string
}
export interface OpinionInput {
  kind: OpinionKind
  accounts: AuditedAccounts
  client: string
  city: string
  start: string
  end: string
  /** The management report was audited too. */
  report: boolean
  /** Why it is qualified or refused, with the effect on the accounts. */
  reason: string
  /** Risks that threaten the going concern. */
  concern: string
  /** Something to point out without qualifying the opinion (paragraph 3 sentence 2). */
  emphasis: string
  /** Every reasonable way to clear up the matter was tried (paragraph 5). */
  exhausted: boolean
  /** False: not part of the order. */
  foundation?: FoundationJudgement | false | null
}
export interface OpinionText {
  title: string
  to: string
  sections: { title: string; text: string[] }[]
  /** What the law asks for and is still empty. */
  missing: string[]
}

const picture = 'ein den tatsächlichen Verhältnissen entsprechendes Bild der Vermögens-, Finanz- und Ertragslage'

export function opinionText(i: OpinionInput): OpinionText {
  const { accounts: a } = i
  const { entity: e } = a
  const { law, name, organ, venture } = e
  /** The law asks these for the true and fair view (§ 264 Abs. 2, § 264a, § 336 Abs. 2 HGB). */
  const fair = law === 'corporation' || law === 'law264a' || law === 'cooperative'
  const cooperative = law === 'cooperative'
  const whose = name.gen
  const standard = norms(e)
  /** § 6 PublG: an audit by law without a true and fair view; for merchants also a look at their private assets (paragraph 2). */
  const act = Boolean(e.publicity)
  const basis = cooperative ? 'nach § 53 GenG und § 317 HGB' : act ? 'nach § 6 PublG und § 317 HGB' : law === 'voluntary' || law === 'merchant' ? 'in entsprechender Anwendung von § 317 HGB' : 'nach § 317 HGB'
  const report = i.report && a.management
  const lawful = (more = '') => (fair ? `${standard} und vermittelt unter Beachtung der Grundsätze ordnungsmäßiger Buchführung ${more}${picture} ${whose}` : `${standard} und den Grundsätzen ordnungsmäßiger Buchführung`)
  const refused = i.kind === 'adverse' || i.kind === 'disclaimer'
  const span = `zum ${formatDate(i.end)}`
  const year = `für das Geschäftsjahr vom ${formatDate(i.start)} bis zum ${formatDate(i.end)}`
  const both = report ? 'den Jahresabschluss und den Lagebericht' : 'den Jahresabschluss'
  const reason = i.reason.trim()
  const judgement: Record<OpinionKind, string[]> = {
    unqualified: [
      `Unsere Prüfung ${basis} hat zu keinen Einwendungen geführt.`,
      `Nach unserer Beurteilung aufgrund der bei der Prüfung gewonnenen Erkenntnisse entspricht der Jahresabschluss ${lawful()}.`,
    ],
    qualified: [
      `Unsere Prüfung ${basis} hat mit Ausnahme der folgenden Einschränkung zu keinen Einwendungen geführt.`, reason,
      `Mit dieser Einschränkung entspricht der Jahresabschluss nach unserer Beurteilung aufgrund der bei der Prüfung gewonnenen Erkenntnisse ${lawful('im Wesentlichen ')}.`,
    ],
    adverse: [
      `Unsere Prüfung ${basis} hat zu Einwendungen geführt. Wir versagen deshalb den Bestätigungsvermerk.`, reason,
      `Wegen der Bedeutung dieser Einwendungen entspricht der Jahresabschluss nach unserer Beurteilung nicht ${standard}${fair ? ` und vermittelt unter Beachtung der Grundsätze ordnungsmäßiger Buchführung k${picture} ${whose}` : ''}.`,
    ],
    disclaimer: [
      'Wir versagen den Bestätigungsvermerk, weil wir nicht in der Lage sind, ein Prüfungsurteil abzugeben.', reason, i.exhausted ? 'Alle angemessenen Möglichkeiten, den Sachverhalt zu klären, haben wir ausgeschöpft.' : '',
      `Ob der Jahresabschluss ${standard} entspricht${fair ? ` und ein zutreffendes Bild der Lage ${whose} vermittelt` : ''}, können wir wegen der Bedeutung dieses Sachverhalts nicht beurteilen.`,
    ],
  }
  const management: Record<OpinionKind, string> = {
    unqualified: `Der Lagebericht steht mit dem Jahresabschluss in Einklang, entspricht ${standard} und vermittelt insgesamt ein zutreffendes Bild von der Lage ${whose}. Die Chancen und Risiken der zukünftigen Entwicklung sind darin zutreffend dargestellt.`,
    qualified: `Mit derselben Einschränkung steht der Lagebericht mit dem Jahresabschluss in Einklang, entspricht ${standard} und vermittelt insgesamt ein zutreffendes Bild von der Lage ${whose}. Die Chancen und Risiken der zukünftigen Entwicklung sind darin im Übrigen zutreffend dargestellt.`,
    adverse: `Aus denselben Gründen vermittelt der Lagebericht kein zutreffendes Bild von der Lage ${whose}, und die Chancen und Risiken der zukünftigen Entwicklung sind darin nicht zutreffend dargestellt.`,
    disclaimer: `Aus denselben Gründen können wir auch nicht beurteilen, ob der Lagebericht mit dem Jahresabschluss in Einklang steht, ${standard} entspricht und die Chancen und Risiken der zukünftigen Entwicklung zutreffend darstellt.`,
  }
  const contents = `aus der Bilanz ${span}${a.notes === 'below' ? ' mit den Angaben unter der Bilanz' : ''}${a.notes === 'full' ? ', der Gewinn- und Verlustrechnung und dem Anhang mit den Bilanzierungs- und Bewertungsmethoden' : ' und der Gewinn- und Verlustrechnung'}`
  const rules = { corporation: 'für Kapitalgesellschaften', law264a: 'für Kapitalgesellschaften, die nach § 264a HGB auch für diese Gesellschaft gelten,', cooperative: 'für eingetragene Genossenschaften', merchant: 'für alle Kaufleute', voluntary: `für alle Kaufleute, die ${name.nom} entsprechend anwendet,` }[law]
  const below = {
    corporation: 'Einen Anhang hat die Gesellschaft als Kleinstkapitalgesellschaft nicht aufgestellt (§ 264 Abs. 1 Satz 5 HGB).', law264a: 'Einen Anhang hat die Gesellschaft nicht aufgestellt, weil sie die Grenzen des § 267a HGB einhält (§ 264a, § 264 Abs. 1 Satz 5 HGB).',
    cooperative: 'Einen Anhang hat die Genossenschaft als Kleinstgenossenschaft nicht aufgestellt (§ 338 Abs. 4 HGB).', merchant: '', voluntary: '',
  }[law]
  const extra = a.foundation && i.foundation ? i.foundation : null
  const basedOn = a.foundation?.law ? ` (${a.foundation.law})` : ''
  const failed = extra && (extra.capital === 'lost' || extra.use === 'not')
  const heading = `Bestätigungsvermerk ${cooperative ? 'des Prüfungsverbands' : 'des unabhängigen Abschlussprüfers'}`
  const to = (article: string) => `${e.article ? `${article} ` : ''}${i.client}`
  return {
    title: refused ? 'Vermerk über die Versagung des Bestätigungsvermerks' : i.kind === 'qualified' ? `Eingeschränkter ${heading}` : heading,
    to: `An ${to('die')}${i.city ? `, ${i.city}` : ''}`,
    sections: [
      { title: 'Gegenstand der Prüfung', text: [
        `${i.kind === 'disclaimer' ? 'Wir waren beauftragt,' : 'Wir haben'} ${both} ${e.article ? to('der') : `von ${i.client}`} ${year} ${i.kind === 'disclaimer' ? 'zu prüfen' : 'geprüft'}. Der Jahresabschluss besteht ${contents}.${a.notes === 'below' ? ` ${below}` : ''}`,
        act ? 'Maßgeblich für die Rechnungslegung sind § 5 des Publizitätsgesetzes, die Vorschriften des Handelsgesetzbuchs, auf die er verweist, und die Grundsätze ordnungsmäßiger Buchführung.' : `Maßgeblich für die Rechnungslegung sind die Vorschriften des Handelsgesetzbuchs ${rules} und die Grundsätze ordnungsmäßiger Buchführung.`,
      ] },
      { title: 'Beurteilung des Jahresabschlusses', text: judgement[i.kind].filter(Boolean) },
      ...(report ? [{ title: 'Beurteilung des Lageberichts', text: [management[i.kind]] }] : []),
      ...(extra ? [{ title: 'Grundstockvermögen und Verwendung der Mittel', text: [
        `Auftragsgemäß haben wir die Prüfung auf die Erhaltung des Grundstockvermögens und die satzungsgemäße Verwendung der Mittel erstreckt${basedOn}.`,
        extra.capital === 'kept' ? 'Nach unseren Feststellungen ist das Grundstockvermögen ungeschmälert erhalten.' : 'Nach unseren Feststellungen ist das Grundstockvermögen nicht ungeschmälert erhalten.',
        extra.use === 'met' ? 'Die Mittel sind satzungsgemäß verwendet.' : 'Die Mittel sind nicht in vollem Umfang satzungsgemäß verwendet.', ...(failed ? [extra.reason.trim()] : []),
      ].filter(Boolean) }] : []),
      ...(i.concern.trim() ? [{ title: 'Risiken für den Fortbestand', text: [i.concern.trim(), ...(i.kind === 'unqualified' ? ['Unser Urteil ist deshalb nicht eingeschränkt.'] : [])] }] : []),
      ...(i.emphasis.trim() ? [{ title: 'Hinweis', text: [i.emphasis.trim(), ...(refused ? [] : ['Dieser Hinweis schränkt unser Urteil nicht ein.'])] }] : []),
      ...(i.kind === 'disclaimer' ? [] : [{ title: 'Art und Umfang der Prüfung', text: [
        `Wir haben die Prüfung ${basis} unter Beachtung der Grundsätze ordnungsmäßiger Abschlussprüfung vorgenommen. Sie ist so geplant und durchgeführt, dass Unrichtigkeiten und Verstöße, die sich auf ${fair ? 'das Bild der Vermögens-, Finanz- und Ertragslage' : 'den Jahresabschluss'} wesentlich auswirken, mit hinreichender Sicherheit erkannt werden. Hinreichende Sicherheit ist ein hohes Maß, aber keine Gewähr.`,
        `Wir haben die Risiken wesentlicher Fehler beurteilt und Nachweise für die Werte und Angaben eingeholt${a.samples ? ', zum Teil in Stichproben' : ''}. Beurteilt haben wir auch die angewandten Bilanzierungsgrundsätze, die Schätzungen ${organ.gen}${a.goingConcern ? `, die Annahme, dass ${venture.nom} fortgeführt wird,` : ''} und die Darstellung insgesamt.`,
        ...(act && law === 'merchant' ? ['Geprüft haben wir auch, dass Privatvermögen und die Erträge und Aufwendungen daraus nicht im Jahresabschluss enthalten sind (§ 5 Abs. 4, § 6 Abs. 2 PublG).'] : []),
        `Wir sind ${from(orderer(e))} unabhängig. Die erlangten Nachweise reichen als Grundlage für unser ${i.kind === 'qualified' ? 'eingeschränktes ' : ''}Urteil aus.`,
      ] }]),
      { title: 'Verantwortung', text: [
        `${organ.nom[0]!.toUpperCase()}${organ.nom.slice(1)} ${organ.plural ? 'haben' : 'hat'} ${both} aufgestellt und zu verantworten. Dazu gehören die internen Kontrollen, die für einen Abschluss ohne wesentliche Fehler nötig sind, und die Beurteilung, ob ${venture.nom} fortgeführt werden kann. Unsere Aufgabe ist es, darüber auf der Grundlage unserer Prüfung ein Urteil abzugeben.`,
      ] },
    ],
    missing: [
      ...(i.kind !== 'unqualified' && !reason ? [i.kind === 'qualified' ? 'Grund der Einschränkung' : 'Grund der Versagung'] : []),
      ...(i.kind === 'disclaimer' && !i.exhausted ? ['Bestätigung, dass alle Möglichkeiten zur Klärung ausgeschöpft sind (§ 322 Abs. 5 HGB)'] : []),
      ...(a.foundation?.law && i.foundation !== false && !extra ? [`Urteil zu Grundstockvermögen und Verwendung der Mittel (${a.foundation.law})`] : []),
      ...(failed && !extra.reason.trim() ? ['Feststellung zu Grundstockvermögen oder Verwendung der Mittel'] : []),
      ...(a.managementDue && !report ? [`Prüfung des Lageberichts (${cooperative ? '§ 53 Abs. 2 GenG' : act ? '§ 6 Abs. 1 PublG' : '§ 316 Abs. 1 HGB'})`] : []),
    ],
  }
}
