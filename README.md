# PDF Insight

Aplikacja webowa, która wczytuje plik PDF, tworzy jego krótkie podsumowanie i zamienia treść w uporządkowane dane JSON.

**Demo:** https://michalduszadev.github.io/pdf-insight/

![Zrzut ekranu PDF Insight](docs/screenshot.jpg)

## Jak to działa

1. **Wgranie PDF:** drag & drop lub wybór pliku. Walidacja: tylko PDF (rozszerzenie/MIME + sygnatura `%PDF-`), maks. 10 MB.
2. **Odczyt tekstu:** `pdf.js` wyciąga tekst **w przeglądarce**. Strony bez warstwy tekstowej (skany, maks. 5) są renderowane do JPEG i wysyłane razem z tekstem, a model multimodalny odczytuje je jak OCR (F-10). Wynik pokazuje, które strony odczytano z obrazu.
3. **Analiza AI:** tekst trafia do Cloudflare Workera, który wywołuje Gemini z wymuszonym schematem JSON, waliduje odpowiedź (Zod) i przy błędzie raz ponawia zapytanie z opisem błędów. Długi tekst (> 60 tys. znaków) jest dzielony na fragmenty po granicach stron, fragmenty są analizowane równolegle, a jedno dodatkowe wywołanie łączy ich wyniki w jedną analizę (F-08, map-reduce).
4. **Wynik:** czytelny widok (podsumowanie, punkty, organizacje, osoby, kwoty, daty, słowa kluczowe), podgląd JSON, kopiowanie i pobranie pliku `.json`. Ostatnie 5 analiz zapisuje się lokalnie w przeglądarce.

## Architektura

```
React SPA (GitHub Pages)  ──POST /api/analyze──▶  Cloudflare Worker  ──▶  Gemini API
  pdf.js: PDF → tekst                               klucz w wrangler secret
  Zod: walidacja przed wyświetleniem                CORS, limity, rate limit
                                                    prompt + JSON schema + Zod + 1 retry
```

```
src/
  api/          klient HTTP do Workera (timeout, mapowanie błędów na komunikaty PL)
  components/   Dropzone, StatusStates (ładowanie/błąd), ResultView, JsonPreview, History
  lib/          schema.ts (Zod, wspólny dla frontu i Workera), pdf.ts, validation.ts, history.ts, download.ts
worker/src/     index.ts (endpoint), prompt.ts (system prompt + JSON schema dla modelu)
tests/          testy jednostkowe schematu (Vitest)
```

### Kluczowe decyzje

| Decyzja                                                                                                                   | Uzasadnienie                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare Workers** jako backend                                                                                       | darmowy plan, brak cold startu (wynik w < 30 s), sekrety, wbudowany rate limiting, działa bez opieki                                                                                                |
| **Gemini 3.5 Flash-Lite** (`GEMINI_MODEL`), zapasowo **Gemini 3.8 Flash** (`GEMINI_FALLBACK_MODEL`), `thinkingLevel: low` | darmowy limit API, natywny tryb JSON z `responseJsonSchema`; Flash-Lite odpowiada dla 12-stronicowej umowy w ok. 4–5 s (3.8 Flash: 20–38 s, za blisko limitu 30 s z DoD) przy porównywalnej jakości |
| **Ekstrakcja tekstu w przeglądarce**                                                                                      | do API trafia tylko tekst, a nie plik: mniejszy payload i mniej danych poza urządzeniem                                                                                                             |
| **Jeden schemat Zod** dla frontu i Workera                                                                                | jedno źródło prawdy; walidacja na serwerze (z retry) i ponownie na kliencie przed renderem                                                                                                          |
| **`fileName` i `pages` ustawia kod, nie model**                                                                           | to fakty znane bez AI, więc nie ma miejsca na halucynację                                                                                                                                           |
| **Normalizacja przed walidacją** (`worker/src/normalize.ts`)                                                              | deterministycznie przycina listy, usuwa duplikaty, poprawia kody walut i odrzuca nieprawidłowe daty. Niczego nie dopisuje, a jeden zły element nie wywołuje wolnego retry                           |
| **Brak routera + `404.html`**                                                                                             | jeden widok; build kopiuje `index.html` do `404.html`, więc każda podścieżka pod `/pdf-insight/` otwiera aplikację zamiast strony 404 GitHuba                                                       |
| **OCR przez model multimodalny** zamiast biblioteki OCR (F-10)                                                            | Gemini czyta obrazy stron, więc nie trzeba ładować np. `tesseract.js` z dziesiątkami MB danych językowych; renderowanie stron robi już załadowany `pdf.js`                                          |
| **Map-reduce dla długich dokumentów** (F-08)                                                                              | fragmenty analizowane równolegle mieszczą się w budżecie czasu; ten sam schemat Zod i ta sama walidacja dla fragmentów i wyniku końcowego                                                           |
| `pdf.js` ładowany dynamicznie                                                                                             | ok. 1,7 MB pobiera się dopiero po wybraniu pliku; start strony jest szybki                                                                                                                          |

### Bezpieczeństwo

