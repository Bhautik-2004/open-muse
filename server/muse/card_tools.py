"""The tools that put a card in the chat. See cards.py for what is in one."""

import asyncio
import json
from urllib.parse import quote

from . import cards, computer, config, prompts, sites
from .tools import ToolError, check_site, resolve, tool

SHOWN = "Shown to the user as a card. Do not repeat what is on it."
MAX_PICTURE = 8_000_000


def s(description: str, **extra) -> dict:
    return {"type": "string", **({"description": description} if description else {}), **extra}


def things(description: str, required: dict, optional: dict | None = None) -> dict:
    """The schema of a list of objects."""
    return {
        "type": "array",
        **({"description": description} if description else {}),
        "items": {"type": "object", "properties": {**required, **(optional or {})}, "required": list(required)},
    }


def texts(description: str) -> dict:
    return {"type": "array", "items": {"type": "string"}, **({"description": description} if description else {})}


def inside(run, path: str) -> str:
    full = resolve(run, path)
    if full != config.WORKSPACE and not full.startswith(f"{config.WORKSPACE}/"):
        raise ToolError("Only files in the workspace can be used here.")
    return full


@tool(
    "show_table",
    "Show a table to sort, search and download. For a file, give its path instead of typing rows. Mark cells that need "
    "attention, such as wrong values.",
    {"title": s("")},
    {
        "columns": texts(""),
        "rows": {
            "type": "array",
            "items": {"type": "array", "items": {"type": ["string", "number", "null"]}},
        },
        "path": s("A .csv file, instead of columns and rows."),
        "marks": things(
            "",
            {"row": {"type": "integer", "description": "1 is the first below the headings."}, "why": s("")},
            {"column": s("")},
        ),
    },
    solo_only=True,
)
async def show_table(run, title: str, columns=None, rows=None, path: str = "", marks=None):
    if path:
        full = inside(run, path)
        part = cards.table_from(full, await computer.read_file(full), title, marks)
    elif rows:
        part = cards.table(title, columns, rows, marks)
    else:
        raise ToolError("Give columns and rows, or the path of a file.")
    run.add_part(part)
    count = part.get("count") or len(part["rows"])
    return f"{SHOWN} It has {count} rows, {len(part['marks'])} marks and these columns: {', '.join(part['columns'])}."


@tool(
    "draft_email",
    "Show an email that the user can change, then send or save themselves. Use it whenever they want one written.",
    {"subject": s(""), "body": s("Plain text.")},
    {
        "to": texts("Addresses. Never guess one."),
        "cc": texts(""),
        "reply_to": s("Gmail message id it answers."),
    },
    solo_only=True,
)
async def draft_email(run, subject: str, body: str, to=None, cc=None, reply_to: str = ""):
    run.add_part(cards.email(to, subject, body, cc, reply_to))
    return f"{SHOWN} It is not sent: the user decides that on the card."


@tool(
    "ask_form",
    "Ask several questions at once, as a form.",
    {
        "title": s(""),
        "questions": things(
            "",
            {"question": s(""), "type": s("", enum=cards.FIELDS)},
            {"options": texts("For choice and choices."), "optional": {"type": "boolean"}},
        ),
    },
    solo_only=True,
)
async def ask_form(run, title: str, questions):
    run.add_part(cards.form(title, questions))
    return f"{SHOWN} End your reply now. The answers arrive as the user's next message."


@tool(
    "show_numbers",
    "Show one to eight key figures in large type.",
    {
        "items": things(
            "",
            {"label": s(""), "value": s("Such as $12,400.")},
            {
                "change": s("Such as +12%."),
                "less_is_better": {"type": "boolean"},
                "trend": {"type": "array", "items": {"type": "number"}},
            },
        )
    },
    {"title": s("")},
    solo_only=True,
)
async def show_numbers(run, items, title: str = ""):
    run.add_part(cards.numbers(title, items))
    return SHOWN


@tool(
    "compare",
    "Compare two to five options side by side and mark your pick.",
    {
        "title": s(""),
        "options": texts(""),
        "rows": things("", {"label": s("Such as Price."), "values": texts("One per option.")}),
    },
    {"best": s("The option you would take."), "why": s("")},
    solo_only=True,
)
async def compare(run, title: str, options, rows, best: str = "", why: str = ""):
    run.add_part(cards.comparison(title, options, rows, best, why))
    return SHOWN


@tool(
    "propose_edit",
    "Show a rewrite with what was removed and added. A file changes only once the user accepts.",
    {
        "title": s(""),
        "before": s("The exact text now."),
        "after": s(""),
    },
    {"path": s("The file it is in, if any.")},
    solo_only=True,
)
async def propose_edit(run, title: str, before: str, after: str, path: str = ""):
    if path:
        path = inside(run, path)
        content = (await computer.read_file(path)).decode()
        if "\r\n" in content and "\r\n" not in before:
            before, after = before.replace("\n", "\r\n"), after.replace("\n", "\r\n")
        if not before or (n := content.count(before)) != 1:
            raise ToolError(f"The text before occurs {n if before else 0} times in the file; it must occur once.")
    run.add_part(cards.edit(title, before, after, path))
    return f"{SHOWN} {'The file is unchanged until the user accepts.' if path else 'They can copy the new text.'}"


