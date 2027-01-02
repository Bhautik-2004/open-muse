"""Runs bots: one worker per conversation, one Run per bot turn, plus subagents."""

import asyncio
import base64
import contextlib
import json
import logging
import re
import secrets
import time
import uuid
from contextvars import ContextVar

import httpx

from . import card_actions, config, db, engines, events, prompts, providers, sentinel, spending, tools

log = logging.getLogger(__name__)

START_BUDGET = 300_000  # characters of history sent to a model, halved if the model says it is too long
MIN_BUDGET = 12_000
RECAP_AT = 120_000  # characters of a main chat after which its older part is folded into a recap
RECAP_KEEP = 30_000  # and how much of the newest part stays word for word
CHECKIN_STEPS = 15
MAX_HOPS = 12  # bot-to-bot handoffs per user message in a group
TOO_LONG = re.compile(r"context.{0,20}(length|window|limit)|too long|too large|maximum.{0,30}tokens|exceed", re.I)

# Models that said a request was too long. They get fewer tools from then on.
_small: set[tuple[str, str]] = set()

# The tool part being worked on, so parallel calls each know which card is waiting.
_current: ContextVar[dict | None] = ContextVar("current_part", default=None)
_waiting: dict[str, asyncio.Future] = {}
runs_by_token: dict[str, "Run"] = {}
_workers: dict[str, "Worker"] = {}
checkins: dict[str, asyncio.Task] = {}  # by conversation; see initiative.py
_background: set[asyncio.Task] = set()


class RunError(Exception):
    """A failure with a message meant for the user."""


class Control:
    """Whether the user is holding the browser. Bots wait while they are."""

    GRACE = 30  # seconds without a viewer before control is given back

    def __init__(self):
        self.held = False
        self.viewers = 0
        self.free = asyncio.Event()
        self.free.set()

    def set(self, held: bool) -> None:
        self.held = held
        self.free.clear() if held else self.free.set()
        events.publish("control", held=held)

    @contextlib.contextmanager
    def viewer(self):
        """Wraps one connected desktop view. Closing the last one must not leave bots waiting forever."""
        self.viewers += 1
        try:
            yield
        finally:
            self.viewers -= 1
            spawn(self._release_if_abandoned())

    async def _release_if_abandoned(self) -> None:
        await asyncio.sleep(self.GRACE)
        if self.held and not self.viewers:
            self.set(False)


control = Control()


def spawn(coro) -> asyncio.Task:
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
    return task


def notify(title: str, conversation_id: str, preview: str = "") -> None:
    """The preview stays between this server and its own UI. The push address may be a public topic."""
    events.publish("notify", title=title, preview=preview[:200], conversation_id=conversation_id)
    if url := db.setting("notify_url"):

        async def push():
            with contextlib.suppress(httpx.HTTPError):
                async with httpx.AsyncClient(timeout=10) as client:
                    await client.post(url, content=title.encode())

        spawn(push())


def save_image(b64: str) -> str:
    data = base64.b64decode(b64)
    name = uuid.uuid4().hex + (".png" if data[:4] == b"\x89PNG" else ".jpg")
    (config.IMAGE_DIR / name).write_bytes(data)
    return name


