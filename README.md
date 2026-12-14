# Spendwise

A small, private expense tracker backed by a local SQLite database. No accounts, no cloud, no build
step — a single Python file serves the app and stores everything on your machine.

![stack](https://img.shields.io/badge/stack-HTML%20%2B%20CSS%20%2B%20vanilla%20JS%20%2B%20SQLite-4f46e5)

## Features

- **Quick entry** — amount, date, category, and an optional note.
- **Monthly overview** — total spent, budget remaining with a progress bar, daily average, and top category.
- **Budget tracking** — set a monthly budget; the bar turns amber near the limit and red when you go over.
- **Charts** — category donut and a six-month trend, built with plain CSS/SVG (no chart library).
- **Find anything** — filter by month, category, or free-text search across notes and categories.
- **Scan a bill** — upload a photo or PDF; a local OCR reader fills the amount, date, vendor, and
  category for you to review before saving. English and German bills are supported.
- **Edit and undo delete** — edit in place, delete with a seven-second undo.
- **CSV import/export** — back up your ledger or bring in data from another tracker.
- **Multiple currencies** — USD, EUR, GBP, INR, JPY, CAD, AUD, SGD.
- **Light and dark themes** — follows your system preference, with a manual toggle.
- **Responsive** — works from small phones to wide desktops.
- **Sample data** — load a demo ledger from the empty state to explore.
- **Offline-tolerant** — if the local server is unavailable, the app keeps working from a browser
  cache and syncs back when the database returns.

## Run it

```bash
PY=/Users/abhirupgupta/miniconda/envs/deep_learning/bin/python
cd expense_tracker
$PY server.py
```

Then visit <http://127.0.0.1:8000>. The database is created automatically at
`expense_tracker/data/spendwise.db`.

Options:

```bash
$PY server.py --port 4173            # different port
$PY server.py --host 0.0.0.0         # expose on your network (only if you trust it)
$PY server.py --db /path/to/file.db  # store the database elsewhere
```

The core app uses only the Python standard library. Bill scanning additionally needs the Tesseract
binary and two Python packages:

```bash
brew install tesseract
brew install tesseract-lang   # German and other language data
/Users/abhirupgupta/miniconda/envs/deep_learning/bin/python -m pip install pytesseract pymupdf
```

If you only need German, you can instead download `deu.traineddata` from
[tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) into Tesseract's `tessdata` folder.
Check what is installed with `tesseract --list-langs`; scanning uses `eng+deu` when both are present.

OCR runs entirely on this machine — bill images are sent only to the local server and are not stored.
Supported uploads are PNG, JPEG, WebP, and PDF. An iPhone HEIC photo may need converting to JPEG first.

### First run and existing data

On first load, any expenses already saved in the browser (`localStorage`) are copied into SQLite once.
After that, SQLite is the source of truth; `localStorage` is just a fast cache so the page can paint
before the API responds.

If the server is stopped and you add expenses, they are saved in the browser and marked dirty. The
next time the app can reach the server, that snapshot is replayed into SQLite automatically.

## Bill scanning

Click **Scan a bill**, choose a photo or PDF, and the form is prefilled for review. Nothing is saved
until you press **Add expense**.

- **Languages:** English and German, using Tesseract's `eng+deu` models when installed.
- **Totals:** recognises labels such as `Total`, `Amount due`, `Gesamtbetrag`, `Endbetrag`,
  `Rechnungsbetrag`, `Summe`, `Zahlbetrag`, and `Zu zahlen`, while avoiding `Subtotal`,
  `Zwischensumme`, `MwSt`/`USt`, `Rabatt`, `Pfand`, and cash-change lines.
- **Dates:** recognises `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY`, and month names in English and German
  (`14. Dezember 2026`, `3. März 2026`). Due dates are ranked below invoice dates.
- **Numbers:** handles both `1,234.56` and `1.234,56`, including German thousands separators.
- **Extras:** guesses the vendor for the note, maps German and English vendor keywords to categories,
  and reports EUR when the bill shows `€` or `EUR`.

The scan is a suggestion, not a guarantee — handwritten or crumpled receipts and unusual layouts can
be misread, so review the amount and date before saving.

The scanning and the OCR can be improved if we use a Visual Language model instead of using `Tesseract` which is a LSTM based neural network based system.

## API

| Method   | Path                 | Purpose                                  |
| -------- | -------------------- | ---------------------------------------- |
| `GET`    | `/api/health`        | Liveness check                           |
| `GET`    | `/api/state`         | All expenses plus settings               |
| `POST`   | `/api/expenses`      | Create one expense                       |
| `PUT`    | `/api/expenses/:id`  | Update one expense                       |
| `DELETE` | `/api/expenses/:id`  | Delete one expense                       |
| `DELETE` | `/api/expenses`      | Delete all expenses                      |
| `POST`   | `/api/expenses/bulk` | Insert many; pass `replace: true` to swap |
| `PUT`    | `/api/settings`      | Update budget, currency, or theme        |
| `POST`   | `/api/scan`          | Read a bill image/PDF (raw body)         |

`POST /api/scan` accepts a raw image or PDF body (for example `Content-Type: image/jpeg`) up to
12 MB, runs local OCR, and returns the fields it found:

```json
{
  "amount": 74.34,
  "date": "2026-03-14",
  "vendor": "CITY ELECTRIC UTILITY",
  "category": "bills",
  "currency": null,
  "language": "en",
  "confidence": 0.95,
  "warnings": [],
  "pages": 1,
  "textPreview": "CITY ELECTRIC UTILITY Invoice Date: ..."
}
```

The scan is only a suggestion: the UI prefills the form and waits for you to confirm. Amounts are
stored to two decimal places, dates as `YYYY-MM-DD`, and all other requests and responses are JSON.
The server binds to `127.0.0.1` by default and has no authentication — it is meant for local use.

## CSV format

Exports look like this:

```csv
date,category,amount,note
2026-12-03,food,63.40,Weekly groceries
2026-12-04,transport,18.40,Train top-up
```

For imports, the only required columns are `date` and `amount`. `category` and `note` are optional
(`description`, `memo`, or `name` also work for the note). Categories can be an id such as `food`
or a name such as `Food & drink`; unknown categories fall back to `Other`.

## Backups

Copy `data/spendwise.db` while the server is stopped, or export a CSV from the app. **Clear all data**
empties the database and resets the budget, so export first if the data matters.

## Structure

```
expense_tracker/
├── index.html      # layout and static markup
├── styles.css      # design tokens, layout, charts, responsive rules
├── app.js          # state, rendering, API client, CSV, bill-scan UI
├── server.py       # static file server + JSON API + SQLite storage
├── bill_scanner.py # local OCR and total/date extraction
├── data/           # created on first run (spendwise.db)
└── README.md
```

The app has no third-party JS dependencies, no framework, and no tracking. The OCR helper is the only
optional Python dependency, and it runs locally.
