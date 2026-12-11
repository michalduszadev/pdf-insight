export type LoadingStage = 'reading' | 'analyzing'

const STAGE_LABEL: Record<LoadingStage, string> = {
  reading: 'Odczytuję tekst z pliku PDF…',
  analyzing: 'AI analizuje dokument. To zwykle trwa 5–20 sekund…',
}

export function LoadingState({ stage, fileName }: { stage: LoadingStage; fileName: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center"
    >
      <span
        aria-hidden="true"
        className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600"
      />
      <p className="font-semibold text-slate-900">{STAGE_LABEL[stage]}</p>
      <p className="max-w-full truncate text-sm text-slate-600">{fileName}</p>
      <ol className="flex gap-2 text-xs font-medium" aria-label="Postęp">
        <li className="rounded-full bg-indigo-600 px-3 py-1 text-white">1. Odczyt</li>
        <li
          className={`rounded-full px-3 py-1 ${stage === 'analyzing' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'}`}
        >
          2. Analiza AI
        </li>
      </ol>
    </div>
  )
}

interface ErrorStateProps {
  message: string
  canRetry: boolean
  onRetry: () => void
  onReset: () => void
}

export function ErrorState({ message, canRetry, onRetry, onReset }: ErrorStateProps) {
  return (
    <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-8 text-center">
      <p className="text-lg font-semibold text-red-800">Nie udało się przeanalizować dokumentu</p>
      <p className="mt-2 text-red-800">{message}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {canRetry && (
          <button type="button" onClick={onRetry} className="btn-primary">
            Spróbuj ponownie
          </button>
        )}
        <button type="button" onClick={onReset} className="btn-secondary">
          Wybierz inny plik
        </button>
      </div>
    </div>
  )
}