class Run:
    def __init__(self, bot: dict, conversation: dict, parent: "Run | None" = None, task: str = "", checkin=False):
        self.bot, self.conversation, self.parent = bot, conversation, parent
        self.depth = parent.depth + 1 if parent else 0
        self.home = f"{config.WORKSPACE}/{bot['slug']}"
        self.token = secrets.token_urlsafe(32)
        self.parts: list[dict] = []
        self.step = 0
        self.usage = {"input": 0, "output": 0}
        self.recent: list[str] = parent.recent if parent else []
        self.task = task  # set when this run answers a task of its own and not the chat: subagents and check-ins
        self.checkin = checkin
        self.request = parent.request if parent else task  # only what the user asked, for the approval layer
        self.question = task  # all of it, with any data that came along
        self.seen = 0.0
        self.asked: dict | None = None  # the message this run answers
        self.message_id = parent.message_id if parent else ""
        self.activity = "Thinking"  # what it is doing between tool calls; shown live, never stored
        self.card: dict | None = None  # for a subagent, the delegate call it belongs to
        self.helper: dict = {}  # and its own line on that card
        self._waits: dict[str, list] = {}  # tool part id -> [open requests, since when]
        self._flush_handle: asyncio.TimerHandle | None = None

    # -- the visible message ---------------------------------------------

    def open_message(self) -> None:
        row = db.insert(
            "messages",
            conversation_id=self.conversation["id"],
            role="bot",
            bot_id=self.bot["id"],
            parts=[],
            status="running",
        )
        self.message_id, self.parts, self.step = row["id"], [], 0
        self.usage = {"input": 0, "output": 0}
        self.opened = time.time()
        events.publish("message", message=self.live(row))

    def close_message(self, status: str) -> None:
        if self._flush_handle:
            self._flush_handle.cancel()
            self._flush_handle = None
        for part in self.parts:
            if part["type"] == "tool" and part["status"] in ("running", "waiting"):
                part["status"] = "stopped"
                for helper in part.get("helpers", ()):
                    if helper["status"] in ("running", "waiting"):
                        helper["status"] = "stopped"
        self.usage["seconds"] = round(time.time() - self.opened, 1)
        self._save(status)
        db.update("conversations", self.conversation["id"], updated=time.time())

    def _save(self, status: str) -> None:
        row = db.update("messages", self.message_id, parts=self.parts, status=status, usage=self.usage)
        if row:
            events.publish("message", message=self.live(row))

    def live(self, row: dict) -> dict:
        return {**row, "activity": self.activity} if row["status"] == "running" else row

    def set_activity(self, activity: str) -> None:
        if activity != self.activity:
            self.activity = activity
            self.changed()

    def changed(self) -> None:
        if self.parent or self.checkin:  # neither has a message on screen
            return
        if not self._flush_handle:

            def flush():
                self._flush_handle = None
                self._save("running")

            self._flush_handle = asyncio.get_running_loop().call_later(0.08, flush)

    def add_text(self, text: str) -> None:
        self.activity = "Writing"
        last = self.parts[-1] if self.parts else None
        if last and last["type"] == "tool" and last["step"] == self.step:
            self.step += 1  # CLI engines do not report steps; speaking after a tool starts one
        if last and last["type"] == "text" and last["step"] == self.step:
            last["text"] += text
        else:
            self.parts.append({"type": "text", "text": text, "step": self.step})
        self.changed()

    def add_part(self, part: dict) -> None:
        self.parts.append(part)
        self.changed()

    def set_plan(self, steps: list[dict]) -> None:
        self.parts = [p for p in self.parts if p["type"] != "plan"]
        self.add_part({"type": "plan", "steps": steps})

    def final_text(self) -> str:
        """The text after the last tool call: the answer, without the narration before it."""
        texts: list[str] = []
        for part in reversed(self.parts):
            if part["type"] == "tool":
                break
            if part["type"] == "text":
                texts.append(part["text"])
        return "\n".join(reversed(texts)).strip()

    def spend(self, usage: dict) -> None:
        self.usage["input"] += usage.get("input") or 0
        self.usage["output"] += usage.get("output") or 0
        spending.add(self.bot["id"], usage)

    def only_reacted(self) -> bool:
        return bool(self.parts) and all(p["type"] == "tool" and p["name"] == "react" for p in self.parts)

    # -- tools ------------------------------------------------------------

    async def execute(self, id: str, name: str, args: dict, extra: dict | None = None) -> tools.Result:
        part = {"type": "tool", "id": id, "name": name, "input": args, "status": "running", "step": self.step}
        part["started"] = time.time()
        if extra:
            part["extra"] = extra
        brief = f"{name} {str(args)[:1500]}"
        if self.parent:
            self._report(name, args)
            token = None  # keep the parent's card as the current one
        else:
            self.add_part(part)
            token = _current.set(part)
        try:
            if self.bot["engine"] != "api" and spending.over():  # their usage only arrives at the end
                result = tools.Result("Today's token limit is used up. Stop here and say so.", error=True)
            else:
                result = await tools.call(self, name, args)
        finally:
            if token:
                _current.reset(token)
            self.recent.append(brief)
            del self.recent[:-8]
        part["status"] = "denied" if result.denied else "error" if result.error else "done"
        part["output"] = result.text
        part["seconds"] = round(time.time() - part["started"] - part.pop("waited", 0), 1)
        self.activity = "Thinking"
        if result.image and not self.parent:
            part["image"] = save_image(result.image)
        if not self.bot["vision"] and result.image:
            result = tools.Result(result.text + "\n[This model cannot see images.]", error=result.error)
        self.changed()
        return result

    def _report(self, name: str, args: dict) -> None:
        """Show on the parent's card what this subagent is doing."""
        if not self.card:
            return
        self.helper["steps"] += 1
        brief = {k: v[:200] if isinstance(v, str) else v for k, v in args.items() if isinstance(v, str | int | float)}
        self.helper["tool"] = {"name": name, "input": brief}
        self.card.setdefault("log", []).append(f"{name} {str(next(iter(args.values()), ''))[:100]}")
        del self.card["log"][:-50]
        self.parent.changed()

    def _pause(self, part: dict) -> None:
        """A request opened on this tool call. Subagents can have several open on one card."""
        wait = self._waits.setdefault(part["id"], [0, time.time()])
        wait[0] += 1
        part["status"] = "waiting"
        self.changed()

    def _resume(self, part: dict) -> None:
        wait = self._waits[part["id"]]
        wait[0] -= 1
        if wait[0]:
            return
        del self._waits[part["id"]]
        part["waited"] = part.get("waited", 0) + time.time() - wait[1]  # not the tool's own time
        if part["status"] == "waiting":
            part["status"] = "running"
        self.changed()

    async def _wait(self, **approval) -> dict:
        """Put a card in front of the user and wait, however long it takes."""
        row = db.insert(
            "approvals", conversation_id=self.conversation["id"], message_id=self.message_id, bot_id=self.bot["id"],
            status="pending", **approval,
        )  # fmt: skip
        future = asyncio.get_running_loop().create_future()
        _waiting[row["id"]] = future
        part = self.card if self.parent else _current.get()
        root = self.parent or self
        if self.helper:
            self.helper |= {"status": "waiting", "approval": row["id"]}
        if part:
            root._pause(part)
        events.publish("approval", approval=row)
        notify(f"{self.bot['name']} needs you: {row['title']}", self.conversation["id"])
        try:
            return await future
        except asyncio.CancelledError:
            row = db.update("approvals", row["id"], status="expired", resolved=time.time())
            events.publish("approval", approval=row)
            raise
        finally:
            _waiting.pop(row["id"], None)
            if self.helper:
                self.helper["status"] = "running"
                self.helper.pop("approval", None)
            if part:
                root._resume(part)

    async def gate(self, action: sentinel.Action, ask: bool = False) -> bool:
        """Returns whether the user was asked. Raises if the action may not go ahead."""
        if self.checkin and (ask or action.consequential or action.forbidden):
            raise tools.ToolError("A check-in can look but not act. Offer this to the user with suggest instead.")
        if ask:
            verdict = sentinel.Verdict(sentinel.ASK)
        else:
            verdict = await sentinel.judge(self.bot, action, self.request, self.recent, self.spend)
        if verdict.decision == sentinel.ALLOW:
            return False
        if verdict.decision == sentinel.DENY:
            raise tools.ToolError(f"Blocked by the approval layer: {verdict.reason}")
        answer = await self._wait(
            kind="action", tool=action.tool, title=action.title, detail=action.detail, reason=verdict.reason,
            rule_key=action.rule_key,
        )  # fmt: skip
        if answer["status"] != "approved":
            tools.refused(answer)
        return True

    async def wait_for_control(self) -> None:
        await control.free.wait()

    async def ask_takeover(self, reason: str) -> None:
        answer = await self._wait(
            kind="takeover", tool="browser", title=reason[:500], detail={}, reason="", rule_key=""
        )
        if answer["status"] != "approved":
            note = f' They said: "{answer["note"]}"' if answer["note"] else ""
            raise tools.Denied(f"The user declined to take over.{note}")

    async def subagents(self, tasks: list[str]) -> list[str | BaseException]:
        card = _current.get()
        helpers = [{"task": t, "status": "running", "steps": 0} for t in tasks]
        if card:
            card["helpers"] = helpers
            self.changed()
        return await asyncio.gather(
            *(self._subagent(t, card, h) for t, h in zip(tasks, helpers, strict=True)), return_exceptions=True
        )

    async def _subagent(self, task: str, card: dict | None, helper: dict) -> str:
        child = Run(self.bot, self.conversation, parent=self, task=task)
        child.card, child.helper = card, helper
        runs_by_token[child.token] = child
        started = time.time()
        status = "error"
        try:
            await child.think()
            status = "done"
        except asyncio.CancelledError:
            status = "stopped"
            raise
        finally:
            helper |= {"status": status, "seconds": round(time.time() - started, 1)}
            self.changed()
            runs_by_token.pop(child.token, None)
            self.usage["input"] += child.usage["input"]
            self.usage["output"] += child.usage["output"]
        return child.final_text() or "(no report)"

    # -- thinking ---------------------------------------------------------

    def messages(self) -> list[dict]:
        rows = db.query(
            "SELECT * FROM messages WHERE conversation_id = ? AND id != ? ORDER BY created, rowid",
            self.conversation["id"], self.message_id,
        )  # fmt: skip
        if rows:
            self.seen = rows[-1]["created"]
        asked = [m for m in rows if m["role"] in ("user", "event")]
        if asked:
            self.asked = asked[-1]
            self.request = prompts.request_text(asked[-1])
            self.question = prompts.plain_text(asked[-1])
        return rows

    def absorb(self) -> list[dict]:
        """Messages the user sent while this run was working."""
        rows = db.query(
            "SELECT * FROM messages WHERE conversation_id = ? AND role = 'user' AND created > ? ORDER BY created",
            self.conversation["id"], self.seen,
        )  # fmt: skip
        if rows:
            self.seen = rows[-1]["created"]
            self.asked = rows[-1]
            self.request += "\n\n" + "\n".join(map(prompts.request_text, rows))
            self.question += "\n\n" + "\n".join(map(prompts.plain_text, rows))
        return rows

    async def think(self) -> None:
        spending.check()
        if self.bot["engine"] == "api":
            await self._think_api()
        else:
            await engines.think(self)

    async def _recap(self, provider: dict, rows: list[dict]) -> list[dict]:
        """A main chat never ends, so its older part becomes a recap. Returns the messages still sent in full."""
        rows = [m for m in rows if m["created"] > (self.conversation["recap_until"] or 0)]
        if sum(map(prompts._size, prompts.build_history(rows, self.bot, False))) <= RECAP_AT:
            return rows
        keep, size = len(rows) - 1, 0
        while keep > 0 and size < RECAP_KEEP:
            size += len(str(rows[keep]["parts"]))
            keep -= 1
        while keep < len(rows) - 1 and rows[keep]["role"] == "bot":  # start on something the bot was asked
            keep += 1
        old = rows[:keep]
        if not old:
            return rows
        self.set_activity("Going back over the chat")
        before = self.conversation["recap"]
        chat = (f"# Earlier recap\n{before}\n\n" if before else "") + engines.transcript(old, self.bot, False)
        try:
            turn = await providers.stream(
                provider, self.bot["model"], prompts.RECAP, [{"role": "user", "text": chat}], max_tokens=4000
            )
        except Exception as e:  # not worth failing the reply over: the history is trimmed to fit instead
            log.warning("could not write a recap: %s", e)
            return rows
        if not turn.text.strip():
            return rows
        self.spend(turn.usage)
        self.conversation = db.update(
            "conversations", self.conversation["id"], recap=turn.text.strip(), recap_until=old[-1]["created"]
        )
        return rows[keep:]

    async def _think_api(self) -> None:
        provider = db.get("providers", self.bot["provider_id"] or "")
        if not provider or not self.bot["model"]:
            raise RunError(f"{self.bot['name']} has no model yet. Choose one in the bot's settings.")
        group = self.conversation["kind"] == "group"
        if self.parent or self.task:
            history = [{"role": "user", "text": self.task, "images": []}]
        else:
            rows = self.messages()
            if self.conversation.get("main"):
                rows = await self._recap(provider, rows)
            history = prompts.build_history(rows, self.bot, group)
            if recap := self.conversation.get("recap"):
                history[0]["text"] = f"[Recap of the chat before this]\n{recap}\n\n{history[0]['text']}"
        model = (provider["id"], self.bot["model"])
        system = prompts.system_prompt(self.bot, self.conversation, self.home, self.depth, model in _small)
        specs = tools.specs(self, model in _small)
        budget = START_BUDGET
        limit = CHECKIN_STEPS if self.checkin else config.MAX_STEPS
        for _ in range(limit):
            spending.check()
            self.step += 1
            self.set_activity("Thinking")
            history = prompts.fit(history, budget, self.task or self.question)
            while True:
                before = len(self.parts)
                try:
                    turn = await providers.stream(provider, self.bot["model"], system, history, specs, self.add_text)
                    break
                except Exception as e:
                    if len(self.parts) != before or not TOO_LONG.search(str(e)) or budget // 2 < MIN_BUDGET:
                        raise
                    if model not in _small:
                        _small.add(model)
                        system = prompts.system_prompt(self.bot, self.conversation, self.home, self.depth, True)
                        specs = tools.specs(self, True)
                    budget //= 2
                    history = prompts.fit(history, budget, self.task or self.question)
            self.spend(turn.usage)
            history.append({"role": "assistant", "text": turn.text, "calls": turn.calls, "raw": turn.raw})
            if turn.calls:
                results = []
                for call in turn.calls:
                    if turn.truncated and call is turn.calls[-1]:
                        # Its arguments may have been cut off mid-way, even if they still parse.
                        result = tools.Result(
                            "Your reply hit the length limit. Split this into smaller calls.", error=True
                        )
                    else:
                        result = await self.execute(call["id"], call["name"], call["input"], call.get("extra"))
                    results.append(
                        {"id": call["id"], "text": result.text, "image": result.image, "error": result.error}
                    )
                history.append({"role": "tool", "results": results})
            new = [] if self.parent or self.task else self.absorb()
            if new:
                # Continue below what the user just said, so the chat still reads in order.
                self.close_message("done")
                self.open_message()
                history += prompts.build_history(new, self.bot, group)
                worker(self.conversation["id"]).drop(self.bot["id"])
            elif not turn.calls:
                return
        raise RunError(f"Stopped after {limit} steps. Send a message to continue.")

    async def start(self) -> None:
        self.open_message()
        runs_by_token[self.token] = self
        status = "error"
        try:
            await self.think()
            status = "done"
        except asyncio.CancelledError:
            status = "stopped"
            raise
        except spending.LimitReached as e:
            self.parts.append({"type": "error", "text": str(e)})
            if db.setting("limit_told") != spending.today():
                db.set_setting("limit_told", spending.today())
                notify("Bots paused: today's token limit is used up", self.conversation["id"])
        except (RunError, engines.EngineError) as e:
            self.parts.append({"type": "error", "text": str(e)})
        except Exception as e:
            log.exception("run failed")
            self.parts.append({"type": "error", "text": f"{type(e).__name__}: {e}"[:1500]})
        finally:
            runs_by_token.pop(self.token, None)
            self.close_message(status)


