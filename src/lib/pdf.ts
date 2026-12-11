import { getDocument, GlobalWorkerOptions, type PDFPageProxy } from 'pdfjs-dist'
// `?url` makes Vite emit the worker as an asset and return its final URL, including the
// `/pdf-insight/` base path, which is what breaks most pdf.js setups on GitHub Pages.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

/** Upper bound of text sent to the API (must stay below the Worker's MAX_TEXT_CHARS). */
export const MAX_TEXT_CHARS = 360_000
/** F-10: at most this many scanned pages are sent to the AI as images (OCR). */
export const MAX_OCR_PAGES = 5
/** Rendered page width in px: enough for small print, small enough for a fast upload. */
const OCR_MAX_WIDTH = 1600
/** Base64 size limit per image (must match the request schema). */
const MAX_IMAGE_BASE64 = 1_400_000
/** A page with no extracted characters at all has no text layer (e.g. a scan). */
const MIN_PAGE_CHARS = 1

export interface PageImage {
  page: number
  mimeType: 'image/jpeg'
  data: string
}

export interface ExtractedPdf {
  pages: number
  text: string
  pagesWithoutText: number[]
  truncated: boolean
  /** JPEG images of scanned pages, read by the multimodal model instead of an OCR library. */
  pageImages: PageImage[]
}

/** Renders a page to a JPEG (base64, no data-URL prefix). Returns null if it is too large. */
async function renderPageImage(page: PDFPageProxy): Promise<string | null> {
  const scale = Math.min(2, OCR_MAX_WIDTH / page.getViewport({ scale: 1 }).width)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  try {
    await page.render({ canvas, viewport, background: 'white' }).promise
    for (const quality of [0.75, 0.5]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality)
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
      if (base64.length <= MAX_IMAGE_BASE64) return base64
    }
    return null
  } finally {
    // Free the bitmap memory right away (scans can be large).
    canvas.width = 0
    canvas.height = 0
  }
}

export async function extractPdfText(file: File): Promise<ExtractedPdf> {
  const data = new Uint8Array(await file.arrayBuffer())
  const loadingTask = getDocument({ data })
  const pdf = await loadingTask.promise
  try {
    const pageTexts: string[] = []
    const pagesWithoutText: number[] = []
    const pageImages: PageImage[] = []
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
      if (pageText.length < MIN_PAGE_CHARS) {
        pagesWithoutText.push(pageNumber)
        if (pageImages.length < MAX_OCR_PAGES) {
          // A failed render only means this page is not OCR-ed; the rest still works.
          const data = await renderPageImage(page).catch(() => null)
          if (data) pageImages.push({ page: pageNumber, mimeType: 'image/jpeg', data })
        }
      }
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
      pageImages,
    }
  } finally {
    await loadingTask.destroy()
  }
}
