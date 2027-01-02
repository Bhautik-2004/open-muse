"""Charts in the chat. A bot gives names and numbers; the UI draws them, so a model never has to know a chart syntax."""

import json
import math
import re
import statistics

KINDS = ("bar", "line", "pie")
MAX_POINTS = 200
MAX_SERIES = 6  # as many colors as can be told apart


class ChartError(ValueError):
    """Says what to change, for the bot."""


def number(value) -> float | int | None:
    """What a table or a small model may hold: 1200, "1,200", "$1,200", "45%", "(300)", "" or "n/a"."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        text = value.strip().replace("\u2212", "-")
        if text.lower() in ("", "-", "n/a", "na", "nan", "null", "none"):
            return None
        negative = text.startswith("(") and text.endswith(")")
        text = re.sub(r"[\s,_$€£¥₹%()]", "", text)
        try:
            value = float(text)
        except ValueError:
            raise ChartError(f"{value!r} is not a number. Give plain numbers, such as 1200 or -3.5.") from None
        value = -value if negative else value
    if not isinstance(value, int | float):
        raise ChartError("Each value must be a number, or null where there is none.")
    if not math.isfinite(value) or abs(value) > 1e15:
        return None if not math.isfinite(value) else _too_big()
    return int(value) if float(value).is_integer() else float(value)


def _too_big():
    raise ChartError("A value is too large to draw. Use a larger unit, such as millions.")


def _list(value, what: str) -> list:
    if isinstance(value, str):  # some models send JSON inside a string
        try:
            value = json.loads(value)
        except ValueError:
            value = None
    if not isinstance(value, list):
        raise ChartError(f"{what} must be a list.")
    return value


def build(kind: str, title: str, labels, series, unit: str = "") -> dict:
    if kind not in KINDS:
        raise ChartError(f"kind must be one of: {', '.join(KINDS)}.")
    labels = [str(x).strip()[:80] for x in _list(labels, "labels")]
    series = _list(series, "series")
    if series and not any(isinstance(x, dict | list) for x in series):
        series = [{"name": "", "values": series}]  # just the numbers, which can only mean one thing
    if not labels or not series:
        raise ChartError("Give at least one label and one series.")
    if len(labels) > MAX_POINTS:
        raise ChartError(f"That is {len(labels)} points and {MAX_POINTS} fit. Group them first, by week for example.")
    if len(series) > MAX_SERIES:
        raise ChartError(f"Up to {MAX_SERIES} series can be told apart. Keep the main ones and add up the rest.")
    clean = []
    for i, one in enumerate(series, 1):
        if not isinstance(one, dict) or "values" not in one:
            raise ChartError('Each series looks like {"name": "Sales", "values": [1, 2, 3]}.')
        values = [number(v) for v in _list(one["values"], "values")]
        if len(values) != len(labels):
            raise ChartError(
                f"Series {i} has {len(values)} values for {len(labels)} labels. Give one value per label, and null "
                "where there is none."
            )
        clean.append({"name": str(one.get("name") or "").strip()[:60], "values": values})
    if len(clean) > 1:
        for i, one in enumerate(clean, 1):
            one["name"] = one["name"] or f"Series {i}"
    known = [v for one in clean for v in one["values"] if v is not None]
    if not known:
        raise ChartError("There are no values to draw.")
    if kind == "pie":
        if len(clean) > 1:
            raise ChartError("A pie shows one series. Use bar to compare several.")
        if any(v < 0 for v in known) or not sum(known):
            raise ChartError("A pie shows parts of a whole, so no value can be negative. Use bar.")
    return {
        "type": "chart", "kind": kind, "title": str(title).strip()[:120], "labels": labels, "series": clean,
        "unit": str(unit or "").strip()[:12],
    }  # fmt: skip


def advice(chart: dict) -> str:
    """One value far beyond the rest flattens everything else, which the bot cannot see."""
    if chart["kind"] == "pie":
        return ""
    sizes = [
        (abs(v), label) for s in chart["series"] for v, label in zip(s["values"], chart["labels"], strict=True) if v
    ]
    if len(sizes) < 4:
        return ""
    top, label = max(sizes)
    usual = statistics.median(v for v, _ in sizes)
    if top < usual * 50:
        return ""
    return (
        f' The value at "{label}" is {top / usual:,.0f} times the usual size, so the others are hardly visible. Tell '
        "the user, and if it looks like an error, draw the chart once more without it and say so."
    )


def as_text(chart: dict) -> str:
    """For places that cannot draw: other bots, and Telegram."""
    lines = [chart["title"]]
    for i, label in enumerate(chart["labels"][:40]):
        values = []
        for one in chart["series"]:
            value = one["values"][i]
            shown = "no value" if value is None else with_unit(value, chart["unit"])
            values.append(f"{one['name']} {shown}" if len(chart["series"]) > 1 else shown)
        lines.append(f"{label}: {', '.join(values)}")
    if len(chart["labels"]) > 40:
        lines.append(f"and {len(chart['labels']) - 40} more")
    return "\n".join(lines)


def with_unit(value: float, unit: str) -> str:
    size = f"{abs(value):,}"
    sign = "-" if value < 0 else ""
    if unit in ("$", "€", "£", "¥", "₹"):
        return f"{sign}{unit}{size}"
    return f"{sign}{size}{'' if not unit or unit == '%' else ' '}{unit}"