class Worker:
    """Runs a conversation's bots one at a time, in the order they were asked."""

    def __init__(self, conversation_id: str):
        self.id = conversation_id
        self.queue: list[str] = []
        self.hops = 0
        self.task: asyncio.Task | None = None

    def add(self, bot_ids: list[str]) -> None:
        self.queue += [id for id in bot_ids if id not in self.queue]
        if self.queue and not self.task:
            self.task = asyncio.create_task(self._work())

    def drop(self, bot_id: str) -> None:
        if bot_id in self.queue:
            self.queue.remove(bot_id)

    async def _work(self) -> None:
        try:
            while self.queue:
                bot = db.get("bots", self.queue.pop(0))
                conversation = db.get("conversations", self.id)
                if not bot or not conversation:
                    continue
                run = Run(bot, conversation)
                await run.start()
                if conversation["kind"] == "group":
                    self._hand_off(run, conversation)
                if not self.queue and (run.final_text() or not run.only_reacted()):
                    what = "replied" if conversation["main"] else f"is done: {conversation['title']}"
                    notify(f"{bot['name']} {what}", self.id, run.final_text())
        finally:
            self.task = None
            if not self.queue:
                _workers.pop(self.id, None)

    def _hand_off(self, run: Run, conversation: dict) -> None:
        others = [b for id in conversation["bot_ids"] if id != run.bot["id"] and (b := db.get("bots", id))]
        named = prompts.mentions(run.final_text(), others)
        if named and self.hops < MAX_HOPS:
            self.hops += len(named)
            self.queue += [id for id in named if id not in self.queue]

    async def stop(self) -> None:
        self.queue.clear()
        if task := self.task:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


