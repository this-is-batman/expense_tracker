#!/usr/bin/env python3
"""Read a bill image or PDF and extract the total, date, vendor, and category.

This module is intentionally independent of the web server so it can be tested
or reused from the command line. It needs the system Tesseract binary plus the
``pytesseract`` and ``PyMuPDF`` Python packages.
"""

from __future__ import annotations

import io
import re
import shutil
from datetime import date as date_cls
from pathlib import Path

MAX_PAGES = 3
MAX_RENDER_SIDE = 2600
PDF_RENDER_SCALE = 2.5

TESSERACT_CANDIDATES = (
    "/opt/homebrew/bin/tesseract",
    "/usr/local/bin/tesseract",
    "/usr/bin/tesseract",
)

MONTHS = {
    # English
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
    # German (including Austrian variants and ASCII spellings)
    "januar": 1,
    "jänner": 1,
    "jaenner": 1,
    "janner": 1,
    "februar": 2,
    "feber": 2,
    "märz": 3,
    "maerz": 3,
    "marz": 3,
    "mär": 3,
    "mrz": 3,
    "mai": 5,
    "juni": 6,
    "juli": 7,
    "okt": 10,
    "oktober": 10,
    "dez": 12,
    "dezember": 12,
}

MONTH_NAMES = "|".join(sorted(MONTHS, key=len, reverse=True))

STRONG_TOTAL = re.compile(
    r"\b(grand\s+total|total\s+amount|amount\s+due|total\s+due|balance\s+due|"
    r"invoice\s+total|total\s+payable|net\s+amount|amount\s+payable|"
    r"gesamtbetrag|gesamtsumme|gesamtpreis|endbetrag|endsumme|endpreis|"
    r"rechnungsbetrag|rechnungssumme|rechnungsgesamt|zahlbetrag|totalbetrag|"
    r"bruttobetrag|zu\s+zahlen(?:der\s+betrag)?)\b",
    re.IGNORECASE,
)
WEAK_TOTAL = re.compile(
    r"\b(total|summe|betrag|gesamt|brutto|endpreis|rechnungsbetrag)\b", re.IGNORECASE
)
AMOUNT_HINT = re.compile(
    r"\b(amount|due|payable|balance|betrag|zahlbar|fällig|faellig|zu\s+zahlen)\b",
    re.IGNORECASE,
)
NEGATIVE_AMOUNT = re.compile(
    r"\b(sub\s*total|subtotal|tax|vat|gst|hst|discount|change|tendered|savings|"
    r"previous\s+balance|balance\s+forward|zwischensumme|mwst|ust|umsatzsteuer|"
    r"mehrwertsteuer|steuer|rabatt|nachlass|skonto|trinkgeld|gegeben|rückgeld|"
    r"rueckgeld|wechselgeld|pfand|anzahlung|übertrag|uebertrag|netto)\b",
    re.IGNORECASE,
)

INVOICE_DATE_HINT = re.compile(
    r"\b(invoice\s+date|bill\s+date|date\s+of\s+issue|issued(?:\s+on)?|"
    r"rechnungsdatum|rechnungs-datum|belegdatum|beleg-datum|kaufdatum|"
    r"ausstellungsdatum|datum\s+der\s+rechnung)\b",
    re.IGNORECASE,
)
DATE_HINT = re.compile(r"\b(date|datum)\b", re.IGNORECASE)
DUE_DATE_HINT = re.compile(
    r"\b(due\s+date|payment\s+due|valid\s+until|expiry|fälligkeitsdatum|"
    r"faelligkeitsdatum|fällig\s+am|faellig\s+am|zahlbar\s+bis|zahlungsziel|"
    r"gültig\s+bis|gueltig\s+bis)\b",
    re.IGNORECASE,
)

VENDOR_SKIP = re.compile(
    r"\b(invoice|receipt|tax\s+invoice|statement|bill|date|total|amount|due|"
    r"gst|vat|phone|tel|email|www|http|rechnung|beleg|quittung|kassenbon|"
    r"kassenzettel|datum|gesamt|summe|betrag|mwst|ust|steuer|rechnungsnummer|"
    r"belegnummer|kundennummer|filiale|kasse|bediener|artikel|menge|preis|"
    r"eur|euro|danke)\b",
    re.IGNORECASE,
)

