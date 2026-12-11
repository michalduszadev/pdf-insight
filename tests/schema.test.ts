import { describe, expect, it } from 'vitest'
import { analysisSchema, countSentences, type Analysis } from '../src/lib/schema'

const valid: Analysis = {
  document: {
    fileName: 'umowa.pdf',
    pages: 4,
    language: 'pl',
    type: 'umowa',
    title: 'Umowa serwisowa',
    date: '2026-09-01',
  },
  summary:
    'Umowa określa zasady serwisu systemu. Wykonawcą jest Przykład sp. z o.o. z Gdańska. Okres umowy wynosi 12 mies. i może zostać przedłużony.',
  keyPoints: ['Okres umowy 12 mies.', 'Wynagrodzenie 12 500,00 PLN', 'SLA 99,5%'],
  entities: { organizations: ['Przykład sp. z o.o.'], people: [] },
  amounts: [{ value: 12500, currency: 'PLN', context: 'wynagrodzenie' }],
  dates: [{ date: '2026-10-01', context: 'termin płatności' }],
  keywords: ['serwis', 'SLA'],
}

const clone = (): Analysis => structuredClone(valid)

describe('analysisSchema', () => {
  it('accepts the example from the brief', () => {
    expect(analysisSchema.safeParse(valid).success).toBe(true)
  })

  it('accepts null for missing title and date', () => {
    const data = clone()
    data.document.title = null
    data.document.date = null
    expect(analysisSchema.safeParse(data).success).toBe(true)
  })

  it('rejects a non-ISO 8601 date', () => {
    const data = clone()
    data.dates[0] = { date: '01.10.2026', context: 'termin płatności' }
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects an impossible calendar date', () => {
    const data = clone()
    data.document.date = '2026-02-30'
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects a currency that is not ISO 4217', () => {
    const data = clone()
    data.amounts[0] = { value: 100, currency: 'zł', context: 'kara' }
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects an amount given as a formatted string', () => {
    const data = clone() as unknown as { amounts: { value: unknown }[] }
    const first = data.amounts[0]
    if (first) first.value = '12 500,00'
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects an unknown document type', () => {
    const data = { ...clone(), document: { ...valid.document, type: 'list' } }
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects a language that is not ISO 639-1', () => {
    const data = clone()
    data.document.language = 'polski'
    expect(analysisSchema.safeParse(data).success).toBe(false)
  })

  it('rejects fewer than 3 and more than 7 key points', () => {
    expect(analysisSchema.safeParse({ ...clone(), keyPoints: ['a', 'b'] }).success).toBe(false)
    expect(
      analysisSchema.safeParse({ ...clone(), keyPoints: Array.from({ length: 8 }, () => 'x') })
        .success,
    ).toBe(false)
  })

  it('rejects a summary that is too short or too long', () => {
    expect(analysisSchema.safeParse({ ...clone(), summary: 'Jedno zdanie.' }).success).toBe(false)
    const long = Array.from({ length: 6 }, (_, i) => `Zdanie numer ${i + 1}.`).join(' ')
    expect(analysisSchema.safeParse({ ...clone(), summary: long }).success).toBe(false)
  })

  it('rejects missing required fields', () => {
    const withoutKeywords: Partial<Analysis> = clone()
    delete withoutKeywords.keywords
    expect(analysisSchema.safeParse(withoutKeywords).success).toBe(false)
  })
})

describe('countSentences', () => {
  it('does not split on Polish abbreviations and decimals', () => {
    expect(
      countSentences(
        'Umowę zawarto z Kwadrat Software S.A. w dniu 12.03.2026 r. na kwotę 1,5 mln zł.',
      ),
    ).toBe(1)
  })

  it('counts regular sentences', () => {
    expect(countSentences('Pierwsze zdanie. Drugie zdanie! Trzecie?')).toBe(3)
  })

  it('counts a sentence that ends with an abbreviation', () => {
    expect(
      countSentences(
        'Umowę zawarto 12.03.2026 r. Stronami są Nordwave sp. z o.o. Wykonawcą jest Kwadrat S.A. Abonament wynosi 13 100 zł.',
      ),
    ).toBe(4)
    expect(countSentences('Np. Nordwave podpisała umowę z firmą ABC sp. z o.o. w Gdańsku.')).toBe(1)
  })
})