def working_on(message_id: str) -> Run | None:
    """The run that is still writing this message."""
    found = (r for r in runs_by_token.values() if r.message_id == message_id and not r.parent and not r.checkin)
    return next(found, None)


def with_activity(message: dict) -> dict:
    run = working_on(message["id"])
    return run.live(message) if run else message


def worker(conversation_id: str) -> Worker:
    return _workers.setdefault(conversation_id, Worker(conversation_id))


def new_conversation(bot_ids: list[str], title: str = "New chat") -> dict:
    now = time.time()
    row = db.insert(
        "conversations",
        kind="group" if len(bot_ids) > 1 else "dm",
        title=title,
        bot_ids=bot_ids,
        created=now,
        updated=now,
    )
    events.publish("changed", what="conversations")
    return row


def main_chat(bot_id: str) -> dict:
    """The one ongoing chat with a bot. Everything else is a side chat."""
    found = db.one(
        "SELECT * FROM conversations WHERE main = 1 AND kind = 'dm' AND bot_ids = ? ORDER BY created",
        json.dumps([bot_id]),
    )
    if found:
        return found
    row = db.update("conversations", new_conversation([bot_id], "Main chat")["id"], main=1)
    events.publish("changed", what="conversations")
    return row


def busy(conversation_id: str) -> bool:
    return conversation_id in _workers