@tool(
    "show_calendar",
    "Show events on a calendar, and free times the user can pick.",
    {"title": s("")},
    {
        "events": things(
            "",
            {"title": s(""), "start": s("2027-01-31T14:00, or 2027-01-31 for all day.")},
            {"end": s(""), "where": s("")},
        ),
        "free": things("", {"start": s(""), "end": s("")}),
    },
    solo_only=True,
)
async def show_calendar(run, title: str, events=None, free=None):
    part = cards.calendar(title, events, free, prompts.zone())
    run.add_part(part)
    return f"{SHOWN} A time they pick arrives as their next message." if part["free"] else SHOWN


@tool(
    "show_checklist",
    "Give the user a list to tick off themselves, such as packing. Not for your own steps.",
    {"title": s(""), "items": texts("")},
    solo_only=True,
)
async def show_checklist(run, title: str, items):
    run.add_part(cards.checklist(title, items))
    return SHOWN


async def picture(run, source: str) -> str:
    """Keeps a copy of a picture from a file or the web, and returns its name."""
    if source.startswith(("http://", "https://")):
        check_site(source)
        data = await computer.fetch_picture(source, sites.listed())
    else:
        data = await computer.read_file(inside(run, source))
    if not (kind := cards.picture_type(data)):
        raise ToolError("it is not a PNG, JPEG, GIF or WebP picture")
    if len(data) > MAX_PICTURE:
        raise ToolError("it is larger than 8 MB")
    return prompts.store_picture(data, kind)


@tool(
    "show_images",
    "Show up to 12 pictures, from files or links that lead to the picture itself.",
    {"images": things("", {"source": s("Path or link.")}, {"caption": s("")})},
    {"title": s("")},
    solo_only=True,
)
async def show_images(run, images, title: str = ""):
    wanted = cards.each(images, "images", 12, "source")
    web = [str(w["source"]).startswith(("http://", "https://")) for w in wanted]
    got = await asyncio.gather(*(picture(run, str(w["source"])) for w in wanted), return_exceptions=True)
    shown, failed = [], []
    for w, result, online in zip(wanted, got, web, strict=True):
        source = str(w["source"])
        if isinstance(result, ToolError | computer.ComputerError):
            failed.append(f"{source[:200]}: {result}")
        elif isinstance(result, BaseException):
            raise result
        else:
            link = source if online else ""
            shown.append({"image": result, "caption": cards.line(w.get("caption"), 200), "url": link})
    note = "\nThese could not be shown:\n" + "\n".join(failed) if failed else ""
    if not shown:
        raise ToolError(f"No picture could be shown.{note}")
    run.add_part(cards.card("gallery", title, images=shown))
    return f"{SHOWN} {len(shown)} pictures.{note}"


@tool(
    "show_sources",
    "List web pages you opened or found, each with a line on what it says.",
    {"sources": things("", {"title": s(""), "url": s("")}, {"summary": s("")})},
    {"title": s("")},
    solo_only=True,
)
async def show_sources(run, sources, title: str = ""):
    run.add_part(cards.sources(title or "Sources", sources))
    return SHOWN


STREET = 26  # in the lookup's own ranking. Less than this is a whole district or city
GEOCODER = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q="


@tool(
    "show_map",
    "Show places on a map. Without coordinates, the address is looked up.",
    {
        "places": things(
            "",
            {"name": s("")},
            {
                "address": s("With the city."), "note": s(""),
                "lat": {"type": "number"}, "lon": {"type": "number"},
            },
        )
    },
    {"title": s("")},
    solo_only=True,
)  # fmt: skip
async def show_map(run, places, title: str = ""):
    found = cards.places(places)
    missing = [p for p in found if p["lat"] is None]
    if len(missing) > 10:
        raise ToolError("At most 10 places can be looked up at once. Give coordinates, or show fewer.")
    unknown, rough, asked = [], [], 0
    for p in missing:
        hit = None
        for words in dict.fromkeys(filter(None, [f"{p['name']}, {p['address']}".strip(", "), p["address"]])):
            if asked:
                await asyncio.sleep(1.1)  # the service allows one question a second
            asked += 1
            url = GEOCODER + quote(words)
            check_site(url)
            try:
                hit = json.loads((await computer.read_page(url, sites.listed()))["text"])[0]
                p["lat"], p["lon"] = float(hit["lat"]), float(hit["lon"])
                break
            except (ValueError, LookupError, TypeError):
                hit = None
        if not hit:
            unknown.append(p["name"])
        elif hit.get("place_rank", 30) < STREET:
            p["rough"] = True
            rough.append(p["name"])
    known = [p for p in found if p["lat"] is not None]
    note = f" Not found on the map, so left out: {', '.join(unknown)}." if unknown else ""
    if rough:
        note += f" Only the area was found, so the pin is approximate: {', '.join(rough)}."
    if not known:
        raise ToolError(f"None of the places could be found.{note} Try a full address with the city.")
    run.add_part(cards.card("map", title, places=known))
    return SHOWN + note
