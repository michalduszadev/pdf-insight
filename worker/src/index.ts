import {
  analysisSchema,
  analyzeRequestSchema,
  formatIssues,
  type Analysis,
  type AnalyzeRequest,
} from '../../src/lib/schema'
import {
  buildMergePrompt,
  buildRetryPrompt,
  buildUserPrompt,
  RESPONSE_JSON_SCHEMA,
  SYSTEM_INSTRUCTION,
} from './prompt'
import { normalizeModelOutput } from './normalize'
import { splitIntoChunks } from './chunk'

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface Env {
  GEMINI_API_KEY: string
  GEMINI_MODEL: string
  GEMINI_FALLBACK_MODEL?: string
  /** Comma-separated list of allowed origins, e.g. "https://user.github.io". */
  ALLOWED_ORIGINS: string
  RATE_LIMITER?: RateLimiter
}

/** Text (max ~0.7 MB) plus up to 5 scanned page images (F-10). */
const MAX_BODY_BYTES = 8_000_000
export const MAX_TEXT_CHARS = 370_000
/** Max time for one Gemini call. */
const GEMINI_TIMEOUT_MS = 20_000
/** Whole request budget (retries + fallback), kept below the browser's 60 s timeout. */
const TOTAL_BUDGET_MS = 45_000
/** Do not start a new call with less time than this left. */
const MIN_CALL_MS = 4_000

class HttpError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: string

  constructor(status: number, code: string, message: string, details?: string) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } }
type GeminiMessage = { role: 'user' | 'model'; parts: GeminiPart[] }

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((value) => value.trim())
  if (!origin || !allowed.includes(origin)) return { Vary: 'Origin' }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  })
}

async function readRequest(request: Request): Promise<AnalyzeRequest> {
  const declaredLength = Number(request.headers.get('Content-Length') ?? '0')
  if (declaredLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Dokument jest zbyt duży do analizy.')
  }
  const raw = await request.text()
  if (raw.length > MAX_BODY_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Dokument jest zbyt duży do analizy.')
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', 'Niepoprawny format żądania.')
  }
  const parsed = analyzeRequestSchema.safeParse(body)
  if (!parsed.success) {
    throw new HttpError(400, 'BAD_REQUEST', 'Niepoprawne dane żądania.', formatIssues(parsed.error))
  }
  if (parsed.data.text.trim().length < 20) {
    throw new HttpError(422, 'NO_TEXT', 'Dokument nie zawiera wystarczającej ilości tekstu.')
  }
  if (parsed.data.text.length > MAX_TEXT_CHARS) {
    throw new HttpError(413, 'TEXT_TOO_LONG', 'Tekst dokumentu jest zbyt długi.')
  }
  return parsed.data
}

const timeoutError = () =>
  new HttpError(504, 'AI_TIMEOUT', 'AI nie odpowiedziało na czas. Spróbuj ponownie.')

/** Time left until the request deadline, capped at one call's timeout. */
function callTimeout(deadline: number): number {
  const remaining = deadline - Date.now()
  if (remaining < MIN_CALL_MS) throw timeoutError()
  return Math.min(GEMINI_TIMEOUT_MS, remaining)
}

async function callGemini(
  env: Env,
  model: string,
  messages: GeminiMessage[],
  deadline: number,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    signal: AbortSignal.timeout(callTimeout(deadline)),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: messages,
      generationConfig: {
        temperature: 0.1,
        // Extraction does not need deep reasoning; "low" keeps latency low (DoD: result in < 30 s).
        thinkingConfig: { thinkingLevel: 'low' },
        responseMimeType: 'application/json',
        responseJsonSchema: RESPONSE_JSON_SCHEMA,
      },
    }),
  })
  if (!response.ok && response.status !== 429 && response.status < 500) {
    // A 4xx from Gemini means our request was invalid: retrying or falling back will not help.
    throw new HttpError(
      502,
      'AI_REJECTED',
      'AI odrzuciło zapytanie (np. nieczytelny obraz strony). Spróbuj innego pliku.',
      `${model}: HTTP ${response.status}`,
    )
  }
  if (!response.ok) {
    throw new HttpError(
      response.status === 429 ? 429 : 502,
      response.status === 429 ? 'AI_RATE_LIMIT' : 'AI_UNAVAILABLE',
      response.status === 429
        ? 'Limit zapytań do AI został chwilowo wyczerpany. Spróbuj ponownie za minutę.'
        : 'Usługa AI jest chwilowo niedostępna. Spróbuj ponownie.',
      `${model}: HTTP ${response.status}`,
    )
  }
  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('')
  if (!text) {
    throw new HttpError(502, 'AI_EMPTY', 'AI nie zwróciło odpowiedzi. Spróbuj ponownie.')
  }
  return text
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const isTransient = (error: unknown) =>
  error instanceof HttpError && error.code === 'AI_UNAVAILABLE'

