import certified from '../../../data/kasse/tseCertified.json' with { type: 'json' }
import published from '../../../data/kasse/tseRoots.json' with { type: 'json' }
import { type Certificate, type Chain, chainOf, nameOf, readCertificates } from './certificate.ts'

/** A root certificate somebody compared with the page of its operator. */
export interface Root {
  operator: string
  /** Where the operator prints the fingerprint. */
  page: string
  certificate: Certificate
  /** Entered by the firm; otherwise it comes with the program. */
  own: boolean
}
export const publishedRoots: Root[] = published.map(({ operator, page, der }) => ({ operator, page, own: false, certificate: readCertificates(Buffer.from(der, 'base64'))[0]! }))

export type Trust =
  | { state: 'genuine'; root: Root; chain: Chain }
  /** Ends at a root nobody has compared. `alike`: a known one has the same name. */
  | { state: 'unknown'; chain: Chain; alike: Root | null }
  /** The issuer is neither in the archive nor known. */
  | { state: 'open'; chain: Chain }
  | { state: 'broken'; chain: Chain }

/** Whether the chain ends at a root that is known to be genuine (BSI TR-03153-1 section 10.2.1). A root missing in the archive is taken from the known ones. */
export function trustOf(chain: Chain, roots: Root[]): Trust {
  if (chain.problems.length) return { state: 'broken', chain }
  if (!chain.complete && chain.last) {
    const [last] = readCertificates(Buffer.from(chain.last, 'base64'))
    const further = chainOf(last!, roots.map((r) => r.certificate))
    if (further.certificates.length > 1 || further.problems.length) return trustOf({ ...further, certificates: [...chain.certificates.slice(0, -1), ...further.certificates] }, roots)
  }
  if (!chain.complete) return { state: 'open', chain }
  const top = chain.certificates.at(-1)!
  const root = roots.find((r) => r.certificate.fingerprint === top.fingerprint)
  if (root) return { state: 'genuine', root, chain }
  const [last] = chain.last ? readCertificates(Buffer.from(chain.last, 'base64')) : []
  return { state: 'unknown', chain, alike: roots.find((r) => (last ? nameOf(r.certificate) === nameOf(last) : r.certificate.subject === top.subject)) ?? null }
}

export interface Product {
  id: string
  name: string
  maker: string
  from: string
  until: string
  /** Last day on which the BSI saw the requirements met, where that was before `until`. */
  ended?: string
}
export const certifiedOn = certified.checked
export const products: Product[] = certified.products
/** Certification numbers after TR-03153 inside a text, each once. */
export const certificationsIn = (texts: (string | null)[]): string[] => [...new Set(texts.flatMap((t) => t?.match(/BSI-K-TR-\d{4}-\d{4}/g) ?? []))]
