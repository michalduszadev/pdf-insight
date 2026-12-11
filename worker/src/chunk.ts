/** F-08: fragment size for long documents; a 60k-character fragment takes about 5 s on Flash-Lite. */
export const CHUNK_CHARS = 60_000

/**
 * Splits extracted text into fragments of at most `size` characters, on page boundaries
 * ("--- Strona N ---" markers) where possible, so a page is not cut in the middle.
 */
export function splitIntoChunks(text: string, size = CHUNK_CHARS): string[] {
  if (text.length <= size) return [text]
  const pages = text.split(/\n\n(?=--- Strona \d+ ---)/)
  const chunks: string[] = []
  let current = ''
  for (const page of pages) {
    if (current && current.length + page.length + 2 > size) {
      chunks.push(current)
      current = ''
    }
    let rest = page
    // A single page longer than the fragment size is cut into fixed-size pieces.
    while (rest.length > size) {
      chunks.push(rest.slice(0, size))
      rest = rest.slice(size)
    }
    current = current ? `${current}\n\n${rest}` : rest
  }
  if (current) chunks.push(current)
  return chunks
}
