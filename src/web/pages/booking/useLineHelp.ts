import { type RefObject, useEffect, useRef, useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import type { LineField } from './EntryLine.tsx'
import { fromPrinted, type Line, type Suggestion, toEntry } from './line.ts'

/** The text settles for a moment before the server is asked. */
export function useSettled(text: string, delay = 110): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delay)
    return () => clearTimeout(timer)
  }, [text, delay])
  return settled
}
const isAccount = (nr: string) => /^\d{4,9}$/.test(nr)

/** The partner of a document that has no account yet. */
export interface UnknownPartner {
  name: string
  kind: 'customer' | 'supplier'
}

/** Preview, suggestions and defaults for the line being typed. */
export function useLineHelp(line: RefObject<Line>, set: (change: Partial<Line>) => void, autoFill: boolean) {
  const client = useClient()
  const [choosing, setChoosing] = useState(false)
  const [active, setActive] = useState(-1)
  const l = line.current

  const entry = toEntry(l)
  const key = entry ? JSON.stringify({ entry, id: l.id }) : ''
  const settledKey = useSettled(key)
  const preview = api.booking.preview.use(settledKey ? { clientId: client.id, ...JSON.parse(settledKey) } : false)

  const question = isAccount(l.account) ? JSON.stringify({ account: l.account, contra: isAccount(l.contra) ? l.contra : undefined, amount: l.amount || undefined, side: l.side }) : ''
  const settledQuestion = useSettled(question)
  const found = api.booking.suggest.use(settledQuestion ? { clientId: client.id, ...JSON.parse(settledQuestion) } : false)
  const suggestions = question && found.data ? found.data : []
  useEffect(() => setActive(-1), [settledQuestion, choosing])

  // What was filled in for the person, so that another contra account may replace it.
  const filled = useRef<Partial<Line>>({})
  const isFree = (field: 'taxKey' | 'text' | 'cost1' | 'cost2') => !line.current[field] || line.current[field] === filled.current[field]

  const take = (s: Suggestion) => {
    filled.current = {}
    set({ contra: s.contra, taxKey: s.taxKey ?? '', text: s.text ?? line.current.text, cost1: s.cost1 ?? '', cost2: s.cost2 ?? '', ...(s.doc1 && { doc1: s.doc1 }), ...(s.discount && { discount: s.discount }) })
  }

  /** Once both accounts stand, key, text and cost centre follow the last entry between them. */
  const complete = async () => {
    const { account, contra, amount, side, id } = line.current
    if (!autoFill || id || !isAccount(account) || !isAccount(contra)) return
    const [last] = await api.booking.suggest.call({ clientId: client.id, account, contra, amount: amount || undefined, side })
    if (!last || line.current.account !== account || line.current.contra !== contra) return
    const change: Partial<Line> = {}
    for (const field of ['taxKey', 'text', 'cost1', 'cost2'] as const) if (last[field] && isFree(field)) change[field] = last[field]
    filled.current = { ...filled.current, ...change }
    set(change)
    requestAnimationFrame(() => {
      const input = document.activeElement
      if (change.text && input instanceof HTMLInputElement && input.value === change.text) input.select()
    })
  }

  return {
    preview: entry && settledKey ? preview.data : undefined,
    /** A problem known for exactly this line, so that sending it is pointless. */
    knownProblem: () => (settledKey === key && !preview.isPlaceholderData ? (preview.data?.problem ?? null) : null),
    vatId: () => preview.data?.vatId ?? null,
    suggestions, active, setChoosing, take,
    onDone: (field: LineField) => void ((field === 'contra' || field === 'account') && complete().catch(() => undefined)),
    onKey(name: 'ArrowDown' | 'ArrowUp' | 'Enter', taken: () => void): boolean {
      const chosen = suggestions[active]
      if (name === 'Enter') {
        if (!chosen) return false
        take(chosen)
        taken()
        return true
      }
      setActive((i) => Math.max(-1, Math.min(suggestions.length - 1, i + (name === 'ArrowDown' ? 1 : -1))))
      return true
    },
    reset: () => void (filled.current = {}),

    /** What the reading of a document and earlier bookings make of it. More than one line has to be split. */
    async fromDocument(id: number): Promise<{ lines: Line[]; unknown: UnknownPartner | null; hint: string | null }> {
      const [doc, { proposal, block }] = await Promise.all([api.documents.get.call({ clientId: client.id, id }), api.documents.propose.call({ clientId: client.id, id })])
      if (block) throw new Error(block)
      const outgoing = doc.kind === 'invoice_out'
      const base = fromPrinted(doc, proposal, line.current.date)
      const parts = base.currency ? proposal?.lines.slice(0, 1) : proposal?.lines
      if (proposal && parts?.length) {
        const isNew = !base.account && Boolean(doc.partnerName)
        return {
          lines: parts.map((l) => ({ ...base, amount: base.currency ? base.amount : l.amount || null, contra: l.account, taxKey: l.taxKey ?? '', cost1: l.cost1 ?? '', cost2: l.cost2 ?? '', text: l.text || base.text })),
          unknown: isNew ? { name: doc.partnerName!, kind: outgoing ? 'customer' : 'supplier' } : null,
          // The missing account has its own line with a button.
          hint: [...(base.currency ? [] : proposal.problems), ...proposal.hints].filter((h) => !(isNew && h.endsWith('neu angelegt.'))).join(' ') || null,
        }
      }
      const partners = await api.ledger.partners.call({ clientId: client.id, kind: outgoing ? 'customer' : 'supplier' })
      const partner = partners.find((p) => p.id === doc.partnerId) ?? (doc.partnerName ? partners.find((p) => p.name.toLowerCase() === doc.partnerName!.toLowerCase()) : undefined)
      if (!partner) return { lines: [base], hint: null, unknown: doc.partnerName ? { name: doc.partnerName, kind: outgoing ? 'customer' : 'supplier' } : null }
      const [last] = partner.defaultAccount ? [{ contra: partner.defaultAccount, taxKey: partner.defaultTaxKey, cost1: null, cost2: null }] : await api.booking.suggest.call({ clientId: client.id, account: partner.account, side: base.side })
      return { hint: null, unknown: null, lines: [{ ...base, account: partner.account, contra: last?.contra ?? '', taxKey: last?.taxKey ?? '', cost1: last?.cost1 ?? '', cost2: last?.cost2 ?? '' }] }
    },
  }
}
