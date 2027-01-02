"""The tools that show something from a connected service. A bot sees one only while its service is connected."""

import asyncio

from . import cards, computer, prompts, services
from .card_tools import SHOWN, picture, s, things
from .tools import ToolError, connector_tool, tool, use_connector


def through(run, host: str) -> services.Read:
    """Asks the service as the bot, under the same rules as when it uses the connector itself."""

    async def read(name: str, args: dict):
        offered = connector_tool(services.connected(host).id, name)
        if not offered:
            raise ToolError(f"{services.NAMES[host]} does not offer {name}, which this card needs.")
        result = await use_connector(run, offered, args)
        return services.parsed(host, result.text, result.error)

    return read


def put(run, part: dict) -> str:
    run.add_part(part)
    return f"{SHOWN} It says:\n{cards.as_text(part)}"


@tool(
    "show_pull_request",
    "Show a GitHub pull request with its checks and reviews, which the user can merge or comment on. It is looked up "
    "for you: no need to read it first.",
    {"repo": s("owner/name"), "number": {"type": "integer"}},
    solo_only=True,
    host=services.GITHUB,
)
async def show_pull_request(run, repo: str, number):
    return put(run, await services.pull(through(run, services.GITHUB), repo, number))


@tool(
    "show_inbox",
    "Show Gmail threads sorted by what they need from the user. Search first, then give the ids of those that matter. "
    "Sender and subject are looked up.",
    {
        "threads": things(
            "",
            {
                "id": s("Thread id."),
                "group": s("reply: needs an answer. read: worth knowing. later: can wait.", enum=services.GROUPS),
            },
            {"note": s("What it wants from them, in a few words.")},
        )
    },
    {"title": s("")},
    solo_only=True,
    host=services.GMAIL,
)
async def show_inbox(run, threads, title: str = ""):
    part, missing = await services.inbox(through(run, services.GMAIL), title, threads)
    return put(run, part) + (f"\nNot found: {', '.join(missing)}" if missing else "")


@tool(
    "show_day",
    "Show one day of the user's Google Calendar, with clashes and invitations to answer. It is looked up for you.",
    {},
    {"date": s("2027-01-31. Today if left out.")},
    solo_only=True,
    host=services.CALENDAR,
)
async def show_day(run, date: str = ""):
    return put(run, await services.day(through(run, services.CALENDAR), date, prompts.zone()))


@tool(
    "show_tasks",
    "Show the Todoist tasks that are due today or overdue, to tick off or postpone. They are looked up for you.",
    solo_only=True,
    host=services.TODOIST,
)
async def show_tasks(run):
    return put(run, await services.tasks(through(run, services.TODOIST), prompts.zone()))


@tool(
    "show_items",
    "Show one or more things from a connected service, such as an issue, deployment, error, payment or page. Look them "
    "up first, and copy what the service says. Buttons let the user act themselves.",
    {
        "service": s("Name of the connector."),
        "items": things(
            "",
            {"title": s("")},
            {
                "ref": s("Its short id, such as ENG-42."),
                "url": s(""),
                "status": s(""),
                "mood": s("Of the status.", enum=services.MOODS),
                "amount": s("Such as $49.00."),
                "facts": things("", {"label": s(""), "value": s("")}),
                "text": s("A short extract."),
                "code": s("SQL, or the lines of an error."),
                "image": s("Link to its preview picture."),
                "buttons": things(
                    "Without a tool, the press comes back to you as a message.",
                    {"label": s("Such as Mark as done.")},
                    {
                        "tool": s("A tool of this connector."),
                        "args": {"type": "object", "description": "All its arguments, ready to run."},
                        "then": s("The status once it is done."),
                    },
                ),
            },
        ),
    },
    {"title": s("")},
    solo_only=True,
    host="*",
)
async def show_items(run, service: str, items, title: str = ""):
    part = services.items(service, title, items)
    given = cards.each(items, "items", 12, "title")
    wanted = [(shown, str(i["image"])) for shown, i in zip(part["items"], given, strict=True) if i.get("image")]
    found = await asyncio.gather(*(picture(run, source) for _, source in wanted), return_exceptions=True)
    failed = []
    for (shown, _), result in zip(wanted, found, strict=True):
        if isinstance(result, ToolError | computer.ComputerError):
            failed.append(f"{shown['title']}: {result}")
        elif isinstance(result, BaseException):
            raise result
        else:
            shown["image"] = result
    run.add_part(part)
    return SHOWN + ("\nThese have no picture:\n" + "\n".join(failed) if failed else "")
