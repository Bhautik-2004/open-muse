"""Cards a bot fills with data and Open Muse draws: tables, forms, drafts and more.

Bots send plain data. Everything here forgives what small models get slightly wrong, and says plainly what it cannot
make sense of, so that they can correct it.
"""

import csv
import io
import json
import re
import secrets
from datetime import date, datetime, timedelta
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from .charts import ChartError

MAX_ROWS = 200  # in the message itself. A longer table is read from its file
MAX_COLUMNS = 30
WIDE_DAYS = 31


class CardError(ChartError):
    pass


def many(value, what: str, most: int, least: int = 1) -> list:
    if isinstance(value, str):  # some models send lists as JSON text
        try:
            value = json.loads(value)
        except ValueError:
            raise CardError(f"{what} must be a list.") from None
    if not isinstance(value, list):
        raise CardError(f"{what} must be a list.")
    if len(value) < least:
        raise CardError(f"{what} is empty.")
    if len(value) > most:
        raise CardError(f"{what} has {len(value)} entries and {most} fit. Keep the ones that matter most.")
    return value


def line(value, most: int = 200) -> str:
    """One line of text."""
    return " ".join(str("" if value is None else value).split())[:most]


def block(value, most: int) -> str:
    return str("" if value is None else value).replace("\r\n", "\n")[:most]


def each(value, what: str, most: int, key: str) -> list[dict]:
    """A list of objects. A bare text stands for the object's main field."""
    out = [{key: v} if isinstance(v, str | int | float) else v for v in many(value, what, most)]
    for i, one in enumerate(out, 1):
        if not isinstance(one, dict) or not line(one.get(key)):
            raise CardError(f'Entry {i} of {what} has no "{key}".')
    return out


def card(kind: str, title, **data) -> dict:
    return {"type": "card", "kind": kind, "id": secrets.token_hex(6), "title": line(title, 140), "state": {}, **data}


# --- table ------------------------------------------------------------------


def cell(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, int | float):
        return value if value == value and abs(value) != float("inf") else ""
    return (value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)).strip()[:500]


def table(title, columns, rows, marks=None) -> dict:
    rows = many(rows, "rows", MAX_ROWS)
    if not columns and isinstance(rows[0], dict):
        columns = list(rows[0])
    columns = [line(c, 80) for c in many(columns, "columns", MAX_COLUMNS)]
    clean = []
    for i, row in enumerate(rows, 1):
        if isinstance(row, dict):
            row = [row.get(c) for c in columns]
        if not isinstance(row, list):
            row = [row]
        if len(row) > len(columns):
            raise CardError(f"Row {i} has {len(row)} values for {len(columns)} columns.")
        clean.append([cell(v) for v in row] + [""] * (len(columns) - len(row)))
    return card("table", title, columns=columns, rows=clean, marks=_marks(marks, columns, len(clean)))