CATEGORY_KEYWORDS = {
    "bills": (
        "electricity",
        "water bill",
        "gas bill",
        "internet",
        "broadband",
        "wifi",
        "mobile",
        "phone bill",
        "utility",
        "insurance",
        "council tax",
        "recharge",
        "strom",
        "stromrechnung",
        "gasrechnung",
        "wasser",
        "wasserversorgung",
        "telefon",
        "telefonrechnung",
        "mobilfunk",
        "versicherung",
        "stadtwerke",
        "telekom",
        "vodafone",
        "rundfunkbeitrag",
        "nebenkosten",
    ),
    "groceries": (
        "grocery",
        "groceries",
        "supermarket",
        "supermarkt",
        "lebensmittel",
        "getränke",
        "getraenke",
        "getranke",
        "bäckerei",
        "baeckerei",
        "backerei",
        "metzgerei",
        "markt",
        "rewe",
        "edeka",
        "aldi",
        "lidl",
        "kaufland",
        "penny",
        "netto",
        "dm-drogerie",
    ),
    "food": (
        "restaurant",
        "cafe",
        "coffee",
        "food",
        "pizza",
        "burger",
        "dine",
        "kitchen",
        "meal",
        "bistro",
        "kaffee",
        "café",
        "imbiss",
        "pizzeria",
        "döner",
        "doener",
        "doner",
        "kneipe",
        "takeaway",
        "take away",
        "delivery",
    ),
    "transport": (
        "fuel",
        "petrol",
        "diesel",
        "taxi",
        "uber",
        "lyft",
        "train",
        "metro",
        "bus",
        "parking",
        "toll",
        "transport",
        "airline",
        "flight",
        "cab",
        "tankstelle",
        "benzin",
        "bahn",
        "zug",
        "parkhaus",
        "parken",
        "maut",
        "flug",
        "flugzeug",
        "öpnv",
        "oepnv",
        "deutschlandticket",
    ),
    "health": (
        "pharmacy",
        "medical",
        "clinic",
        "hospital",
        "doctor",
        "health",
        "dental",
        "dentist",
        "laboratory",
        "medicine",
        "apotheke",
        "arzt",
        "ärztin",
        "aerztin",
        "klinik",
        "krankenhaus",
        "zahnarzt",
        "medizin",
        "drogerie",
        "rossmann",
    ),
    "fun": (
        "cinema",
        "movie",
        "netflix",
        "spotify",
        "game",
        "entertainment",
        "concert",
        "theatre",
        "theater",
        "museum",
        "kino",
        "film",
        "spiel",
        "konzert",
        "freizeit",
    ),
    "housing": (
        "rent",
        "mortgage",
        "apartment",
        "maintenance",
        "furniture",
        "property",
        "home",
        "miete",
        "wohnung",
        "haus",
        "möbel",
        "moebel",
        "mobel",
        "immobilien",
        "hausgeld",
    ),
    "shopping": (
        "store",
        "mall",
        "amazon",
        "clothing",
        "shoes",
        "retail",
        "shopping",
        "boutique",
        "fashion",
        "geschäft",
        "geschaeft",
        "geschaft",
        "laden",
        "mode",
        "kleidung",
        "schuhe",
        "kaufhaus",
        "galeria",
    ),
}

NUMBER_RE = re.compile(r"(?<![\d.,])(?:[$€£₹¥]\s*)?(\d[\d\s.,]*)(?![\d])")

# German words and characters that indicate German-language bills or European
# number/date conventions. Umlauts are a strong signal even if OCR mangles a word.
GERMAN_HINT = re.compile(
    r"[äöüßÄÖÜ]|\b(?:gesamt|gesamtbetrag|gesamtsumme|gesamtpreis|endbetrag|endsumme|"
    r"endpreis|rechnung|rechnungsbetrag|rechnungsdatum|beleg|belegdatum|quittung|"
    r"kassenbon|kassenzettel|datum|zu\s+zahlen|zwischensumme|summe|betrag|zahlbetrag|zahlbar|"
    r"fällig|faellig|mwst|ust|umsatzsteuer|mehrwertsteuer|steuer|brutto|netto|"
    r"rabatt|nachlass|trinkgeld|gegeben|rückgeld|rueckgeld|wechselgeld|pfand|"
    r"kasse|filiale|bediener|artikel|menge|preis|danke|jänner|jaenner|märz|"
    r"maerz|oktober|dezember)\b",
    re.IGNORECASE,
)
EURO_HINT = re.compile(r"€|\bEUR\b|\bEURO?\b", re.IGNORECASE)

