import { describe, expect, test } from 'bun:test'
import raw from '../../src/data/steuer/forms.json'

interface Field {
  id: string
  label: string
  line: string | null
  type: string
  group: string
  kz?: string[]
}
const forms = raw.forms as { form: string; year: number; status: string; source: string; fields: Field[] }[]
const get = (form: string, year: number) => forms.find((x) => x.form === form && x.year === year)!
const field = (form: string, year: number, id: string) => get(form, year).fields.find((x) => x.id === id)

describe('tax return forms', () => {
  test('every income tax form exists for 2025 and 2026', () => {
    const income = ['Hauptvordruck', 'N', 'S', 'G', 'V', 'KAP', 'R', 'SO', 'Kind', 'Vorsorge', 'Sonderausgaben', 'AgB', 'Haushaltsnah', 'Energetisch']
    for (const form of income) for (const year of [2025, 2026]) expect(get(form, year).status).toBe('final')
    expect(forms).toHaveLength(income.length * 2)
  })

  test('ids are unique, lines ascend and every field is complete', () => {
    for (const { form, year, fields } of forms) {
      expect([form, year, new Set(fields.map((x) => x.id)).size]).toEqual([form, year, fields.length])
      for (const x of fields) {
        expect(x.id).toMatch(/^[a-z0-9-]+$/)
        expect(['text', 'date', 'amount', 'number', 'percent', 'boolean', 'choice', 'identifier', 'iban']).toContain(x.type)
        expect(x.label && x.group).toBeTruthy()
      }
      const lines = fields.flatMap((x) => (x.line ? [Number.parseInt(x.line)] : []))
      expect(lines).toEqual(lines.toSorted((a, b) => a - b))
    }
  })

  test('lines and codes of 2025 and 2026 as printed in the forms', () => {
    expect(field('N', 2025, 'lohnsteuer-steuerklasse-1-bis-5')).toMatchObject({ line: '6', kz: ['140'] })
    expect(field('N', 2026, 'lohnsteuer-steuerklasse-1-bis-5')).toMatchObject({ line: '10', kz: ['140'] })
    expect(field('N', 2026, 'gewerkschaftsbeitraege')).toMatchObject({ line: '58', kz: ['311'] })
    expect(field('KAP', 2025, 'kapitalertragsteuer')).toMatchObject({ line: '37', kz: ['280', '480'] })
    expect(field('KAP', 2026, 'kapitalertragsteuer')).toMatchObject({ line: '39', kz: ['280', '480'] })
    expect(field('KAP', 2026, 'verluste-aus-termingeschaeften')).toBeUndefined() // § 20 Abs. 6 Satz 5 EStG was repealed
    expect(field('AgB', 2026, 'behinderten-pauschbetrag')).toMatchObject({ line: '4', kz: ['106', '156'] })
  })
})
