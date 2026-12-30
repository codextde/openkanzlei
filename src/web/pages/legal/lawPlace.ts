/** Address of a work or one place in it; `part` is the Absatz, `day` opens the version of that day. */
export function lawHref(slug: string, path?: string | null, part?: string | null, day?: string | null): string {
  const query = new URLSearchParams({ ...(path && part && { abs: part }), ...(day && { stand: day }) })
  return `/gesetze/${slug}${path ? `/${path}` : ''}${query.size ? `?${query}` : ''}`
}
/** Page for a link of the assistant such as "ustg_1980/17@2024-12-31"; the Absatz stands in its text: "§ 17 Abs. 2 UStG". */
export const lawPlace = (kind: 'gesetz' | 'urteil', target: string, label: string): string => {
  const [place = '', day] = target.split('@')
  const [slug = '', path] = place.split('/')
  return kind === 'urteil' ? `/urteile/${target}` : lawHref(slug, path, /(?:Abs(?:\.|atz)|Nr\.)\s*(\d+[a-z]?(?:\.\d+)*)/.exec(label)?.[1], day)
}