def table_from(path: str, data: bytes, title, marks=None) -> dict:
    """A table file. A short one is copied into the message, so it stays as it was."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("latin-1")
    if "\0" in text:
        raise CardError("That is not a text file. Save the table as .csv first.")
    mark = "\t" if path.lower().endswith(".tsv") else ","
    head = text.split("\n", 1)[0]
    if mark == "," and head.count(";") > head.count(","):
        mark = ";"
    try:
        found = [r for r in csv.reader(io.StringIO(text), delimiter=mark) if any(c.strip() for c in r)]
    except csv.Error as e:
        raise CardError(f"The file could not be read as a table: {e}") from None
    if len(found) < 2:
        raise CardError("The file has no rows below its headings.")
    columns, rows = [line(c, 80) for c in found[0]], found[1:]
    if len(columns) > MAX_COLUMNS:
        raise CardError(f"The file has {len(columns)} columns and {MAX_COLUMNS} fit. Save one with fewer.")
    if len(rows) <= MAX_ROWS:
        return table(title, columns, [r[: len(columns)] for r in rows], marks)
    return card(
        "table", title, columns=columns, rows=[], path=path, separator=mark, count=len(rows),
        marks=_marks(marks, columns, len(rows)),
    )  # fmt: skip


def _marks(marks, columns: list[str], count: int) -> list[dict]:
    out = []
    for m in many(marks or [], "marks", 500, 0):
        if not isinstance(m, dict):
            raise CardError('Each mark looks like {"row": 2, "column": "Age", "why": "Missing"}.')
        try:
            row = int(m.get("row"))
        except (TypeError, ValueError):
            raise CardError('Each mark needs a "row" number. The first row below the headings is 1.') from None
        if not 1 <= row <= count:
            raise CardError(f"There is no row {row}. The first row below the headings is 1, the last is {count}.")
        named = line(m.get("column"), 80)
        match = next((c for c in columns if c.lower() == named.lower()), "")
        if named and not match:
            raise CardError(f"There is no column {named!r}. The columns are {', '.join(columns)}.")
        out.append({"row": row, "column": match, "why": line(m.get("why"), 200)})
    return out


# --- email, form, edit ------------------------------------------------------

ADDRESS = re.compile(r"[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+")


def addresses(value, what: str) -> list[str]:
    if isinstance(value, str) and not value.lstrip().startswith("["):
        value = [v for v in re.split(r"[,;\n]", value) if v.strip()]
    out = []
    for v in many(value or [], what, 50, 0):
        found = ADDRESS.findall(str(v))
        if len(found) != 1:
            raise CardError(f"{line(v, 80)!r} is not an email address. Leave it out if you do not know it.")
        out.append(found[0])
    return list(dict.fromkeys(out))


def email(to, subject, body, cc=None, reply_to="") -> dict:
    if not block(body, 50_000).strip():
        raise CardError("The email has no text.")
    return card(
        "email", subject, to=addresses(to, "to"), cc=addresses(cc, "cc"), subject=line(subject, 300),
        body=block(body, 50_000).strip(), reply_to=line(reply_to, 100),
    )  # fmt: skip


FIELDS = ("text", "long_text", "choice", "choices", "number", "date", "yes_no")


def form(title, questions) -> dict:
    fields = []
    for q in each(questions, "questions", 12, "question"):
        options = [line(o, 120) for o in many(q.get("options") or [], "options", 20, 0)]
        options = list(dict.fromkeys(filter(None, options)))
        kind = q.get("type") if q.get("type") in FIELDS else ""
        if kind in ("choice", "choices") and len(options) < 2:
            raise CardError(f'"{line(q["question"], 60)}" needs at least two options.')
        if options and kind not in ("choice", "choices"):
            kind = "choice"
        fields.append(
            {
                "question": line(q["question"], 300), "type": kind or "text", "options": options,
                "optional": q.get("optional") is True,
            }
        )  # fmt: skip
    return card("form", title, fields=fields)


def answers(fields: list[dict], given: list) -> list[str]:
    """What was filled in, checked against the questions. Empty where an optional one was left out."""
    if len(given) != len(fields):
        raise CardError("The form has changed. Reload the page.")
    out = []
    for f, value in zip(fields, given, strict=True):
        if f["type"] == "choices":
            value = ", ".join(line(v, 300) for v in value) if isinstance(value, list) else ""
        value = block(value, 5000).strip()
        if not value and not f["optional"]:
            raise CardError(f"Please answer: {f['question']}")
        out.append(value)
    return out


def edit(title, before, after, path="") -> dict:
    before, after = str(before or ""), str(after or "")
    if before == after:
        raise CardError("The text before and after is the same.")
    if max(len(before), len(after)) > 20_000:
        raise CardError("That is too long to compare in the chat. Propose one section at a time.")
    return card("edit", title, before=before, after=after, path=path)


# --- numbers, comparison, calendar -----------------------------------------


def numbers(title, items) -> dict:
    out = []
    for one in each(items, "items", 8, "label"):
        if one.get("value") in (None, ""):
            raise CardError(f'"{line(one["label"], 60)}" has no value.')
        value = one["value"]
        trend = [v for v in many(one.get("trend") or [], "trend", 60, 0) if isinstance(v, int | float)]
        out.append(
            {
                "label": line(one["label"], 60),
                "value": cell(value) if isinstance(value, int | float) else line(value, 40),
                "change": line(one.get("change"), 40), "less_is_better": one.get("less_is_better") is True,
                "trend": trend if len(trend) > 1 else [],
            }
        )  # fmt: skip
    return card("numbers", title, items=out)


def comparison(title, options, rows, best="", why="") -> dict:
    options = [line(o.get("name") if isinstance(o, dict) else o, 80) for o in many(options, "options", 5, 2)]
    clean = []
    for r in each(rows, "rows", 20, "label"):
        values = many(r.get("values") or [], f'The values of "{line(r["label"], 40)}"', 5, 0)
        if len(values) != len(options):
            raise CardError(f'"{line(r["label"], 60)}" has {len(values)} values for {len(options)} options.')
        clean.append({"label": line(r["label"], 80), "values": [line(cell(v), 200) for v in values]})
    pick = next((i for i, o in enumerate(options) if o.lower() == line(best, 80).lower()), None)
    if line(best) and pick is None:
        raise CardError(f"best must be one of: {', '.join(options)}.")
    return card("comparison", title, options=options, rows=clean, best=pick, why=line(why, 300))


def when(value, zone: ZoneInfo) -> tuple[datetime, bool]:
    """A time on the user's clock, and whether it was only a date."""
    text = line(value, 40)
    if re.fullmatch(r"\d{4}-\d\d-\d\d", text):
        try:
            return datetime.fromisoformat(text), True
        except ValueError:
            pass
    try:
        found = datetime.fromisoformat(text.replace(" ", "T", 1))
    except ValueError:
        raise CardError(f"{text!r} is not a time like 2027-01-31T14:30.") from None
    return (found.astimezone(zone).replace(tzinfo=None) if found.tzinfo else found), False


