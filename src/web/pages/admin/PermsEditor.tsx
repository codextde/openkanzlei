import type { Area, Level, Permissions } from '~/server/module.ts'
import { cx } from '../../kit/index.ts'

export const areaNames: Record<Area, string> = {
  stammdaten: 'Stammdaten', belege: 'Belege', rewe: 'Rechnungswesen', bank: 'Bank und Zahlungen', auftrag: 'Rechnungen schreiben', lohn: 'Lohn und Personal', steuern: 'Steuern', abschluss: 'Jahresabschluss', beratung: 'Beratung', kanzlei: 'Kanzleiorganisation',
}
export const levelNames: Record<Level, string> = { none: 'kein Zugriff', read: 'lesen', write: 'bearbeiten', commit: 'abschließen' }
const rank: Record<Level, number> = { none: 0, read: 1, write: 2, commit: 3 }
const levels = Object.keys(levelNames) as Level[]

export const allAreas = Object.entries(areaNames) as [Area, string][]
/** Areas people of a client can have at all. */
export const clientAreas = allAreas.filter(([a]) => a !== 'beratung' && a !== 'kanzlei')

export interface Preset {
  name: string
  perms: Permissions
  approve?: boolean
  manage?: boolean
}
export const staffPresets: Preset[] = [
  { name: 'Buchhaltung', perms: { stammdaten: 'read', belege: 'write', rewe: 'commit', bank: 'write', auftrag: 'read', steuern: 'write', abschluss: 'read', kanzlei: 'write' } },
  { name: 'Lohn', perms: { stammdaten: 'read', belege: 'read', lohn: 'commit', kanzlei: 'write' } },
  { name: 'Steuern und Abschluss', perms: { stammdaten: 'write', belege: 'write', rewe: 'commit', bank: 'read', auftrag: 'read', steuern: 'commit', abschluss: 'commit', beratung: 'write', kanzlei: 'write' } },
  { name: 'Sekretariat', perms: { stammdaten: 'write', belege: 'write', kanzlei: 'write' } },
  { name: 'Nur lesen', perms: { stammdaten: 'read', belege: 'read', rewe: 'read', bank: 'read', auftrag: 'read', steuern: 'read', abschluss: 'read', beratung: 'read', kanzlei: 'read' } },
]
export const clientPresets: Preset[] = [
  { name: 'Geschäftsführung', perms: { stammdaten: 'read', belege: 'write', rewe: 'read', bank: 'commit', auftrag: 'write', lohn: 'write', steuern: 'read', abschluss: 'read' }, approve: true, manage: true },
  { name: 'Büro', perms: { stammdaten: 'read', belege: 'write', rewe: 'read', bank: 'write', auftrag: 'write' }, approve: false },
  { name: 'Personal', perms: { stammdaten: 'read', lohn: 'write' }, approve: false },
  { name: 'Nur Belege', perms: { stammdaten: 'read', belege: 'write' }, approve: false },
]

/** Areas down, levels across. `limit` greys out what the editor may not give away. */
export function PermsEditor({ perms, onChange, areas = allAreas, limit }: { perms: Permissions; onChange: (perms: Permissions) => void; areas?: [Area, string][]; limit?: Permissions }) {
  return (
    <div className="border border-line rounded-lg overflow-x-auto">
      <table className="grid-table">
        <thead><tr><th>Bereich</th>{levels.map((l) => <th key={l} className="text-center!">{levelNames[l]}</th>)}</tr></thead>
        <tbody>
          {areas.map(([area, name]) => (
            <tr key={area}>
              <td className="whitespace-nowrap">{name}</td>
              {levels.map((level) => {
                const barred = limit !== undefined && rank[level] > rank[limit[area] ?? 'none']
                return (
                  <td key={level} className={cx('text-center', barred && 'opacity-30')}>
                    <label className="grid place-items-center h-full cursor-pointer"><input type="radio" className="size-4 accent-(--accent)" name={area} aria-label={`${name}: ${levelNames[level]}`} disabled={barred} checked={(perms[area] ?? 'none') === level} onChange={() => onChange({ ...perms, [area]: level })} /></label>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const Presets = ({ items, onPick }: { items: Preset[]; onPick: (preset: Preset) => void }) => (
  <div className="flex flex-wrap items-center gap-1.5">
    <span className="text-sm text-muted mr-1">Vorlage</span>
    {items.map((p) => <button key={p.name} type="button" onClick={() => onPick(p)} className="h-7 px-2.5 rounded-md border border-line-strong bg-surface text-sm hover:bg-hover">{p.name}</button>)}
  </div>
)

/** What `perms` allows beyond `limit`. */
export const beyond = (perms: Permissions, limit: Permissions): Permissions =>
  Object.fromEntries((Object.entries(perms) as [Area, Level][]).filter(([area, level]) => rank[level] > rank[limit[area] ?? 'none']))

/** "Belege, Bank (bearbeiten); Steuern (lesen)" */
export function describe(perms: Permissions): string {
  const parts = (['commit', 'write', 'read'] as const).flatMap((level) => {
    const names = allAreas.filter(([a]) => perms[a] === level).map(([, n]) => n)
    return names.length ? [`${names.join(', ')} (${levelNames[level]})`] : []
  })
  return parts.join('; ') || 'kein Zugriff'
}
