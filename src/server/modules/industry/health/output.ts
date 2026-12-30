import { formatDate, formatMonth, isDate } from '../../../../core/dates.ts'
import type { PbvLine } from '../../../../core/industry/health/pbv.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { requirePack } from '../store.ts'
import { annexColumns, type AnnexLine } from '../../../../core/industry/health/annex3.ts'
import { careView, pbvStatements } from './care.ts'
import { careAnnex } from './careAnnex.ts'
import { careCosting } from './careCosting.ts'
import { doctorFigures } from './doctors.ts'
import { incomeOverview } from './income.ts'
import { pharmacyOverview } from './pharmacy.ts'

const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`)
const money = (label: string) => ({ label, type: 'money' as const })
const number = (label: string) => ({ label, type: 'number' as const })
const span = (from: string, to: string) => `${formatDate(from)} bis ${formatDate(to)}`

type Make = (db: Db, c: Client, fy: FiscalYear, from: string, to: string) => Report
const reports: Record<string, Make> = {
  einnahmen(db, c, fy, from, to) {
    const o = incomeOverview(db, c, fy, from, to)
    return {
      file: 'Einnahmen_nach_Kostentraeger', title: 'Einnahmen nach Art', subtitle: span(from, to),
      sheets: [{
        name: 'Einnahmen', title: [c.name, `Einnahmen nach Art ${span(from, to)}, ohne Umsatzsteuer`], bold: [o.rows.length],
        columns: [{ label: 'Art', width: 44 }, { label: 'Umsatzsteuer', width: 20 }, number('Buchungen'), money('Betrag'), { label: 'Anteil', width: 10 }, money('Vorjahr')],
        rows: [...o.rows.map((r) => [r.label, r.group === 'free' ? 'steuerfrei' : r.group ? 'steuerpflichtig' : '', r.count, r.amount, percent(r.share), r.previous]), ['Summe', '', o.rows.reduce((n, r) => n + r.count, 0), o.total, '', o.previous]],
      }],
    }
  },
  behandler(db, c, fy, from, to) {
    const t = doctorFigures(db, c, fy, from, to)
    return {
      file: 'Behandler', title: 'Zahlen je Behandler', subtitle: span(from, to), landscape: true,
      sheets: [{
        name: 'Behandler', title: [c.name, `Zahlen je Behandler ${span(from, to)}`],
        columns: [{ label: 'Behandler', width: 30 }, { label: 'Kostenstelle', width: 12 }, money('Einnahmen'), money('Eigene Kosten'), money('Anteil gemeinsame Kosten'), money('Ergebnis'), number('Stunden'), money('Einnahmen je Stunde'), number('Fälle'), money('Einnahmen je Fall')],
        rows: [...t.rows.map((r) => [r.name, r.cost1, r.income, r.own, r.common, r.result, r.hours, r.perHour, r.cases, r.perCase]), ...(t.openIncome ? [['Einnahmen ohne Behandler', '', t.openIncome, null, null, null, null, null, null, null]] : [])],
      }],
    }
  },
  pbv(db, c, fy, _from, to) {
    const s = pbvStatements(db, c, fy, to)
    const columns = [{ label: 'Position', width: 70 }, money(fy.name), money(s.previousYear ?? 'Vorjahr')]
    const sheet = (name: string, title: string, lines: PbvLine[], extra: [string, number, number][] = []) => {
      const rows = lines.map((l) => [`${'  '.repeat(l.level)}${[l.no, l.label].filter(Boolean).join(' ')}`, l.amount, l.previous])
      return { name, title: [c.name, title], columns, rows: [...rows, ...extra], bold: [...lines.flatMap((l, i) => (l.level < 2 ? [i] : [])), ...extra.map((_, i) => rows.length + i)] }
    }
    return {
      file: 'Pflege_Jahresabschluss', title: 'Bilanz und Gewinn- und Verlustrechnung nach PBV', subtitle: `Stichtag ${formatDate(to)}`,
      sheets: [
        sheet('Aktiva', `Bilanz zum ${formatDate(to)}, Anlage 1 PBV`, s.assets, [['Summe Aktiva', s.total.assets, s.total.previousAssets]]),
        sheet('Passiva', `Bilanz zum ${formatDate(to)}, Anlage 1 PBV`, s.debts, [['Summe Passiva', s.total.debts, s.total.previousDebts]]),
        sheet('GuV', `Gewinn- und Verlustrechnung bis ${formatDate(to)}, Anlage 2 PBV`, s.profit),
      ],
    }
  },
  nachweis(db, c, fy, _from, to) {
    const a = careAnnex(db, c, fy, to)
    const sheet = (name: string, title: string, lines: AnnexLine[]) => ({
      name, title: [c.name, title], bold: lines.flatMap((l, i) => (l.look === 'sum' ? [i] : [])),
      columns: [{ label: 'Nr.', width: 6 }, { label: 'Bilanzposten', width: 44 }, ...annexColumns.map((x) => money(x.group === 'value' ? x.label : `${x.group === 'cost' ? 'Anschaffung' : 'Abschreibung'}: ${x.label}`))],
      rows: lines.map((l) => [l.no, l.label, ...annexColumns.map((x) => l[x.key])]),
    })
    return {
      file: 'Anlagen_und_Foerdernachweis', title: 'Anlagennachweis und Fördernachweis', subtitle: `Anlagen 3a und 3b PBV zum ${formatDate(to)}`, landscape: true,
      sheets: [sheet('Anlagennachweis', `Anlagennachweis zum ${formatDate(to)}, Anlage 3a PBV`, a.assets), ...(a.state.length ? [sheet('Fördernachweis', `Förderungen nach Landesrecht zum ${formatDate(to)}, Anlage 3b PBV`, a.state)] : []), ...(a.other.length ? [sheet('Sonstige Fördergeber', `Förderung durch sonstige Fördergeber zum ${formatDate(to)}, entsprechend Anlage 3b PBV`, a.other)] : [])],
    }
  },
  kosten(db, c, fy, from, to) {
    const k = careCosting(db, c, fy, from, to)
    const columns = [money('Erträge'), money('Kosten'), money('Ergebnis')]
    return {
      file: 'Kostenrechnung_Pflege', title: 'Kosten- und Leistungsrechnung', subtitle: `${span(from, to)}, § 7 PBV`, landscape: true,
      sheets: [
        { name: 'Betriebszweige', title: [c.name, `Betriebszweige ${span(from, to)}`], columns: [{ label: 'Betriebszweig', width: 40 }, money('Erträge'), money('Eigene Kosten'), money('Anteil gemeinsame Kosten'), money('Ergebnis')], rows: [...k.branches.map((b) => [b.label, b.income, b.own, b.shared, b.result]), ...(k.open ? [['Ohne Kostenstelle', null, k.open, null, -k.open]] : [])] },
        { name: 'Kostenträger', title: [c.name, `Kostenträger ${span(from, to)}, Anlage 6 PBV`], columns: [{ label: 'Kostenträger', width: 44 }, number('Tage'), ...columns, money('Erträge je Tag'), money('Kosten je Tag')], rows: k.objects.map((o) => [o.label, o.days, o.income, o.cost, o.result, o.incomePerDay, o.costPerDay]) },
        { name: 'Kostenstellen', title: [c.name, `Kostenstellen ${span(from, to)}, Anlage 5 PBV`], columns: [{ label: 'Nr.', width: 8 }, { label: 'Kostenstelle', width: 50 }, money('Kosten')], rows: [...k.centers.map((x) => [x.nr, x.name, x.amount]), ...k.loose.map((x) => [x.nr, x.name ?? 'Ohne Kostenstelle', x.amount]), ['', 'Kosten laut Buchführung', k.total]], bold: [k.centers.length + k.loose.length] },
      ],
    }
  },
  pflege(db, c, _fy, from, to) {
    const v = careView(db, c, from, to)
    return {
      file: 'Pflegeertraege', title: 'Pflegeerträge und Belegung', subtitle: span(from, to), landscape: true,
      sheets: [
        {
          name: 'Erträge', title: [c.name, `Pflegeerträge ${span(from, to)}`], bold: [v.rows.length + 1],
          columns: [{ label: 'Leistung', width: 28 }, ...[1, 2, 3, 4, 5].map((g) => money(`Pflegegrad ${g}`)), money('Betreuung'), money('Unterkunft und Verpflegung'), money('Zusatzleistungen'), money('Investitionskosten'), money('Summe')],
          rows: [...v.rows.map((r) => [r.label, ...r.grades, r.support, r.board, r.extra, r.investment, r.total]), ['Übrige Pflegeerträge', ...Array(9).fill(null), v.other], ['Summe', ...Array(9).fill(null), v.total]],
        },
        { name: 'Belegung', columns: [{ label: 'Monat', width: 18 }, number('Plätze'), ...[1, 2, 3, 4, 5].map((g) => number(`Tage Pflegegrad ${g}`))], rows: v.months.map((m) => [formatMonth(m.month), m.places, ...m.days]) },
      ],
    }
  },
  rezepte(db, c, fy, from, to) {
    const v = pharmacyOverview(db, c, fy, from, to)
    return {
      file: 'Apotheke', title: 'Rohertrag und Rezeptabrechnung', subtitle: span(from, to), landscape: true,
      sheets: [
        { name: 'Rohertrag', title: [c.name, `Rohertrag nach Sortiment ${span(from, to)}, netto`], columns: [{ label: 'Sortiment', width: 44 }, money('Umsatz'), money('Wareneinsatz'), money('Rohertrag'), { label: 'Rohertrag in %', width: 14 }, { label: 'Anteil', width: 10 }], rows: [...v.rows.map((r) => [r.label, r.sales, r.goods, r.margin, percent(r.rate), percent(r.share)]), ['Summe', v.total.sales, v.total.goods, v.total.margin, percent(v.total.rate), '']], bold: [v.rows.length] },
        { name: 'Rezeptabrechnung', columns: [{ label: 'Monat', width: 18 }, number('Packungen'), money('Verschreibungspflichtig'), money('Sonstige'), money('Zuzahlungen'), money('Kassenabschlag'), money('Gebühr'), money('Auszahlung'), money('Erhalten'), money('Differenz')], rows: v.prescriptions.map((p) => [formatMonth(p.month), p.packs, p.rx, p.other, p.copay, p.discount, p.fee, p.payout, p.received, p.difference]) },
      ],
    }
  },
}

export const routes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /industry/health/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requirePack(c.db, client.id, 'health')
    const make = reports[c.params.report!]
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    const q = c.url.searchParams
    const fy = fiscalYear(c.db, client.id, Number(q.get('fy')))
    const day = (key: string, fallback: string) => {
      const value = q.get(key)
      return value && isDate(value) && value >= fy.start && value <= fy.end ? value : fallback
    }
    return sendReport(c.db, client, make(c.db, client, fy, day('from', fy.start), day('to', fy.end)), q.get('format'))
  },
}
