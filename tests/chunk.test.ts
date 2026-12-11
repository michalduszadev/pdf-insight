import { describe, expect, it } from 'vitest'
import { splitIntoChunks } from '../worker/src/chunk'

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