def calendar(title, events, free, zone: ZoneInfo) -> dict:
    stamp = "%Y-%m-%dT%H:%M"

    def span(one: dict, name: str) -> dict:
        start, whole = when(one.get("start"), zone)
        if one.get("end"):
            end, _ = when(one["end"], zone)
        else:
            end = start + (timedelta(days=1) if whole else timedelta(hours=1))
        if whole and end == start:
            end += timedelta(days=1)
        if end <= start:
            raise CardError(f"{name} ends before it starts.")
        return {"start": start.strftime(stamp), "end": end.strftime(stamp), "all_day": whole}

    events = [
        {"title": line(e["title"], 120), "where": line(e.get("where"), 120), **span(e, line(e["title"], 60))}
        for e in (each(events, "events", 150, "title") if events else [])
    ]
    free = [span(f, "A free time") for f in (each(free, "free", 30, "start") if free else [])]
    if not events and not free:
        raise CardError("Give at least one event or one free time.")
    both = sorted(x["start"] for x in events + free)
    first, last = date.fromisoformat(both[0][:10]), date.fromisoformat(both[-1][:10])
    if (last - first).days >= WIDE_DAYS:
        raise CardError(f"Show at most {WIDE_DAYS} days at once.")
    events.sort(key=lambda e: (e["start"], e["end"]))
    return card("calendar", title, events=events, free=sorted(free, key=lambda f: f["start"]))


# --- checklist, sources, map, pictures -------------------------------------


def checklist(title, items) -> dict:
    texts = [line(i["item"], 300) for i in each(items, "items", 60, "item")]
    return card("checklist", title, items=texts) | {"state": {"done": [False] * len(texts)}}


def web_link(url, what: str) -> str:
    url = str(url or "").strip()
    try:
        parts = urlsplit(url)
        known = parts.scheme in ("http", "https") and bool(parts.hostname)
    except ValueError:
        known = False
    if not known or len(url) > 2000:
        raise CardError(f"{what} needs a full link that starts with https://.")
    return url


def sources(title, found) -> dict:
    out = [
        {
            "title": line(x["title"], 200), "url": web_link(x.get("url"), f'"{line(x["title"], 60)}"'),
            "summary": line(x.get("summary"), 400),
        }
        for x in each(found, "sources", 20, "title")
    ]  # fmt: skip
    return card("sources", title, sources=out)


def places(found) -> list[dict]:
    """Coordinates are None where they still have to be looked up."""
    out = []
    for p in each(found, "places", 20, "name"):
        lat, lon = p.get("lat"), p.get("lon")
        try:
            lat, lon = (None, None) if lat in (None, "") or lon in (None, "") else (float(lat), float(lon))
        except (TypeError, ValueError):
            raise CardError(f'The coordinates of "{line(p["name"], 60)}" are not numbers.') from None
        if lat is not None and not (abs(lat) <= 85 and abs(lon) <= 180):
            raise CardError(f'The coordinates of "{line(p["name"], 60)}" are not on the map.')
        out.append(
            {
                "name": line(p["name"], 120), "address": line(p.get("address"), 200), "note": line(p.get("note"), 200),
                "lat": lat, "lon": lon,
            }
        )  # fmt: skip
    return out


PICTURES = ((b"\x89PNG\r\n", "png"), (b"\xff\xd8\xff", "jpg"), (b"GIF8", "gif"))


def picture_type(data: bytes) -> str:
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return next((kind for start, kind in PICTURES if data.startswith(start)), "")


# --- as words ---------------------------------------------------------------