/** Calls one model; if it answers instantly with "overloaded" (5xx), waits briefly and retries once. */
async function callWithTransientRetry(
  env: Env,
  model: string,
  messages: GeminiMessage[],
  deadline: number,
) {
  try {
    return await callGemini(env, model, messages, deadline)
  } catch (error) {
    if (!isTransient(error)) throw error
    await sleep(800)
    return callGemini(env, model, messages, deadline)
  }
}

/** Tries the primary model, then the fallback model if the primary is unavailable. */
async function generate(env: Env, messages: GeminiMessage[], deadline: number): Promise<string> {
  const models = [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL].filter((model): model is string =>
    Boolean(model),
  )
  let lastError: unknown
  for (const model of models) {
    try {
      return await callWithTransientRetry(env, model, messages, deadline)
    } catch (error) {
      if (error instanceof HttpError && error.code === 'AI_REJECTED') throw error
      lastError = error
    }
  }
  if (lastError instanceof HttpError) throw lastError
  throw timeoutError()
}

/** Number of the last "--- Strona N ---" marker in the text (the page where it was cut). */
function lastPageMarker(text: string): number | undefined {
  const last = [...text.matchAll(/--- Strona (\d+) ---/g)].at(-1)
  return last ? Number(last[1]) : undefined
}

function toAnalysis(rawText: string, input: AnalyzeRequest, chunks: number) {
  let modelOutput: unknown
  try {
    modelOutput = JSON.parse(rawText)
  } catch {
    return { success: false as const, issues: 'odpowiedź nie jest poprawnym JSON' }
  }
  const output = (normalizeModelOutput(modelOutput) ?? {}) as {
    document?: Record<string, unknown>
  }
  // fileName and pages are known facts: never let the model decide them.
  const candidate = {
    ...output,
    document: { ...output.document, fileName: input.fileName, pages: input.pages },
    meta: {
      pagesWithoutText: input.pagesWithoutText,
      truncated: input.truncated,
      ocrPages: input.pageImages.map((image) => image.page),
      chunks,
      analyzedUpToPage: input.truncated ? lastPageMarker(input.text) : undefined,
    },
  }
  const parsed = analysisSchema.safeParse(candidate)
  if (parsed.success) return { success: true as const, data: parsed.data }
  return { success: false as const, issues: formatIssues(parsed.error) }
}

/** One analysis with exactly one retry, in which the Zod issues are fed back to the model. */
async function analyzeWithRetry(
  env: Env,
  input: AnalyzeRequest,
  parts: GeminiPart[],
  deadline: number,
  chunks: number,
): Promise<Analysis> {
  const messages: GeminiMessage[] = [{ role: 'user', parts }]
  const first = await generate(env, messages, deadline)
  const firstResult = toAnalysis(first, input, chunks)
  if (firstResult.success) return firstResult.data

  messages.push({ role: 'model', parts: [{ text: first }] })
  messages.push({ role: 'user', parts: [{ text: buildRetryPrompt(firstResult.issues) }] })
  const second = await generate(env, messages, deadline)
  const secondResult = toAnalysis(second, input, chunks)
  if (secondResult.success) return secondResult.data

  throw new HttpError(
    502,
    'AI_INVALID_OUTPUT',
    'AI zwróciło dane niezgodne ze schematem. Spróbuj ponownie.',
    secondResult.issues,
  )
}