- **Klucz API wyłącznie w sekretach Workera** (`wrangler secret put`). Nie ma go w kodzie frontendu ani w historii Git. `.env*` i `.dev.vars` są w `.gitignore`; w repo są tylko pliki `*.example`.
- **CORS** dopuszcza wyłącznie `https://michalduszadev.github.io` (lista w `ALLOWED_ORIGINS`). Żądania z innych źródeł dostają 403.
- **Limity:** 10 analiz/min na IP (Cloudflare Rate Limiting), maks. 10 MB pliku (front), maks. 8 MB body (tekst + do 5 obrazów stron) i 370 tys. znaków tekstu (Worker). Budżet czasu całego żądania to 45 s (pojedyncze wywołanie AI maks. 20 s), więc ponowienia i model zapasowy nigdy nie przekraczają 60-sekundowego timeoutu przeglądarki.
- **Prompt injection:** polecenia są tylko w instrukcji systemowej, a tekst PDF jest w ogranicznikach z losowym ID i opisany jako niezaufane dane. Wynik jest ograniczony schematem JSON i walidowany. Plik testowy zawiera ukryty (biały, 5 pt) tekst z poleceniem dla AI; aplikacja go ignoruje.
- **Brak wstrzykiwania surowego HTML.** Wszystko jest renderowane przez JSX, więc React escapuje treść.
- Użytkownik jest informowany, że **tekst pliku trafia do zewnętrznego API AI**.

## Uruchomienie lokalne

Wymagania: Node.js 22+, konto Cloudflare (dla Workera), klucz Gemini API (https://aistudio.google.com/apikey).

```bash
npm install

# 1) Worker (API) na http://localhost:8787
cp worker/.dev.vars.example worker/.dev.vars   # wpisz GEMINI_API_KEY
npm run worker:dev

# 2) Frontend na http://localhost:5173/pdf-insight/
cp .env.example .env.local                      # VITE_API_URL=http://localhost:8787
npm run dev
```

Skrypty: `npm run lint`, `npm run format:check`, `npm test`, `npm run build` (zawiera `tsc -b`, czyli typecheck frontu i Workera).

### Zmienne środowiskowe

| Zmienna                                 | Gdzie                                                       | Opis                              |
| --------------------------------------- | ----------------------------------------------------------- | --------------------------------- |
| `VITE_API_URL`                          | `.env.local` / GitHub → Settings → Variables                | adres Workera (nie jest sekretem) |
| `GEMINI_API_KEY`                        | `worker/.dev.vars` lokalnie, `wrangler secret` na produkcji | klucz Gemini (**sekret**)         |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | `worker/wrangler.toml`                                      | modele Gemini                     |
| `ALLOWED_ORIGINS`                       | `worker/wrangler.toml`, lokalnie `worker/.dev.vars`         | dozwolone originy (CORS)          |

### Deploy

- **Frontend:** GitHub Actions (`.github/workflows/deploy.yml`): lint → format check → testy → build (typecheck) → deploy na GitHub Pages przy każdym push do `main`.
- **Worker:** `npx wrangler secret put GEMINI_API_KEY --config worker/wrangler.toml` (jednorazowo), potem `npm run worker:deploy`.

## Znane ograniczenia

- **OCR obejmuje maks. 5 stron-skanów.** Kolejne skany są pomijane z ostrzeżeniem. Odczyt z obrazu może zawierać błędy, dlatego wynik oznacza strony odczytane przez OCR. W pliku testowym str. 11 (Aneks nr 1) jest odczytywana: abonament 13 100 PLN od 1.04.2027 i 135 użytkowników trafiają do wyniku.
- **Długie dokumenty:** dzielenie działa do ok. 360 tys. znaków (maks. 6 fragmentów); dłuższy tekst jest przycinany z informacją dla użytkownika. Analiza w częściach zużywa kilka wywołań darmowego limitu Gemini i trwa dłużej (60 stron: ok. 12 s).
- Gemini czasem odpowiada wolno (pojedyncze przebiegi > 20 s). Worker ponawia wtedy na modelu zapasowym w ramach budżetu 45 s, a gdy się nie uda, użytkownik dostaje komunikat z przyciskiem ponowienia.
- **Darmowy limit Gemini** może się wyczerpać przy dużym ruchu. Użytkownik dostaje wtedy komunikat 429 z prośbą o ponowienie, a Worker próbuje modelu zapasowego.
- Sprawdzenie `Origin` chroni przed użyciem API z innych stron w przeglądarce, ale nie przed bezpośrednimi wywołaniami (np. `curl`). Przed nadużyciem chroni rate limit na IP, który w Cloudflare jest liczony per lokalizacja i ostatecznie spójny, więc działa przybliżenie (w teście pierwsze 429 pojawiło się po ok. 40 szybkich żądaniach). Pełną ochronę dałoby uwierzytelnianie lub Turnstile, co wykracza poza zakres zadania.
- Liczba zdań podsumowania jest liczona heurystycznie (z obsługą typowych skrótów, np. „sp. z o.o.”, „r.”, „S.A.”).
- Wyniki generuje AI i mogą zawierać błędy. Interfejs o tym informuje.

## Praca z AI

Zobacz [AI_LOG.md](AI_LOG.md).
