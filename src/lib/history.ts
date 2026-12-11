import { z } from 'zod'
import { analysisSchema, type Analysis } from './schema'

const STORAGE_KEY = 'pdf-insight:history'
const MAX_ENTRIES = 5

const entrySchema = z.object({
  id: z.string(),
  analyzedAt: z.string(),
  result: analysisSchema,
})

export type HistoryEntry = z.infer<typeof entrySchema>

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = z.array(entrySchema).safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function saveToHistory(result: Analysis): HistoryEntry[] {
  const entry: HistoryEntry = {
    id: crypto.randomUUID(),
    analyzedAt: new Date().toISOString(),
    result,
  }
  const next = [entry, ...loadHistory()].slice(0, MAX_ENTRIES)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage full or disabled (private mode): history is a nice-to-have, ignore.
  }
  return next
}

export function clearHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}
