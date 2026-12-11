import { describe, expect, it } from 'vitest'
import { limitSentences, LIMITS, normalizeModelOutput } from '../worker/src/normalize'
import { countSentences } from '../src/lib/schema'

type Output = {
  document: { language: string; date: string | null; title: string | null }
  keyPoints: string[]
  keywords: string[]
  entities: { organizations: string[]; people: string[] }
  amounts: { value: number; currency: string; context: string }[]
  dates: { date: string; context: string }[]
}

const run = (input: unknown) => normalizeModelOutput(input) as Output

describe('normalizeModelOutput', () => {
  it('trims lists to the limits and removes duplicates', () => {
    const result = run({
      keyPoints: Array.from({ length: 10 }, (_, i) => `punkt ${i}`),
      keywords: ['CRM', 'crm', ' SLA '],
      entities: { organizations: ['A sp. z o.o.', 'A sp. z o.o.'], people: [] },
    })
    expect(result.keyPoints).toHaveLength(LIMITS.keyPoints)
    expect(result.keywords).toEqual(['CRM', 'SLA'])
    expect(result.entities.organizations).toEqual(['A sp. z o.o.'])
  })

  it('normalizes currency codes and drops non-numeric amounts', () => {
    const result = run({
      amounts: [
        { value: 100, currency: 'zł', context: 'a' },
        { value: 5, currency: 'eur', context: 'b' },
        { value: '12 500,00', currency: 'PLN', context: 'c' },
      ],
    })
    expect(result.amounts.map((amount) => amount.currency)).toEqual(['PLN', 'EUR'])
  })

  it('drops invalid dates instead of rejecting the whole result', () => {
    const result = run({
      document: { language: 'PL', date: '12.03.2026', title: '  ' },
      dates: [
        { date: '2026-03-12', context: 'zawarcie' },
        { date: '2026-02-30', context: 'błędna' },
        { date: 'marzec 2026', context: 'nieprecyzyjna' },
      ],
    })
    expect(result.document).toEqual({ language: 'pl', date: null, title: null })
    expect(result.dates).toEqual([{ date: '2026-03-12', context: 'zawarcie' }])
  })

  it('leaves non-object input untouched for Zod to reject', () => {
    expect(normalizeModelOutput('not json object')).toBe('not json object')
  })
})

describe('limitSentences', () => {
  it('cuts a 6-sentence summary to 5 sentences and keeps abbreviations intact', () => {
    const text =
      'Umowę na 1.500 zł zawarła ABC sp. z o.o. z Gdańska. Zdanie drugie. Zdanie trzecie. Zdanie czwarte. Zdanie piąte. Zdanie szóste.'
    const result = limitSentences(text)
    expect(countSentences(result)).toBe(5)
    expect(result.endsWith('Zdanie piąte.')).toBe(true)
  })

  it('leaves a valid summary unchanged', () => {
    expect(limitSentences('Jedno. Dwa. Trzy.')).toBe('Jedno. Dwa. Trzy.')
  })
})

describe('dates order', () => {
  it('sorts dates chronologically after keeping the most important ones', () => {
    const output = normalizeModelOutput({
      dates: [
        { date: '2026-10-12', context: 'go-live' },
        { date: '2026-03-12', context: 'zawarcie' },
        { date: '2028-03-31', context: 'koniec' },
      ],
    }) as { dates: { date: string }[] }
    expect(output.dates.map((entry) => entry.date)).toEqual([
      '2026-03-12',
      '2026-10-12',
      '2028-03-31',
    ])
  })
})
