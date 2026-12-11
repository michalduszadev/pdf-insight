import { z } from 'zod'

/**
 * Single source of truth for the analysis result.
 * Imported by the React app (validation before render) and by the Cloudflare Worker
 * (validation of the LLM response + one retry), so both sides agree on the contract.
 */

export const DOCUMENT_TYPES = ['faktura', 'umowa', 'oferta', 'raport', 'inne'] as const

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data musi być w formacie ISO 8601 (RRRR-MM-DD)')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
  }, 'Nieistniejąca data')

// Abbreviations that end with a dot but do not end a sentence (Polish + English).
const ABBREVIATIONS =
  /\b(sp\. z o\.o|z o\.o|S\.A|sp\. j|sp\. k|m\.in|np|tj|tzn|ok|ul|nr|r|zł|godz|pkt|ust|art|poz|zał|tys|mln|mld|wg|ww|jw|prof|dr|inż|mgr|św|al|pl|e\.g|i\.e|etc|vs|Inc|Ltd|Co|No)\./gi

// Abbreviations that may also END a sentence, e.g. "…zawarta 12.03.2026 r. Wykonawca…".
// Followed by a capital letter (or the end of the text), their last dot is a sentence end.
const SENTENCE_FINAL_ABBREVIATIONS =
  /\b(sp\. z o\.o|z o\.o|S\.A|sp\. j|sp\. k|r|zł|tys|mln|mld|etc|Inc|Ltd)\.(?=\s+[A-ZĄĆĘŁŃÓŚŹŻ„"]|\s*$)/g
const KEPT_DOT = '\u0000'

/** Counts sentences, ignoring common abbreviations and decimal numbers. */
export function countSentences(text: string): number {
  const normalized = text
    .replace(
      SENTENCE_FINAL_ABBREVIATIONS,
      (match) => `${match.slice(0, -1).replace(/\./g, '')}${KEPT_DOT}`,
    )
    .replace(ABBREVIATIONS, (match) => match.replace(/\./g, ''))
    .replaceAll(KEPT_DOT, '.')
    .replace(/(\d)\.(\d)/g, '$1$2')
    .trim()
  if (!normalized) return 0
  const parts = normalized.split(/[.!?…]+(?=\s|$)/).filter((part) => part.trim().length > 0)
  return parts.length
}

export const analysisSchema = z.object({
  document: z.object({
    fileName: z.string().min(1),
    pages: z.number().int().nonnegative(),
    language: z.string().regex(/^[a-z]{2}$/, 'Język musi być kodem ISO 639-1, np. "pl"'),
    type: z.enum(DOCUMENT_TYPES),
    title: z.string().min(1).nullable(),
    date: isoDate.nullable(),
  }),
  summary: z
    .string()
    .min(1)
    .refine((value) => {
      const count = countSentences(value)
      return count >= 3 && count <= 5
    }, 'Podsumowanie musi mieć od 3 do 5 zdań'),
  keyPoints: z.array(z.string().min(1)).min(3).max(7),
  entities: z.object({
    organizations: z.array(z.string().min(1)),
    people: z.array(z.string().min(1)),
  }),
  amounts: z.array(
    z.object({
      value: z.number().finite(),
      currency: z.string().regex(/^[A-Z]{3}$/, 'Waluta musi być kodem ISO 4217, np. "PLN"'),
      context: z.string().min(1),
    }),
  ),
  dates: z.array(
    z.object({
      date: isoDate,
      context: z.string().min(1),
    }),
  ),
  keywords: z.array(z.string().min(1)),
  // Extra field (the brief allows adding fields): pages without a text layer, e.g. scans.
  meta: z
    .object({
      pagesWithoutText: z.array(z.number().int().positive()),
      truncated: z.boolean(),
      // F-10: scanned pages that were read from images by the multimodal model (OCR).
      ocrPages: z.array(z.number().int().positive()).optional(),
      // F-08: number of fragments a long document was split into (1 = no split).
      chunks: z.number().int().positive().optional(),
      // Last page included in the analysis when a very long text was truncated.
      analyzedUpToPage: z.number().int().positive().optional(),
    })
    .optional(),
})

export type Analysis = z.infer<typeof analysisSchema>

/** Request sent from the browser to the Worker. */
export const analyzeRequestSchema = z
  .object({
    fileName: z.string().min(1).max(255),
    pages: z.number().int().positive().max(2000),
    text: z.string().min(1),
    pagesWithoutText: z.array(z.number().int().positive()).max(2000),
    truncated: z.boolean(),
    // F-10: JPEG images (base64) of scanned pages, read by the model instead of OCR libraries.
    pageImages: z
      .array(
        z.object({
          page: z.number().int().positive(),
          mimeType: z.literal('image/jpeg'),
          data: z
            .string()
            .min(1)
            .max(1_400_000)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'data musi być w base64'),
        }),
      )
      .max(5, 'maks. 5 obrazów stron')
      .default([]),
  })
  .refine(
    (request) =>
      request.pageImages.every(
        (image) => image.page <= request.pages && request.pagesWithoutText.includes(image.page),
      ),
    {
      message: 'obraz może dotyczyć tylko strony bez tekstu z tego dokumentu',
      path: ['pageImages'],
    },
  )

export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>

/** Error body returned by the Worker. */
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.string().optional() }),
})

/** Human-readable list of validation problems (used in the retry prompt and in the UI). */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 10)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}