def drop_checkin(conversation_id: str) -> None:
    if task := checkins.pop(conversation_id, None):
        task.cancel()


def post(conversation_id: str, parts: list[dict], role: str = "user", targets: list[str] | None = None) -> dict:
    drop_checkin(conversation_id)  # it was about to speak for a moment that has passed
    conversation = db.get("conversations", conversation_id)
    if role == "user" and (news := card_actions.news(conversation_id)):
        parts = [*parts, {"type": "cards", "text": news}]
    message = db.insert("messages", conversation_id=conversation_id, role=role, parts=parts, status="done")
    # Data from outside names nobody: an @mention in it must not pick who answers.
    text = prompts.plain_text({"parts": [p for p in parts if p["type"] not in ("data", "cards")]})
    title = conversation["title"]
    if title == "New chat" and text:
        title = text.split("\n")[0][:60]
    db.update("conversations", conversation_id, updated=time.time(), title=title)
    events.publish("message", message=message)
    events.publish("changed", what="conversations")
    if targets is None:
        bots = [b for id in conversation["bot_ids"] if (b := db.get("bots", id))]
        targets = prompts.mentions(text, bots) or [b["id"] for b in bots[:1]]
    w = worker(conversation_id)
    w.hops = 0
    w.add(targets)
    return message