_OCR_LANGUAGE: str | None = None


def _looks_german(text: str) -> bool:
    return bool(GERMAN_HINT.search(text))


def _number_locale(text: str) -> str:
    """Use German/European separators for German or euro-denominated bills."""
    if _looks_german(text):
        return "de"
    if EURO_HINT.search(text) and not re.search(r"\$|\bUSD\b", text):
        return "de"
    return "en"


def _ocr_language() -> str:
    global _OCR_LANGUAGE
    if _OCR_LANGUAGE is None:
        import pytesseract

        try:
            languages = set(pytesseract.get_languages(config=""))
        except Exception:  # pragma: no cover - defensive
            languages = {"eng"}
        if "eng" in languages and "deu" in languages:
            _OCR_LANGUAGE = "eng+deu"
        elif "deu" in languages:
            _OCR_LANGUAGE = "deu"
        else:
            _OCR_LANGUAGE = "eng"
    return _OCR_LANGUAGE


class BillScanError(Exception):
    """A user-facing error raised when a bill cannot be read."""


def _configure_tesseract() -> None:
    try:
        import pytesseract
    except ImportError as error:  # pragma: no cover - dependency guard
        raise BillScanError(
            "Bill scanning needs pytesseract. Install it in the deep_learning environment."
        ) from error

    if shutil.which("tesseract"):
        return
    for candidate in TESSERACT_CANDIDATES:
        if Path(candidate).exists():
            pytesseract.pytesseract.tesseract_cmd = candidate
            return
    raise BillScanError("Tesseract is not installed. Run: brew install tesseract")


def _prepare_image(image):
    from PIL import ImageOps

    prepared = ImageOps.autocontrast(image.convert("L"))
    width, height = prepared.size
    longest = max(width, height)
    if longest > MAX_RENDER_SIDE:
        scale = MAX_RENDER_SIDE / longest
    elif longest < 1000:
        scale = min(2.0, 1600 / longest)
    else:
        scale = 1.0

    if scale != 1.0:
        prepared = prepared.resize(
            (max(1, int(width * scale)), max(1, int(height * scale))),
        )
    return prepared


def _pdf_text_or_images(data: bytes):
    """Return extracted PDF text and any pages that need OCR."""
    try:
        import pymupdf
    except ImportError as error:  # pragma: no cover - dependency guard
        raise BillScanError(
            "Reading PDFs needs PyMuPDF. Install it in the deep_learning environment."
        ) from error

    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception as error:
        raise BillScanError("That PDF could not be opened.") from error

    text_parts: list[str] = []
    images = []
    try:
        if document.page_count == 0:
            raise BillScanError("That PDF has no pages.")

        for index in range(min(document.page_count, MAX_PAGES)):
            page = document.load_page(index)
            extracted = page.get_text("text").strip()
            if len(extracted) >= 40:
                text_parts.append(extracted)
                continue

            pixmap = page.get_pixmap(
                matrix=pymupdf.Matrix(PDF_RENDER_SCALE, PDF_RENDER_SCALE),
                alpha=False,
            )
            from PIL import Image

            images.append(Image.open(io.BytesIO(pixmap.tobytes("png"))).convert("RGB"))
    finally:
        document.close()

    return "\n".join(text_parts), images


def _image_bytes_to_image(data: bytes):
    from PIL import Image, ImageOps

    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except Exception as error:
        raise BillScanError("That image could not be opened.") from error
    return ImageOps.exif_transpose(image).convert("RGB")


def _ocr_images(images, config: str) -> str:
    import pytesseract

    language = _ocr_language()
    parts = []
    for image in images:
        prepared = _prepare_image(image)
        parts.append(
            pytesseract.image_to_string(prepared, lang=language, config=config)
        )
    return "\n".join(parts)


