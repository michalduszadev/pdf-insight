import { useCallback, useEffect, useRef, useState } from 'react'
import { AnalyzeError, analyzeDocument } from './api/analyze'
import { Dropzone } from './components/Dropzone'
import { History } from './components/History'
import { JsonPreview } from './components/JsonPreview'
import { ResultView } from './components/ResultView'
import { ErrorState, LoadingState, type LoadingStage } from './components/StatusStates'
import { clearHistory, loadHistory, saveToHistory, type HistoryEntry } from './lib/history'
import { hasPdfSignature, validatePdfFile, type FileValidationError } from './lib/validation'
import type { Analysis } from './lib/schema'

type State =
  | { status: 'idle' }
  | { status: 'loading'; stage: LoadingStage; fileName: string }
  | { status: 'error'; message: string; canRetry: boolean }
  | { status: 'done'; result: Analysis }

const VALIDATION_MESSAGE: Record<FileValidationError, string> = {
  'not-pdf': 'Wybrany plik nie jest dokumentem PDF. Wybierz plik z rozszerzeniem .pdf.',
  'too-large': 'Plik jest za duży. Maksymalny rozmiar to 10 MB.',
  empty: 'Wybrany plik jest pusty.',
}

export default function App() {
  const [state, setState] = useState<State>({ status: 'idle' })
  const [lastFile, setLastFile] = useState<File | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory())

  const analyze = useCallback(async (file: File) => {
    setLastFile(file)
    const validationError = validatePdfFile(file)
    if (validationError) {
      setState({ status: 'error', message: VALIDATION_MESSAGE[validationError], canRetry: false })
      return
    }

    setState({ status: 'loading', stage: 'reading', fileName: file.name })
    let extracted
    try {
      if (!(await hasPdfSignature(file))) {
        setState({ status: 'error', message: VALIDATION_MESSAGE['not-pdf'], canRetry: false })
        return
      }
      // pdf.js is heavy (~1 MB): load it only when the user actually picks a file.
      const { extractPdfText } = await import('./lib/pdf')
      extracted = await extractPdfText(file)
    } catch {
      setState({
        status: 'error',
        message: 'Nie udało się odczytać pliku. Może być uszkodzony lub zabezpieczony hasłem.',
        canRetry: false,
      })
      return
    }

    if (
      extracted.pagesWithoutText.length === extracted.pages &&
      extracted.pageImages.length === 0
    ) {
      setState({
        status: 'error',
        message:
          'Ten PDF nie zawiera warstwy tekstowej, a jego stron nie udało się odczytać jako obrazów. Spróbuj innego pliku.',
        canRetry: false,
      })
      return
    }

    setState({ status: 'loading', stage: 'analyzing', fileName: file.name })
    try {
      const result = await analyzeDocument({
        fileName: file.name,
        pages: extracted.pages,
        text: extracted.text,
        pagesWithoutText: extracted.pagesWithoutText,
        truncated: extracted.truncated,
        pageImages: extracted.pageImages,
      })
      setHistory(saveToHistory(result))
      setState({ status: 'done', result })
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof AnalyzeError ? error.message : 'Wystąpił nieoczekiwany błąd.',
        canRetry: error instanceof AnalyzeError ? error.retryable : true,
      })
    }
  }, [])

  const reset = () => setState({ status: 'idle' })

  // Move keyboard / screen-reader focus to the new content when the result is shown.
  const resultHeadingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (state.status === 'done') resultHeadingRef.current?.focus()
  }, [state])

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <button
            type="button"
            onClick={reset}
            className="text-xl font-extrabold tracking-tight text-slate-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300"
          >
            PDF <span className="text-indigo-700">Insight</span>
          </button>
          <span className="hidden text-sm text-slate-600 sm:block">
            Podsumowanie i dane strukturalne z PDF
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {state.status === 'idle' && (
          <>
            <h1 className="mb-2 text-2xl font-bold text-slate-900 sm:text-3xl">
              Przeanalizuj dokument PDF
            </h1>
            <p className="mb-6 text-slate-700">
              Wgraj umowę, fakturę, ofertę lub raport. W kilka sekund otrzymasz krótkie
              podsumowanie, najważniejsze punkty, kwoty, daty i dane w formacie JSON.
            </p>
            <Dropzone onFile={(file) => void analyze(file)} />
            <p className="mt-4 rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              <strong>Prywatność:</strong> tekst z pliku jest odczytywany w Twojej przeglądarce i
              wysyłany do zewnętrznego API AI (Google Gemini) wyłącznie w celu analizy. Strony bez
              tekstu (skany) są wysyłane jako obrazy, żeby AI mogło je odczytać. Nie wgrywaj
              dokumentów zawierających dane, których nie chcesz udostępniać.
            </p>
          </>
        )}

        {state.status === 'loading' && (
          <LoadingState stage={state.stage} fileName={state.fileName} />
        )}

        {state.status === 'error' && (
          <ErrorState
            message={state.message}
            canRetry={state.canRetry && lastFile !== null}
            onRetry={() => lastFile && void analyze(lastFile)}
            onReset={reset}
          />
        )}

        {state.status === 'done' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1
                ref={resultHeadingRef}
                tabIndex={-1}
                className="text-2xl font-bold text-slate-900 focus:outline-none"
              >
                Wynik analizy
              </h1>
              <button type="button" onClick={reset} className="btn-secondary">
                Analizuj kolejny plik
              </button>
            </div>
            <ResultView result={state.result} />
            <JsonPreview result={state.result} />
          </div>
        )}

        {state.status !== 'loading' && (
          <History
            entries={history}
            onSelect={(entry) => setState({ status: 'done', result: entry.result })}
            onClear={() => {
              clearHistory()
              setHistory([])
            }}
          />
        )}
      </main>

      <footer className="mx-auto max-w-4xl px-4 pb-8 text-sm text-slate-500 sm:px-6">
        Wyniki generuje AI i mogą zawierać błędy. Zweryfikuj kluczowe informacje w dokumencie.
      </footer>
    </div>
  )
}
