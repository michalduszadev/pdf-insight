import { describe, expect, it } from 'vitest'
import { splitIntoChunks } from '../worker/src/chunk'
import { analyzeRequestSchema } from '../src/lib/schema'

const page = (n: number, length: number) => `--- Strona ${n} ---\n${'a'.repeat(length)}`

describe('splitIntoChunks (F-08)', () => {
  it('keeps a short text as one fragment', () => {
    expect(splitIntoChunks(page(1, 100), 1000)).toEqual([page(1, 100)])
  })

  it('splits on page boundaries without cutting pages', () => {
    const text = [page(1, 400), page(2, 400), page(3, 400)].join('\n\n')
    const chunks = splitIntoChunks(text, 1000)
    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toBe([page(1, 400), page(2, 400)].join('\n\n'))
    expect(chunks[1]).toBe(page(3, 400))
  })

  it('cuts a single oversized page and never exceeds the size', () => {
    const chunks = splitIntoChunks(page(1, 2500), 1000)
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.every((chunk) => chunk.length <= 1000)).toBe(true)
    expect(chunks.join('')).toBe(page(1, 2500))
  })
})

describe('analyzeRequestSchema page images (F-10)', () => {
  const base = {
    fileName: 'a.pdf',
    pages: 2,
    text: 'tekst',
    pagesWithoutText: [2],
    truncated: false,
  }
  const image = (page: number, data = 'QUJD') => ({ page, mimeType: 'image/jpeg', data })

  it('accepts an image of a page without text', () => {
    expect(analyzeRequestSchema.safeParse({ ...base, pageImages: [image(2)] }).success).toBe(true)
  })

  it('rejects images of other pages and non-base64 data', () => {
    expect(analyzeRequestSchema.safeParse({ ...base, pageImages: [image(1)] }).success).toBe(false)
    expect(analyzeRequestSchema.safeParse({ ...base, pageImages: [image(9)] }).success).toBe(false)
    expect(analyzeRequestSchema.safeParse({ ...base, pageImages: [image(2, '!!!')] }).success).toBe(
      false,
    )
  })
})
