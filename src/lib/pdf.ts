import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
// `?url` makes Vite emit the worker as an asset and return its final URL, including the
// `/pdf-insight/` base path, which is what breaks most pdf.js setups on GitHub Pages.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

/** Upper bound of text sent to the API (must stay below the Worker's MAX_TEXT_CHARS). */
export const MAX_TEXT_CHARS = 240_000
/** A page with fewer characters than this is treated as having no text layer (e.g. a scan). */
const MIN_PAGE_CHARS = 20

export interface ExtractedPdf {
  pages: number
  text: string
  pagesWithoutText: number[]
  truncated: boolean
}

export async function extractPdfText(file: File): Promise<ExtractedPdf> {
  const data = new Uint8Array(await file.arrayBuffer())
  const loadingTask = getDocument({ data })
  const pdf = await loadingTask.promise
  try {
    const pageTexts: string[] = []
    const pagesWithoutText: number[] = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      let pageText = ''
      for (const item of content.items) {
        if ('str' in item) {
          pageText += item.str
          pageText += item.hasEOL ? '\n' : ' '
        }
      }
      pageText = pageText.replace(/[ \t]+/g, ' ').trim()
      if (pageText.length < MIN_PAGE_CHARS) pagesWithoutText.push(pageNumber)
      pageTexts.push(`--- Strona ${pageNumber} ---\n${pageText}`)
      page.cleanup()
    }
    const fullText = pageTexts.join('\n\n')
    const truncated = fullText.length > MAX_TEXT_CHARS
    return {
      pages: pdf.numPages,
      text: truncated ? fullText.slice(0, MAX_TEXT_CHARS) : fullText,
      pagesWithoutText,
      truncated,
    }
  } finally {
    await loadingTask.destroy()
  }
}
