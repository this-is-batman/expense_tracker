#!/usr/bin/env python3
"""Spendwise — local web server with SQLite storage.

Serves the static app and a small JSON API. All expenses and settings live
in data/spendwise.db next to this file. Uses only the Python standard library.

    python3 server.py              # http://127.0.0.1:8000
    python3 server.py --port 4173
    python3 server.py --db /path/to/spendwise.db
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sqlite3
import time
import traceback
import uuid
from datetime import date
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

import bill_scanner

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = BASE_DIR / "data" / "spendwise.db"

CATEGORIES = {"food", "groceries", "transport", "housing", "shopping", "health", "fun", "bills", "other"}
CURRENCIES = {"USD", "EUR", "GBP", "INR", "JPY", "CAD", "AUD", "SGD"}
THEMES = {"auto", "light", "dark"}
DEFAULT_SETTINGS = {"budget": 1000.0, "currency": "EUR", "theme": "auto"}
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_BODY_BYTES = 2 * 1024 * 1024
MAX_UPLOAD_BYTES = 12 * 1024 * 1024
MAX_BULK_EXPENSES = 5000
SCAN_CONTENT_TYPES = ("image/", "application/pdf")

SCHEMA = """
CREATE TABLE IF NOT EXISTS expenses (
    id          TEXT PRIMARY KEY,
    date        TEXT NOT NULL,
    amount      REAL NOT NULL CHECK (amount > 0),
    category    TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);

