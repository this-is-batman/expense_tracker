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
cd expense_tracker
python3 server.py
```

Then visit <http://127.0.0.1:8000>. The database is created automatically at
`expense_tracker/data/spendwise.db`.

Options:

```bash
python3 server.py --port 4173            # different port
python3 server.py --host 0.0.0.0         # expose on your network (only if you trust it)
python3 server.py --db /path/to/file.db  # store the database elsewhere
```

The server uses only the Python standard library, so there is nothing to install.

### First run and existing data

On first load, any expenses already saved in the browser (`localStorage`) are copied into SQLite once.
After that, SQLite is the source of truth; `localStorage` is just a fast cache so the page can paint
before the API responds.

If the server is stopped and you add expenses, they are saved in the browser and marked dirty. The
next time the app can reach the server, that snapshot is replayed into SQLite automatically.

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

Amounts are stored to two decimal places, dates as `YYYY-MM-DD`, and all requests and responses are
JSON. The server binds to `127.0.0.1` by default and has no authentication — it is meant for local use.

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
├── index.html   # layout and static markup
├── styles.css   # design tokens, layout, charts, responsive rules
├── app.js       # state, rendering, API client, CSV, interactions
├── server.py    # static file server + JSON API + SQLite storage
├── data/        # created on first run (spendwise.db)
└── README.md
```

No third-party dependencies, no framework, no tracking.
