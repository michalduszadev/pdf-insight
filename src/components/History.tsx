import type { HistoryEntry } from '../lib/history'

interface HistoryProps {
  entries: HistoryEntry[]
  onSelect: (entry: HistoryEntry) => void
  onClear: () => void
}

export function History({ entries, onSelect, onClear }: HistoryProps) {
  if (entries.length === 0) return null

  return (
    <section aria-labelledby="history-title" className="mt-10">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="history-title" className="text-base font-semibold text-slate-900">
          Ostatnie analizy <span className="font-normal text-slate-500">(zapisane lokalnie)</span>
        </h2>
        <button
          type="button"
          onClick={onClear}
          className="text-sm text-slate-600 underline hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
        >
          Wyczyść
        </button>
      </div>
      <ul className="space-y-2">
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => onSelect(entry)}
              className="flex w-full flex-col items-start gap-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left hover:border-indigo-400 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="font-medium break-words text-slate-900">
                {entry.result.document.title ?? entry.result.document.fileName}
              </span>
              <span className="text-sm whitespace-nowrap text-slate-500">
                {new Date(entry.analyzedAt).toLocaleString('pl-PL')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
