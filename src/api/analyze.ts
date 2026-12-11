import {
  analysisSchema,
  apiErrorSchema,
  formatIssues,
  type Analysis,
  type AnalyzeRequest,
} from '../lib/schema'

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
const REQUEST_TIMEOUT_MS = 60_000

export class AnalyzeError extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable: boolean) {
    super(message)
    this.retryable = retryable
  }
}

export async function analyzeDocument(request: AnalyzeRequest): Promise<Analysis> {
  if (!API_URL) {
    throw new AnalyzeError('Brak konfiguracji adresu API (VITE_API_URL).', false)
  }

  let response: Response
  try {
    response = await fetch(`${API_URL}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError'
    throw new AnalyzeError(
      timedOut
        ? 'Analiza trwała zbyt długo. Spróbuj ponownie.'
        : 'Nie udało się połączyć z serwerem. Sprawdź połączenie z internetem.',
      true,
    )
  }

  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const apiError = apiErrorSchema.safeParse(body)
    throw new AnalyzeError(
      apiError.success ? apiError.data.error.message : `Błąd serwera (${response.status}).`,
      response.status >= 500 || response.status === 429,
    )
  }

  // Validate again on the client: nothing is rendered unless it matches the schema.
  const parsed = analysisSchema.safeParse(body)
  if (!parsed.success) {
    throw new AnalyzeError(
      `Odpowiedź serwera jest niezgodna ze schematem (${formatIssues(parsed.error)}).`,
      true,
    )
  }
  return parsed.data
}
