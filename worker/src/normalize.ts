/**
 * Deterministic clean-up of the model output BEFORE Zod validation.
 *
 * It only removes or reformats data (never invents any), so a single over-long list or one
 * malformed date does not throw away an otherwise correct analysis and cost a slow retry.
 * A summary that is too long is cut to its first 5 sentences; a too-short summary or missing
 * fields cannot be fixed safely and are left for Zod.
 */

import { countSentences } from '../../src/lib/schema'

export const LIMITS = { keyPoints: 7, amounts: 25, dates: 25, keywords: 10 } as const
const MAX_SUMMARY_SENTENCES = 5

/** Keeps the first 5 sentences, counted with the same heuristic as the schema validation. */
export function limitSentences(text: string, max = MAX_SUMMARY_SENTENCES): string {
  if (countSentences(text) <= max) return text
  let result = ''
  for (const piece of text.split(/(?<=[.!?…])\s+/)) {
    const candidate = result ? `${result} ${piece}` : piece
    if (countSentences(candidate) > max) break
    result = candidate
  }
  return result || text
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CURRENCY_ALIASES: Record<string, string> = { ZŁ: 'PLN', ZL: 'PLN', '€': 'EUR', $: 'USD' }

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

function uniqueStrings(value: unknown, limit?: number): unknown {
  if (!Array.isArray(value)) return value
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return limit ? result.slice(0, limit) : result
}

function normalizeCurrency(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const upper = value.trim().toUpperCase()
  return CURRENCY_ALIASES[upper] ?? upper
}

export function normalizeModelOutput(raw: unknown): unknown {
  if (!isObject(raw)) return raw
  const output: Json = { ...raw }

  if (isObject(output.document)) {
    const document: Json = { ...output.document }
    if (typeof document.language === 'string')
      document.language = document.language.trim().toLowerCase()
    if (document.date !== null && !isValidIsoDate(document.date)) document.date = null
    if (typeof document.title === 'string' && !document.title.trim()) document.title = null
    output.document = document
  }

  if (typeof output.summary === 'string') output.summary = limitSentences(output.summary.trim())
  output.keyPoints = uniqueStrings(output.keyPoints, LIMITS.keyPoints)
  output.keywords = uniqueStrings(output.keywords, LIMITS.keywords)

  if (isObject(output.entities)) {
    output.entities = {
      organizations: uniqueStrings(output.entities.organizations),
      people: uniqueStrings(output.entities.people),
    }
  }

  if (Array.isArray(output.amounts)) {
    output.amounts = output.amounts
      .filter(isObject)
      .map((amount): Json => ({ ...amount, currency: normalizeCurrency(amount.currency) }))
      .filter((amount) => typeof amount.value === 'number' && Number.isFinite(amount.value))
      .slice(0, LIMITS.amounts)
  }

  if (Array.isArray(output.dates)) {
    output.dates = output.dates
      .filter(isObject)
      .filter((entry) => isValidIsoDate(entry.date))
      // The model ranks dates by importance, so the limit keeps the important ones;
      // they are then shown in chronological order, which is easier to read.
      .slice(0, LIMITS.dates)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
  }

  return output
}
