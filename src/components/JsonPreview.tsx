import { useState } from 'react'
import { downloadJson, toJson } from '../lib/download'
import type { Analysis } from '../lib/schema'

export function JsonPreview({ result }: { result: Analysis }) {
  const [copied, setCopied] = useState(false)
  const json = toJson(result)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold tracking-wide text-slate-600 uppercase">Dane JSON</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={copy} className="btn-secondary">
            {copied ? 'Skopiowano' : 'Kopiuj'}
          </button>
          <button type="button" onClick={() => downloadJson(result)} className="btn-primary">
            Pobierz .json
          </button>
        </div>
      </div>
      <pre
        tabIndex={0}
        aria-label="Podgląd danych JSON"
        className="max-h-96 overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-relaxed text-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300"
      >
        <code>{json}</code>
      </pre>
    </section>
  )
}
