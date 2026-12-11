import type { ReactNode } from 'react'
import type { Analysis } from '../lib/schema'

const TYPE_LABEL: Record<Analysis['document']['type'], string> = {
  faktura: 'Faktura',
  umowa: 'Umowa',
  oferta: 'Oferta',
  raport: 'Raport',
  inne: 'Inny dokument',
}

function formatAmount(value: number, currency: string, language: string): string {
  try {
    return new Intl.NumberFormat(language, { style: 'currency', currency }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency}`
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h3 className="mb-3 text-sm font-semibold tracking-wide text-slate-600 uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Empty() {
  return <p className="text-sm text-slate-500 italic">Brak informacji w dokumencie.</p>
}

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return <Empty />
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item} className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-800">
          {item}
        </li>
      ))}
    </ul>
  )
}

export function ResultView({ result }: { result: Analysis }) {
  const { document: doc } = result
  const ocrPages = result.meta?.ocrPages ?? []
  // Scans that were not read from images (over the OCR page limit) are still a gap in the data.
  const pagesWithoutText = (result.meta?.pagesWithoutText ?? []).filter(
    (page) => !ocrPages.includes(page),
  )
  const chunks = result.meta?.chunks ?? 1
  const truncated = result.meta?.truncated ?? false
  const upToPage = result.meta?.analyzedUpToPage

  return (
    <div className="space-y-4">
      <header className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-800">
            {TYPE_LABEL[doc.type]}
          </span>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
            {doc.pages} {doc.pages === 1 ? 'strona' : 'stron(y)'}
          </span>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">
            język: {doc.language}
          </span>
          {doc.date && (
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">{doc.date}</span>
          )}
        </div>
        <h2 className="mt-3 text-xl font-bold break-words text-slate-900">
          {doc.title ?? doc.fileName}
        </h2>
        <p className="mt-1 text-sm break-all text-slate-500">{doc.fileName}</p>
      </header>

      {(ocrPages.length > 0 || (chunks > 1 && !truncated)) && (
        <div role="note" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sky-900">
          {ocrPages.length > 0 && (
            <p>
              <strong>OCR:</strong>{' '}
              {ocrPages.length === 1
                ? `strona ${ocrPages.join('')} to skan bez warstwy tekstowej, więc jej treść AI odczytało z obrazu strony.`
                : `strony ${ocrPages.join(', ')} to skany bez warstwy tekstowej, więc ich treść AI odczytało z obrazów stron.`}{' '}
              Dane z tych stron warto zweryfikować z oryginałem.
            </p>
          )}
          {chunks > 1 && !truncated && (
            <p>
              <strong>Długi dokument:</strong> przeanalizowano go w {chunks} częściach, a wyniki
              połączono w jedną analizę.
            </p>
          )}
        </div>
      )}

      {(pagesWithoutText.length > 0 || truncated) && (
        <div
          role="note"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
        >
          {pagesWithoutText.length > 0 && (
            <p>
              <strong>Uwaga:</strong>{' '}
              {pagesWithoutText.length === 1
                ? `strona ${pagesWithoutText.join('')} nie ma warstwy tekstowej (prawdopodobnie skan) i przekracza limit stron odczytywanych z obrazu, więc jej treść nie została przeanalizowana.`
                : `strony ${pagesWithoutText.join(', ')} nie mają warstwy tekstowej (prawdopodobnie skany) i przekraczają limit stron odczytywanych z obrazu, więc ich treść nie została przeanalizowana.`}
            </p>
          )}
          {truncated && (
            <p>
              <strong>Uwaga:</strong> dokument jest bardzo długi, więc przeanalizowano tylko jego
              początek
              {upToPage ? ` (strony 1–${upToPage} z ${doc.pages})` : ''}
              {chunks > 1 ? `, podzielony na ${chunks} części` : ''}. Dalsza część nie została
              uwzględniona.
            </p>
          )}
        </div>
      )}

      <Section title="Podsumowanie">
        <p className="leading-relaxed text-slate-800">{result.summary}</p>
      </Section>

      <Section title="Najważniejsze punkty">
        <ul className="list-disc space-y-1 pl-5 text-slate-800">
          {result.keyPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </Section>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Organizacje">
          <Chips items={result.entities.organizations} />
        </Section>
        <Section title="Osoby">
          <Chips items={result.entities.people} />
        </Section>
      </div>

      <Section title="Kwoty">
        {result.amounts.length === 0 ? (
          <Empty />
        ) : (
          <ul className="divide-y divide-slate-100">
            {result.amounts.map((amount, index) => (
              <li
                key={`${amount.value}-${amount.currency}-${index}`}
                className="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <span className="text-slate-700">{amount.context}</span>
                <span className="font-semibold whitespace-nowrap text-slate-900 tabular-nums">
                  {formatAmount(amount.value, amount.currency, doc.language)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Daty">
        {result.dates.length === 0 ? (
          <Empty />
        ) : (
          <ul className="divide-y divide-slate-100">
            {result.dates.map((date, index) => (
              <li
                key={`${date.date}-${index}`}
                className="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <time dateTime={date.date} className="font-semibold text-slate-900 tabular-nums">
                  {date.date}
                </time>
                <span className="text-slate-700">{date.context}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Słowa kluczowe">
        <Chips items={result.keywords} />
      </Section>
    </div>
  )
}
