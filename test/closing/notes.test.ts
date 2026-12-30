import { describe, expect, test } from 'bun:test'
import checklists from '../../src/data/checklists.json' with { type: 'json' }
import { type Facts, holds } from '../../src/core/closing/conditions.ts'
import { entityOf } from '../../src/core/closing/entity.ts'
import { fieldLabel, labels } from '../../src/core/closing/fieldLabels.ts'
import { fillText, noteBlocks, noteFlags, pickBlocks } from '../../src/core/closing/notes.ts'

const gmbh = entityOf({ legalForm: 'gmbh' })
const facts = (yes: string[]): Facts => {
  const has = (kind: string) => (name: string) => yes.includes(`${kind}:${name}`)
  return { pos: has('pos'), value: has('value'), flag: has('flag'), legal: has('legal'), size: has('size') }
}

describe('Bedingungen der Textbausteine und Prüflisten', () => {
  test('not vor and vor or, Klammern', () => {
    const f = facts(['pos:a.B.1', 'flag:x'])
    expect(holds('always', f)).toBe(true)
    expect(holds('pos(a.B.1) and not flag(y)', f)).toBe(true)
    expect(holds('flag(y) or pos(a.B.1) and flag(x)', f)).toBe(true)
    expect(holds('not (flag(x) or flag(y))', f)).toBe(false)
    expect(holds('flag(y) and pos(a.B.1) or flag(x)', f)).toBe(true)
    expect(holds('size(mittel,gross)', facts(['size:gross']))).toBe(true)
  })
  test('alle Bedingungen beider Dateien sind lesbar', () => {
    for (const b of [...noteBlocks, ...checklists.yearEnd]) expect(() => holds(b.condition, facts([]))).not.toThrow()
  })
})

describe('Anhang', () => {
  test('kleine GmbH braucht keinen Anlagenspiegel, die mittelgroße schon (§ 284 Abs. 3, § 288 Abs. 1 HGB)', () => {
    const f = facts(['pos:aktiva.A', 'pos:aktiva.A.II', 'flag:gkv'])
    const has = (size: 'klein' | 'mittel') => pickBlocks(['bilanz'], size, gmbh, f).blocks.some((b) => b.text.includes('{{table.anlagenspiegel}}'))
    expect(has('klein')).toBe(false)
    expect(has('mittel')).toBe(true)
  })
  test('von einer Gruppe nur der erste passende Baustein; Fragen kommen aus den Bedingungen', () => {
    const { blocks, questions } = pickBlocks(['allgemein', 'methoden', 'bilanz', 'guv', 'sonstiges'], 'klein', gmbh, facts([]))
    const groups = blocks.map((b) => b.group).filter(Boolean)
    expect(new Set(groups).size).toBe(groups.length)
    expect(questions.every((q) => q in noteFlags)).toBe(true)
  })
  test('Platzhalter ohne Wert bleiben sichtbar', () => {
    expect(fillText('Sitz ist {{sitz}}, Nummer {{registernummer}}. {{table.anlagenspiegel}}', { sitz: 'Ulm' }, (name) => fieldLabel(name, gmbh))).toEqual({ parts: [{ kind: 'text', text: 'Sitz ist Ulm, Nummer [Registernummer].' }, { kind: 'table', name: 'anlagenspiegel' }], missing: ['registernummer'] })
  })
})

test('Jeder Platzhalter mit mehreren Wörtern hat einen deutschen Namen', () => {
  const names = [...new Set(noteBlocks.flatMap((b) => [...b.text.matchAll(/\{\{([a-z0-9_]+)\}\}/g)].map((m) => m[1]!)))]
  expect(names.filter((n) => /_|ae|oe|ue/.test(n.replace(/_vj$/, '')) && !labels[n.replace(/_vj$/, '')])).toEqual([])
  expect(fieldLabel('umsatz_vj', gmbh)).toBe('Umsatz (Vorjahr)')
  expect(fieldLabel('steuernummer', gmbh)).toBe('Steuernummer')
  expect([gmbh, entityOf({ legalForm: 'ag' }), entityOf({ legalForm: 'stiftung' })].map((e) => fieldLabel('stammkapital', e))).toEqual(['Stammkapital', 'Grundkapital', 'Stiftungskapital'])
})