def _read_text(data: bytes, content_type: str) -> tuple[str, int]:
    content_type = (content_type or "").split(";")[0].strip().lower()
    is_pdf = content_type == "application/pdf" or data[:5] == b"%PDF-"

    if is_pdf:
        text, images = _pdf_text_or_images(data)
        pages = max(1, len(images))
    else:
        text = ""
        images = [_image_bytes_to_image(data)]
        pages = 1

    if images:
        ocr_text = _ocr_images(images, "--oem 3 --psm 6")
        text = "\n".join(part for part in (text, ocr_text) if part.strip())

        # Retry with automatic layout analysis if the first pass missed key fields.
        if _find_amount(text) is None or _find_date(text) is None:
            alternate = _ocr_images(images, "--oem 3 --psm 3")
            alt_amount = _find_amount(alternate)
            alt_date = _find_date(alternate)
            if (alt_amount is not None and _find_amount(text) is None) or (
                alt_date is not None and _find_date(text) is None
            ):
                text = f"{text}\n{alternate}"

    return text, pages


def _parse_number(token: str, locale: str = "en") -> float | None:
    cleaned = re.sub(r"[^\d.,]", "", token).strip(".,")
    if not cleaned:
        return None

    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        parts = cleaned.split(",")
        if len(parts) == 2 and 1 <= len(parts[1]) <= 2:
            cleaned = f"{parts[0]}.{parts[1]}"
        elif locale == "de" and all(len(part) == 3 for part in parts[1:]):
            cleaned = "".join(parts)
        else:
            cleaned = cleaned.replace(",", "")
    elif "." in cleaned:
        parts = cleaned.split(".")
        if (
            locale == "de"
            and 1 <= len(parts[0]) <= 3
            and all(len(part) == 3 for part in parts[1:])
        ):
            # German thousands separator: 1.234 -> 1234, 1.234.567 -> 1234567.
            cleaned = "".join(parts)

    if cleaned.count(".") > 1:
        head, _, tail = cleaned.rpartition(".")
        if len(tail) == 2:
            cleaned = f"{head.replace('.', '')}.{tail}"
        else:
            cleaned = cleaned.replace(".", "")

    try:
        value = float(cleaned)
    except ValueError:
        return None

    if not (0 < value < 1_000_000_000):
        return None
    return round(value, 2)


def _numbers_in(line: str, locale: str = "en") -> list[float]:
    values: list[float] = []
    for match in NUMBER_RE.finditer(line):
        token = match.group(1).strip()
        has_currency = bool(re.match(r"[$€£₹¥]", match.group(0)))
        has_decimal = bool(re.search(r"[.,]\d", token))
        if not has_currency and not has_decimal:
            continue
        value = _parse_number(token, locale)
        if value is not None:
            values.append(value)
    return values