CREATE TABLE IF NOT EXISTS settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
);
"""


class ApiError(Exception):
    """An error that should be returned to the client as JSON."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class Database:
    """Thin SQLite layer. One connection per operation keeps threads happy."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        return connection

    def _initialize(self) -> None:
        with self.connect() as connection:
            connection.executescript(SCHEMA)
            for key, value in DEFAULT_SETTINGS.items():
                connection.execute(
                    "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                    (key, json.dumps(value)),
                )

    # -- reads ---------------------------------------------------------

    def state(self) -> dict:
        connection = self.connect()
        try:
            rows = connection.execute(
                """
                SELECT id, date, amount, category, note, created_at
                FROM expenses
                ORDER BY date DESC, created_at DESC
                """
            ).fetchall()
            return {
                "expenses": [row_to_expense(row) for row in rows],
                "settings": self._settings(connection),
            }
        finally:
            connection.close()

    def _settings(self, connection: sqlite3.Connection) -> dict:
        values = dict(DEFAULT_SETTINGS)
        for row in connection.execute("SELECT key, value FROM settings"):
            try:
                values[row["key"]] = json.loads(row["value"])
            except (json.JSONDecodeError, TypeError):
                continue

        try:
            budget = float(values["budget"])
        except (TypeError, ValueError):
            budget = DEFAULT_SETTINGS["budget"]

        return {
            "budget": budget,
            "currency": values["currency"] if values["currency"] in CURRENCIES else "USD",
            "theme": values["theme"] if values["theme"] in THEMES else "auto",
        }

    # -- writes --------------------------------------------------------

    def create_expense(self, expense: dict) -> dict:
        connection = self.connect()
        try:
            with connection:
                connection.execute(
                    """
                    INSERT INTO expenses(id, date, amount, category, note, created_at)
                    VALUES (:id, :date, :amount, :category, :note, :createdAt)
                    """,
                    expense,
                )
        except sqlite3.IntegrityError as error:
            raise ApiError(409, "An expense with this id already exists.") from error
        finally:
            connection.close()
        return expense

    def update_expense(self, expense: dict) -> dict:
        connection = self.connect()
        try:
            with connection:
                cursor = connection.execute(
                    """
                    UPDATE expenses
                    SET date = :date, amount = :amount, category = :category, note = :note
                    WHERE id = :id
                    """,
                    expense,
                )
        finally:
            connection.close()
        if cursor.rowcount == 0:
            raise ApiError(404, "Expense not found.")
        return expense

    def delete_expense(self, expense_id: str) -> None:
        connection = self.connect()
        try:
            with connection:
                cursor = connection.execute("DELETE FROM expenses WHERE id = ?", (expense_id,))
        finally:
            connection.close()
        if cursor.rowcount == 0:
            raise ApiError(404, "Expense not found.")

    def bulk_create(self, expenses: list[dict], replace: bool) -> list[dict]:
        connection = self.connect()
        try:
            with connection:
                if replace:
                    connection.execute("DELETE FROM expenses")
                connection.executemany(
                    """
                    INSERT OR REPLACE INTO expenses(id, date, amount, category, note, created_at)
                    VALUES (:id, :date, :amount, :category, :note, :createdAt)
                    """,
                    expenses,
                )
        finally:
            connection.close()
        return expenses

    def clear_expenses(self) -> None:
        connection = self.connect()
        try:
            with connection:
                connection.execute("DELETE FROM expenses")
        finally:
            connection.close()

    def update_settings(self, patch: dict) -> dict:
        connection = self.connect()
        try:
            with connection:
                for key, value in patch.items():
                    connection.execute(
                        """
                        INSERT INTO settings(key, value) VALUES (?, ?)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value
                        """,
                        (key, json.dumps(value)),
                    )
                return self._settings(connection)
        finally:
            connection.close()


def row_to_expense(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "date": row["date"],
        "amount": round(float(row["amount"]), 2),
        "category": row["category"],
        "note": row["note"],
        "createdAt": int(row["created_at"]),
    }


def parse_expense(payload: object, forced_id: str | None = None) -> dict:
    if not isinstance(payload, dict):
        raise ApiError(400, "Expense must be a JSON object.")

    expense_id = forced_id or payload.get("id") or str(uuid.uuid4())
    if not isinstance(expense_id, str) or not expense_id.strip() or len(expense_id) > 100:
        raise ApiError(400, "Invalid expense id.")

    date_value = payload.get("date")
    if not isinstance(date_value, str) or not DATE_PATTERN.match(date_value):
        raise ApiError(400, "Date must use YYYY-MM-DD.")
    try:
        date.fromisoformat(date_value)
    except ValueError as error:
        raise ApiError(400, "Date is not a real calendar date.") from error

    try:
        amount = round(float(payload.get("amount")), 2)
    except (TypeError, ValueError) as error:
        raise ApiError(400, "Amount must be a number.") from error
    if not math.isfinite(amount) or amount <= 0 or amount > 999_999_999:
        raise ApiError(400, "Amount must be greater than 0 and below one billion.")

    category = payload.get("category", "other")
    if category not in CATEGORIES:
        category = "other"

    note = payload.get("note", "")
    if note is None:
        note = ""
    if not isinstance(note, str):
        raise ApiError(400, "Note must be text.")
    note = note.strip()[:200]

    raw_created_at = payload.get("createdAt", payload.get("created_at", int(time.time() * 1000)))
    try:
        created_at = int(raw_created_at)
    except (TypeError, ValueError) as error:
        raise ApiError(400, "createdAt must be an integer.") from error
    if created_at < 0:
        created_at = 0

    return {
        "id": expense_id,
        "date": date_value,
        "amount": amount,
        "category": category,
        "note": note,
        "createdAt": created_at,
    }


def parse_settings(payload: object) -> dict:
    if not isinstance(payload, dict):
        raise ApiError(400, "Settings must be a JSON object.")

    parsed: dict = {}

    if "budget" in payload:
        try:
            budget = float(payload["budget"])
        except (TypeError, ValueError) as error:
            raise ApiError(400, "Budget must be a number.") from error
        if not math.isfinite(budget) or budget < 0 or budget > 1_000_000_000_000:
            raise ApiError(400, "Budget must be between 0 and one trillion.")
        parsed["budget"] = round(budget, 2)

    if "currency" in payload:
        if payload["currency"] not in CURRENCIES:
            raise ApiError(400, "Unsupported currency.")
        parsed["currency"] = payload["currency"]

    if "theme" in payload:
        if payload["theme"] not in THEMES:
            raise ApiError(400, "Theme must be auto, light, or dark.")
        parsed["theme"] = payload["theme"]

    if not parsed:
        raise ApiError(400, "No settings provided.")
    return parsed


class SpendwiseHandler(SimpleHTTPRequestHandler):
    """Static files plus the /api endpoints."""

    database: Database
    server_version = "Spendwise/1.0"

    # -- headers -------------------------------------------------------

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    # -- HTTP verbs ----------------------------------------------------

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self.handle_api("GET")
        elif self.is_private_path():
            self.send_error(404, "File not found")
        else:
            super().do_GET()

    def do_HEAD(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self.send_json(405, {"error": "Method not allowed."})
        elif self.is_private_path():
            self.send_error(404, "File not found")
        else:
            super().do_HEAD()

    def do_POST(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self.handle_api("POST")
        else:
            self.send_json(405, {"error": "Method not allowed."})

    def do_PUT(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self.handle_api("PUT")
        else:
            self.send_json(405, {"error": "Method not allowed."})

    def do_DELETE(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self.handle_api("DELETE")
        else:
            self.send_json(405, {"error": "Method not allowed."})

    def is_private_path(self) -> bool:
        """Keep the database, server code, and caches out of the static file server."""
        path = unquote(urlparse(self.path).path)
        return (
            path == "/server.py"
            or path.startswith("/server.py/")
            or path.endswith(".py")
            or path == "/data"
            or path.startswith("/data/")
            or path == "/__pycache__"
            or path.startswith("/__pycache__/")
        )

    def write_check(self) -> str | None:
        """Return an error message when a write is cross-site or has the wrong body type."""
        origin = self.headers.get("Origin")
        if origin:
            parsed = urlparse(origin)
            if parsed.scheme not in ("http", "https") or parsed.netloc != self.headers.get("Host"):
                return "Cross-origin requests are not allowed."

        if self.command in ("POST", "PUT"):
            content_type = self.headers.get("Content-Type", "")
            mime = content_type.split(";")[0].strip().lower()
            path = urlparse(self.path).path.rstrip("/") or "/"
            if path == "/api/scan":
                if not mime.startswith(SCAN_CONTENT_TYPES):
                    return "Upload a bill as an image or PDF."
            elif mime != "application/json":
                return "Content-Type must be application/json."

        return None

    # -- API -----------------------------------------------------------

    def handle_api(self, method: str) -> None:
        path = urlparse(self.path).path.rstrip("/") or "/"

        try:
            if method != "GET":
                blocked = self.write_check()
                if blocked:
                    raise ApiError(403, blocked)

            if path == "/api/health" and method == "GET":
                self.send_json(200, {"ok": True})
                return

            if path == "/api/state" and method == "GET":
                self.send_json(200, self.database.state())
                return

            if path == "/api/scan" and method == "POST":
                content_type = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
                data = self.read_body(MAX_UPLOAD_BYTES)
                try:
                    result = bill_scanner.scan_bill(data, content_type)
                except bill_scanner.BillScanError as error:
                    raise ApiError(422, str(error)) from error
                self.send_json(200, result)
                return

            if path == "/api/expenses" and method == "POST":
                expense = parse_expense(self.read_json())
                self.database.create_expense(expense)
                self.send_json(201, {"expense": expense})
                return

            if path == "/api/expenses" and method == "DELETE":
                self.database.clear_expenses()
                self.send_json(204, None)
                return

            if path == "/api/expenses/bulk" and method == "POST":
                payload = self.read_json()
                items = payload.get("expenses") if isinstance(payload, dict) else None
                if not isinstance(items, list):
                    raise ApiError(400, "Body must contain an 'expenses' array.")
                if len(items) > MAX_BULK_EXPENSES:
                    raise ApiError(400, f"At most {MAX_BULK_EXPENSES} expenses per request.")
                expenses = [parse_expense(item) for item in items]
                replace = bool(payload.get("replace"))
                self.database.bulk_create(expenses, replace)
                self.send_json(201, {"expenses": expenses})
                return

            if path.startswith("/api/expenses/") and method in {"PUT", "DELETE"}:
                expense_id = unquote(path[len("/api/expenses/"):])
                if not expense_id or "/" in expense_id:
                    raise ApiError(404, "Endpoint not found.")
                if method == "DELETE":
                    self.database.delete_expense(expense_id)
                    self.send_json(204, None)
                    return

                expense = parse_expense(self.read_json(), forced_id=expense_id)
                self.database.update_expense(expense)
                self.send_json(200, {"expense": expense})
                return

            if path == "/api/settings" and method == "PUT":
                patch = parse_settings(self.read_json())
                settings = self.database.update_settings(patch)
                self.send_json(200, {"settings": settings})
                return

            raise ApiError(404, "Endpoint not found.")

        except ApiError as error:
            self.send_json(error.status, {"error": error.message})
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:  # pragma: no cover - defensive
            traceback.print_exc()
            self.send_json(500, {"error": "Internal server error."})

    # -- helpers -------------------------------------------------------

    def read_body(self, max_bytes: int) -> bytes:
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            raise ApiError(411, "Content-Length required.")

        try:
            length = int(length_header)
        except ValueError as error:
            raise ApiError(400, "Invalid Content-Length.") from error

        if length <= 0:
            raise ApiError(400, "The uploaded file is empty.")
        if length > max_bytes:
            limit = max_bytes // (1024 * 1024)
            raise ApiError(413, f"The uploaded file must be smaller than {limit} MB.")

        return self.rfile.read(length)

    def read_json(self) -> object:
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            raise ApiError(411, "Content-Length required.")

        try:
            length = int(length_header)
        except ValueError as error:
            raise ApiError(400, "Invalid Content-Length.") from error

        if length < 0 or length > MAX_BODY_BYTES:
            raise ApiError(413, "Request body is too large.")

        raw = self.rfile.read(length)
        try:
            return json.loads(raw or b"{}")
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ApiError(400, "Body must be valid JSON.") from error

    def send_json(self, status: int, payload: object) -> None:
        if payload is None:
            body = b""
        else:
            body = json.dumps(payload, separators=(",", ":")).encode("utf-8")

        self.send_response(status)
        if payload is not None:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Spendwise local server.")
    parser.add_argument("--host", default="127.0.0.1", help="Interface to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Port to listen on (default: 8000)")
    parser.add_argument(
        "--db",
        type=Path,
        default=DEFAULT_DB_PATH,
        help="SQLite database path (default: data/spendwise.db)",
    )
    args = parser.parse_args()

    database = Database(args.db.expanduser().resolve())
    SpendwiseHandler.database = database
    handler = partial(SpendwiseHandler, directory=str(BASE_DIR))

    try:
        with ThreadingHTTPServer((args.host, args.port), handler) as httpd:
            print(f"Spendwise is running at http://{args.host}:{args.port}")
            print(f"SQLite database: {database.path}")
            print("Press Ctrl+C to stop.")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    except OSError as error:
        print(f"Could not start server: {error}")


if __name__ == "__main__":
    main()