def as_text(part: dict, most: int = 40) -> str:
    """For places that cannot draw a card: other bots, the chat's history, and Telegram."""
    kind, lines = part["kind"], [part["title"]]
    if kind == "table":
        lines.append(" | ".join(part["columns"]))
        lines += [" | ".join(str(v) for v in r) for r in part["rows"][:most]]
        count = part.get("count") or len(part["rows"])
        if left := count - min(most, len(part["rows"])):
            lines.append(f"and {left} more rows" + (f" in {part['path']}" if part.get("path") else ""))
        lines += [f"Row {m['row']}{' ' + m['column'] if m['column'] else ''}: {m['why']}" for m in part["marks"][:most]]
    elif kind == "email":
        lines = [f"Email to {', '.join(part['to']) or 'nobody yet'}", f"Subject: {part['subject']}", "", part["body"]]
    elif kind == "form":
        lines += [
            f"- {f['question']}" + (f" ({' / '.join(f['options'])})" if f["options"] else "") for f in part["fields"]
        ]
    elif kind == "edit":
        lines += ["Before:", part["before"][:1500], "After:", part["after"][:1500]]
    elif kind == "numbers":
        lines += [f"{i['label']}: {i['value']}" + (f" ({i['change']})" if i["change"] else "") for i in part["items"]]
    elif kind == "comparison":
        for i, option in enumerate(part["options"]):
            lines.append(f"{option}: " + ", ".join(f"{r['label']} {r['values'][i]}" for r in part["rows"]))
        if part["best"] is not None:
            lines.append(f"Best: {part['options'][part['best']]}. {part['why']}".strip())
    elif kind == "calendar":
        lines += [f"{span_text(e)}: {e['title']}" for e in part["events"][:most]]
        lines += [f"Free: {span_text(f)}" for f in part["free"][:most]]
    elif kind == "checklist":
        lines += [f"{'☑' if d else '☐'} {t}" for t, d in zip(part["items"], part["state"]["done"], strict=True)]
    elif kind == "sources":
        lines += [f"- {x['title']}: {x['url']}" for x in part["sources"]]
    elif kind == "map":
        lines += [f"- {p['name']}" + (f", {p['address']}" if p["address"] else "") for p in part["places"]]
    elif kind == "gallery":
        lines += [f"- {i['caption'] or 'Picture'}" for i in part["images"]]
    elif kind == "pull":
        lines[0] = f"{part['repo']} #{part['number']}: {part['title']}"
        lines.append(f"{'draft, ' if part['draft'] else ''}{part['status']}, by {part['author']}, {part['url']}")
        lines.append(
            f"+{part['added']} -{part['removed']} in {part['files']} files, {part['head']} into {part['base']}"
        )
        if part["status"] == "open" and part["merge"]:
            lines.append(f"GitHub calls it {part['merge']}")
        if part["checks"] is None:
            lines.append("Its checks could not be read")
        else:
            lines.append("Checks: " + (", ".join(f"{c['name']} {c['state']}" for c in part["checks"][:most]) or "none"))
        for r in part["reviews"] or []:
            lines.append(f"{r['who']} {'approved' if r['approved'] else 'asked for changes'}")
    elif kind == "items":
        lines[0] = part["title"] or part["service"]
        for n, i in enumerate(part["items"]):
            pressed = part["state"]["pressed"].get(str(n))
            about = [i["ref"], i["title"], i["amount"], (pressed or {}).get("then") or i["status"]]
            lines.append("- " + ", ".join(filter(None, about)))
            lines += [f"  {f['label']}: {f['value']}" for f in i["facts"]]
            lines += [f"  {t}" for t in (i["text"][:600], i["code"][:600], i["url"]) if t]
    elif kind == "inbox":
        names = {"reply": "needs a reply", "read": "worth reading", "later": "can wait"}
        for t in part["threads"]:
            about = f"{t['name'] or t['address']}: {t['subject']} ({names[t['group']]})"
            lines.append(f"- {about}" + (f". {t['note']}" if t["note"] else ""))
    elif kind == "day":
        answers = {"needsAction": ", not answered", "declined": ", declined", "tentative": ", maybe"}
        for e in part["events"][:most]:
            time = "All day" if e["all_day"] else f"{e['start'][11:]} to {e['end'][11:]}"
            lines.append(f"{time}: {e['title']}{answers.get(e['reply'], '')}")
        if not part["events"]:
            lines.append("Nothing planned")
    elif kind == "tasks":
        for t in part["tasks"][:most]:
            late = ", overdue" if t["day"] and t["day"] < part["date"] else ""
            did = {"done": "☑", "moved": "→"}.get(part["state"]["done"].get(t["id"]), "☐")
            lines.append(f"{did} {t['title']}{' at ' + t['time'] if t['time'] else ''}{late}")
        if not part["tasks"]:
            lines.append("Nothing due")
    return "\n".join(filter(None, [lines[0], *lines[1:]]) if kind != "email" else lines)


def span_text(x: dict) -> str:
    """Friday 31 January, 14:00 to 14:30"""
    start, end = datetime.fromisoformat(x["start"]), datetime.fromisoformat(x["end"])
    day = f"{start:%A} {start.day} {start:%B}"
    if x["all_day"]:
        last = end - timedelta(days=1)
        return day if last.date() <= start.date() else f"{day} to {last:%A} {last.day} {last:%B}"
    if end.date() == start.date():
        return f"{day}, {start:%H:%M} to {end:%H:%M}"
    return f"{day} {start:%H:%M} to {end:%A} {end.day} {end:%B} {end:%H:%M}"