def _find_amount(text: str) -> float | None:
    locale = _number_locale(text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    best: tuple[float, int, float] | None = None
    fallback: list[tuple[int, float]] = []

    for index, line in enumerate(lines):
        values = _numbers_in(line, locale)
        if not values:
            continue

        negative = bool(NEGATIVE_AMOUNT.search(line))
        if not negative:
            fallback.extend((index, value) for value in values)

        score = 0.0
        if STRONG_TOTAL.search(line):
            score += 12
        elif WEAK_TOTAL.search(line):
            score += 7
        if AMOUNT_HINT.search(line):
            score += 3
        if negative:
            score -= 10
        score += index * 0.02

        for value in values:
            candidate = (score, index, value)
            if best is None or candidate > best:
                best = candidate

    if best is not None and best[0] > 0:
        return best[2]

    if fallback:
        return max(fallback, key=lambda item: item[1])[1]
    return None


def _safe_date(year: int, month: int, day: int) -> date_cls | None:
    if year < 100:
        year += 2000 if year < 70 else 1900
    if not (2000 <= year <= date_cls.today().year + 1):
        return None
    try:
        return date_cls(year, month, day)
    except ValueError:
        return None


def _find_date(text: str) -> date_cls | None:
    patterns = (
        re.compile(r"\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b"),
        re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b"),
        re.compile(rf"\b(\d{{1,2}})\.?\s+({MONTH_NAMES})\.?,?\s+(\d{{2,4}})\b", re.IGNORECASE),
        re.compile(rf"\b({MONTH_NAMES})\.?\s+(\d{{1,2}}),?\s+(\d{{2,4}})\b", re.IGNORECASE),
    )

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    candidates: list[tuple[float, int, date_cls]] = []
    german = _looks_german(text)
    month_first = not german and bool(re.search(r"[$]|\bUSD\b", text))

    for index, line in enumerate(lines):
        line_score = 0.0
        if INVOICE_DATE_HINT.search(line):
            line_score += 10
        if DATE_HINT.search(line):
            line_score += 2
        if DUE_DATE_HINT.search(line):
            line_score -= 5

        for pattern in patterns:
            for match in pattern.finditer(line):
                groups = match.groups()
                parsed: date_cls | None = None

                if pattern is patterns[0]:
                    parsed = _safe_date(int(groups[0]), int(groups[1]), int(groups[2]))
                elif pattern is patterns[1]:
                    first, second, year = int(groups[0]), int(groups[1]), int(groups[2])
                    if first > 12 and second <= 12:
                        day, month = first, second
                    elif second > 12 and first <= 12:
                        month, day = first, second
                    elif month_first:
                        month, day = first, second
                    else:
                        day, month = first, second
                    parsed = _safe_date(year, month, day)
                elif pattern is patterns[2]:
                    month = MONTHS.get(groups[1].lower())
                    if month:
                        parsed = _safe_date(int(groups[2]), month, int(groups[0]))
                else:
                    month = MONTHS.get(groups[0].lower())
                    if month:
                        parsed = _safe_date(int(groups[2]), month, int(groups[1]))

                if parsed is not None:
                    candidates.append((line_score - index * 0.01, index, parsed))

    if not candidates:
        return None

    candidates.sort(key=lambda item: (item[0], -item[1]), reverse=True)
    return candidates[0][2]


def _find_vendor(text: str) -> str:
    for line in text.splitlines()[:10]:
        cleaned = re.sub(r"\s+", " ", line).strip(" -|:•*")
        if not (3 <= len(cleaned) <= 60):
            continue
        letters = re.sub(r"[\W\d_]", "", cleaned)
        if len(letters) < 3:
            continue
        if VENDOR_SKIP.search(cleaned):
            continue
        return cleaned
    return ""


def _find_category(text: str) -> str:
    lowered = text.lower()
    best = "other"
    best_hits = 0
    for category, keywords in CATEGORY_KEYWORDS.items():
        hits = sum(
            1
            for keyword in keywords
            if re.search(rf"\b{re.escape(keyword)}\b", lowered)
        )
        if hits > best_hits:
            best = category
            best_hits = hits
    return best


def _find_currency(text: str) -> str | None:
    checks = (
        ("EUR", r"\bEUR\b|€"),
        ("GBP", r"\bGBP\b|£"),
        ("INR", r"\bINR\b|₹"),
        ("JPY", r"\bJPY\b|¥"),
        ("CAD", r"\bCAD\b"),
        ("AUD", r"\bAUD\b"),
        ("USD", r"\bUSD\b|\$"),
    )
    for code, pattern in checks:
        if re.search(pattern, text):
            return code
    return None


def scan_bill(data: bytes, content_type: str = "") -> dict:
    """Extract fields from an image or PDF bill.

    Returns a dict with ``amount``, ``date``, ``vendor``, ``category``,
    ``currency``, ``confidence``, ``warnings``, ``pages``, and ``textPreview``.
    Missing fields are returned as ``None``.
    """
    if not data:
        raise BillScanError("The uploaded file is empty.")

    _configure_tesseract()
    text, pages = _read_text(data, content_type)
    if not text.strip():
        raise BillScanError("No readable text was found in that bill.")

    amount = _find_amount(text)
    bill_date = _find_date(text)
    vendor = _find_vendor(text)
    category = _find_category(text)
    currency = _find_currency(text)
    language = "de" if _looks_german(text) else "en"

    warnings: list[str] = []
    if amount is None:
        warnings.append("Total amount was not found.")
    if bill_date is None:
        warnings.append("Bill date was not found.")
    if pages >= MAX_PAGES:
        warnings.append(f"Only the first {MAX_PAGES} pages were scanned.")

    confidence = 0.25
    confidence += 0.35 if amount is not None else 0
    confidence += 0.25 if bill_date is not None else 0
    confidence += 0.1 if vendor else 0
    confidence += 0.05 if category != "other" else 0

    return {
        "amount": amount,
        "date": bill_date.isoformat() if bill_date else None,
        "vendor": vendor,
        "category": category,
        "currency": currency,
        "language": language,
        "confidence": round(min(confidence, 0.95), 2),
        "warnings": warnings,
        "pages": pages,
        "textPreview": re.sub(r"\s+", " ", text).strip()[:400],
    }