async def stop(conversation_id: str) -> None:
    drop_checkin(conversation_id)
    if w := _workers.get(conversation_id):
        await w.stop()


async def resend(conversation_id: str, message: dict, text: str) -> dict:
    """Ask again in other words. What followed is removed; what bots already did stays done."""
    await stop(conversation_id)
    gone = db.query(
        "SELECT id FROM messages WHERE conversation_id = ? AND (created, rowid) >= "
        "(SELECT created, rowid FROM messages WHERE id = ?)", conversation_id, message["id"],
    )  # fmt: skip
    ids = [m["id"] for m in gone]
    for id in ids:
        db.execute("DELETE FROM messages WHERE id = ?", id)
    # CLI engines keep their own record of the chat, which now says too much. They start over from ours.
    db.execute("DELETE FROM cli_sessions WHERE conversation_id = ?", conversation_id)
    if message["created"] <= (db.get("conversations", conversation_id)["recap_until"] or 0):
        db.update("conversations", conversation_id, recap="", recap_until=0)
    events.publish("removed", conversation_id=conversation_id, ids=ids)
    parts = [{"type": "text", "text": text}] if text.strip() else []
    return post(conversation_id, parts + [p for p in message["parts"] if p["type"] not in ("text", "via")])


async def set_members(conversation: dict, bot_ids: list[str]) -> None:
    removed = set(conversation["bot_ids"]) - set(bot_ids)
    db.update("conversations", conversation["id"], bot_ids=bot_ids)
    if w := _workers.get(conversation["id"]):
        for id in removed:
            w.drop(id)
    working = db.one("SELECT bot_id FROM messages WHERE conversation_id = ? AND status = 'running'", conversation["id"])
    if working and working["bot_id"] in removed:
        await stop(conversation["id"])


async def stop_all() -> None:
    for id in list(checkins):
        drop_checkin(id)
    await asyncio.gather(*(w.stop() for w in list(_workers.values())))


def resolve(approval_id: str, approved: bool, note: str = "", always: bool = False) -> dict | None:
    row = db.get("approvals", approval_id)
    future = _waiting.get(approval_id)
    if not row or row["status"] != "pending" or not future or future.done():
        return None
    status = "approved" if approved else "denied"
    if approved and always and row["rule_key"]:
        db.insert("rules", bot_id=row["bot_id"], tool=row["tool"], rule_key=row["rule_key"], title=row["title"])
    row = db.update("approvals", approval_id, status=status, note=note, resolved=time.time())
    future.set_result(row)
    events.publish("approval", approval=row)
    return row


def recover() -> None:
    """After a restart nothing is running, so close whatever was left open."""
    db.execute("UPDATE messages SET status = 'interrupted' WHERE status = 'running'")
    db.execute("UPDATE approvals SET status = 'expired' WHERE status = 'pending'")