/** Fragments analysed at the same time (F-08). */
const MAP_CONCURRENCY = 3
/** Time kept for the final merge call (F-08). */
const MERGE_RESERVE_MS = 12_000

/** Like Promise.all over items, but runs at most `limit` tasks at the same time. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index] as T, index)
    }
  })
  await Promise.all(runners)
  return results
}

/** F-10: scanned pages go to the multimodal model as images, each labelled with its page number. */
function imageParts(input: AnalyzeRequest): GeminiPart[] {
  return input.pageImages.flatMap((image): GeminiPart[] => [
    { text: `Obraz strony ${image.page} (skan):` },
    { inlineData: { mimeType: image.mimeType, data: image.data } },
  ])
}

async function analyzeDocument(env: Env, input: AnalyzeRequest): Promise<Analysis> {
  const deadline = Date.now() + TOTAL_BUDGET_MS
  const documentId = crypto.randomUUID()
  const ocrPages = input.pageImages.map((image) => image.page)
  const chunks = splitIntoChunks(input.text)

  if (chunks.length === 1) {
    const prompt = buildUserPrompt({
      text: input.text,
      documentId,
      pagesWithoutText: input.pagesWithoutText,
      ocrPages,
    })
    return analyzeWithRetry(env, input, [{ text: prompt }, ...imageParts(input)], deadline, 1)
  }

  // F-08 map step: fragments are analysed in parallel (max MAP_CONCURRENCY at once, so one
  // request does not flood the Gemini rate limit); scan images go with the first fragment.
  // The map step stops MERGE_RESERVE_MS before the deadline so the merge call always has time.
  const mapDeadline = deadline - MERGE_RESERVE_MS
  const partials = await mapWithConcurrency(chunks, MAP_CONCURRENCY, (chunk, index) => {
    const first = index === 0
    const prompt = buildUserPrompt({
      text: chunk,
      documentId,
      pagesWithoutText: first ? input.pagesWithoutText : [],
      ocrPages: first ? ocrPages : [],
      fragment: { index: index + 1, total: chunks.length },
    })
    const parts: GeminiPart[] = [{ text: prompt }, ...(first ? imageParts(input) : [])]
    return analyzeWithRetry(env, input, parts, mapDeadline, chunks.length)
  })

  // F-08 reduce step: one more call merges the fragment results into one analysis.
  const merged = JSON.stringify(partials.map((partial) => ({ ...partial, meta: undefined })))
  const mergePrompt = buildMergePrompt(merged, documentId, chunks.length)
  return analyzeWithRetry(env, input, [{ text: mergePrompt }], deadline, chunks.length)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin')
    const cors = corsHeaders(origin, env)
    const url = new URL(request.url)

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return json({ status: 'ok' }, 200, cors)
    }
    if (url.pathname !== '/api/analyze') {
      return json({ error: { code: 'NOT_FOUND', message: 'Nie znaleziono.' } }, 404, cors)
    }
    if (!('Access-Control-Allow-Origin' in cors)) {
      return json(
        { error: { code: 'FORBIDDEN_ORIGIN', message: 'Niedozwolone źródło żądania.' } },
        403,
        cors,
      )
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors })
    }
    if (request.method !== 'POST') {
      return json({ error: { code: 'METHOD', message: 'Dozwolona metoda: POST.' } }, 405, cors)
    }

    try {
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
      if (env.RATE_LIMITER) {
        const { success } = await env.RATE_LIMITER.limit({ key: ip })
        if (!success) {
          throw new HttpError(
            429,
            'RATE_LIMIT',
            'Zbyt wiele analiz w krótkim czasie. Odczekaj minutę i spróbuj ponownie.',
          )
        }
      }
      const input = await readRequest(request)
      const result = await analyzeDocument(env, input)
      return json(result, 200, cors)
    } catch (error) {
      if (error instanceof HttpError) {
        return json(
          { error: { code: error.code, message: error.message, details: error.details } },
          error.status,
          cors,
        )
      }
      return json(
        { error: { code: 'INTERNAL', message: 'Wystąpił nieoczekiwany błąd serwera.' } },
        500,
        cors,
      )
    }
  },
}
