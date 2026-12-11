export const MAX_FILE_BYTES = 10 * 1024 * 1024

export type FileValidationError = 'not-pdf' | 'too-large' | 'empty'

/** Cheap checks done before pdf.js is even loaded. */
export function validatePdfFile(file: File): FileValidationError | null {
  const looksLikePdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  if (!looksLikePdf) return 'not-pdf'
  if (file.size === 0) return 'empty'
  if (file.size > MAX_FILE_BYTES) return 'too-large'
  return null
}

/**
 * Checks the "%PDF-" magic bytes so a renamed file is rejected before parsing.
 * The PDF spec tolerates some bytes before the header, so the first 1 KB is searched.
 */
export async function hasPdfSignature(file: File): Promise<boolean> {
  const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  return String.fromCharCode(...header).includes('%PDF-')
}
