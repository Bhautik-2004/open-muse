"""CLI engines: Claude Code, Codex and OpenCode as the thinking part of a bot.

They run inside the computer as the `engine` user with their own tools switched off. Everything they do goes
through this server's MCP endpoint, so all engines share the same tools and the same approval layer.
"""

import contextlib
import json
import re
from collections.abc import Iterator
from typing import TYPE_CHECKING

from . import computer, config, db, prompts, providers, security

if TYPE_CHECKING:
    from .runner import Run


class EngineError(Exception):
    pass


class ModelError(EngineError):
    """The model itself refused or kept failing, so starting over would not help."""


NAMES = {"claude": "Claude Code", "codex": "Codex", "opencode": "OpenCode"}
KEY_KIND = {"claude": "anthropic", "codex": "openai"}  # which saved provider can stand in for a sign-in
TOKEN_VAR = "MUSE_MCP_TOKEN"
DAY_MS = 24 * 60 * 60 * 1000  # a tool call can wait on the user for a long time


MAX_FAILURES = 5
# Trying again will not help with these.
HOPELESS = re.compile(
    r"usage limit|quota|billing|credit|insufficient|subscri|not logged in|unauthorized|invalid.{0,20}key|\b40[134]\b"
    r"|authenticat|key has expired|model.{0,30}not (found|exist|supported)",
    re.I,
)


def toml(value) -> str:
    """JSON strings, arrays and booleans are valid TOML as long as non-ASCII is not escaped."""
    return json.dumps(value, ensure_ascii=False)


def claude(system: str, model: str, session: str | None, url: str, key: tuple[str, str] | None):
    mcp = {
        "mcpServers": {"muse": {"type": "http", "url": url, "headers": {"Authorization": f"Bearer ${{{TOKEN_VAR}}}"}}}
    }
    argv = [
        "claude", "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--tools", "", "--strict-mcp-config", "--mcp-config", json.dumps(mcp), "--allowedTools", "mcp__muse",
        "--permission-mode", "dontAsk", "--setting-sources", "", "--system-prompt-snapshot", "off",
        "--system-prompt", system,
    ]  # fmt: skip
    if model:
        argv += ["--model", model]
    if session:
        argv += ["--resume", session]
    env = {
        "MCP_TOOL_TIMEOUT": str(DAY_MS),
        "MAX_MCP_OUTPUT_TOKENS": "60000",
        "ENABLE_TOOL_SEARCH": "false",
        "DISABLE_AUTOUPDATER": "1",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    }
    if key:
        env["ANTHROPIC_API_KEY"] = key[0]
        if key[1]:
            env["ANTHROPIC_BASE_URL"] = key[1]
    return argv, env


def codex(system: str, model: str, session: str | None, url: str, key: tuple[str, str] | None):
    settings = {
        "mcp_servers.muse.url": url,
        "mcp_servers.muse.bearer_token_env_var": TOKEN_VAR,
        "mcp_servers.muse.tool_timeout_sec": DAY_MS // 1000,
        "mcp_servers.muse.default_tools_approval_mode": "approve",
        "mcp_servers.muse.required": True,
        "developer_instructions": system,
        "sandbox_mode": "read-only",
        "approval_policy": "never",
        "web_search": "disabled",
    }
    if key and key[1]:
        settings["openai_base_url"] = key[1]
    argv = ["codex", "exec"]
    if session:
        argv.append("resume")
    argv += ["--json", "--skip-git-repo-check", "--ignore-user-config"]
    for feature in ("shell_tool", "multi_agent", "image_generation", "view_image"):
        argv += ["--disable", feature]
    for name, value in settings.items():
        argv += ["-c", f"{name}={toml(value)}"]
    if model:
        argv += ["-m", model]
    argv += [session, "-"] if session else ["-"]
    return argv, ({"CODEX_API_KEY": key[0]} if key else {})


def opencode(system: str, model: str, session: str | None, url: str, key: tuple[str, str] | None):
    cfg = {
        "autoupdate": False,
        "share": "disabled",
        "mcp": {
            "muse": {
                "type": "remote",
                "url": url,
                "headers": {"Authorization": f"Bearer {{env:{TOKEN_VAR}}}"},
                "oauth": False,
                "timeout": DAY_MS,
            }
        },
        "permission": {"*": "deny", "muse_*": "allow"},
        "agent": {"muse": {"mode": "primary", "description": "Open Muse bot", "prompt": system}},
    }
    # It retries failed model calls without a word on stdout, so its error log is the only way to notice.
    argv = ["opencode", "run", "--format", "json", "--print-logs", "--log-level", "ERROR", "--agent", "muse"]
    if model:
        # A bare name is read as a provider and fails. Its own models are the ones people know without a prefix.
        argv += ["-m", model if "/" in model else f"opencode/{model}"]
    if session:
        argv += ["-s", session]
    env = {"OPENCODE_CONFIG_CONTENT": json.dumps(cfg)}
    for kind, info in providers.KINDS.items():
        saved = providers.by_kind(kind) if info["env"] else None
        if saved and saved["api_key"]:
            env[info["env"]] = security.decrypt(saved["api_key"])
    return argv, env


BUILD = {"claude": claude, "codex": codex, "opencode": opencode}


def parse(engine: str, event: dict) -> Iterator[tuple[str, object]]:
    """Normalize one JSON event to ("session" | "text" | "usage" | "error" | "activity" | "retry", value)."""
    kind = event.get("type")
    if engine == "claude":
        if event.get("session_id"):
            yield "session", event["session_id"]
        if kind == "stream_event" and not event.get("parent_tool_use_id"):
            inner = event.get("event") or {}
            if inner.get("type") == "content_block_start" and (inner.get("content_block") or {}).get("type") == "text":
                yield "block", None
            delta = inner.get("delta") or {}
            if delta.get("type") == "text_delta":
                yield "text", delta["text"]
            if (
                inner.get("type") == "content_block_start"
                and (inner.get("content_block") or {}).get("type") == "thinking"
            ):
                yield "activity", "Thinking"
        elif kind == "system" and event.get("subtype") == "api_retry":
            yield "retry", str(event.get("error") or event.get("error_status") or "the model did not answer")
        elif kind == "result":
            usage = event.get("usage") or {}
            inputs = ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
            yield "usage", {"input": sum(usage.get(k) or 0 for k in inputs), "output": usage.get("output_tokens") or 0}
            if event.get("is_error"):
                yield "error", event.get("result") or "; ".join(event.get("errors") or []) or event.get("subtype")
    elif engine == "codex":
        if kind == "thread.started":
            yield "session", event.get("thread_id")
        elif kind == "item.completed" and (event.get("item") or {}).get("type") == "agent_message":
            yield "block", None
            yield "text", event["item"].get("text", "")
            yield "activity", "Thinking"  # messages arrive whole, so it is already on to the next thing
        elif kind == "error":
            yield "retry", event.get("message") or "the model did not answer"
        elif kind == "turn.completed":
            usage = event.get("usage") or {}
            yield "usage", {"input": usage.get("input_tokens") or 0, "output": usage.get("output_tokens") or 0}
        elif kind == "turn.failed":
            yield "error", (event.get("error") or {}).get("message") or "The turn failed."
    elif engine == "opencode":
        if event.get("sessionID"):
            yield "session", event["sessionID"]
        part = event.get("part") or {}
        if kind == "text":
            yield "block", None
            yield "text", part.get("text", "")
            yield "activity", "Thinking"
        elif kind == "step_finish":
            tokens = part.get("tokens") or {}
            cached = (tokens.get("cache") or {}).get("read") or 0
            yield "usage", {"input": (tokens.get("input") or 0) + cached, "output": tokens.get("output") or 0}
        elif kind == "error":
            error = event.get("error") or {}
            yield "error", (error.get("data") or {}).get("message") or error.get("name") or "OpenCode failed."


def logged_error(line: str) -> str | None:
    """The model error in one of OpenCode's log lines, if there is one."""
    if 'message="stream error"' not in line or "small=true" in line:  # small: naming the session, which may fail
        return None
    match = re.search(r'error\.error="((?:[^"\\]|\\.)*)"', line)
    return re.sub(r"^\w*Error: ", "", match[1].replace('\\"', '"')) if match else "the model did not answer"


def logged_failure(line: str) -> str | None:
    """Why a run failed. On stdout OpenCode only says to check the server logs, which is this line."""
    match = re.search(r'message=failed .*?\berror="((?:[^"\\]|\\.)*)"', line)
    return re.sub(r"^\w*Error: ", "", match[1].replace('\\"', '"')) if match else None


def transcript(messages: list[dict], bot: dict, group: bool) -> str:
    lines = []
    for m in messages:
        if m["role"] == "bot" and m["bot_id"] == bot["id"]:
            if text := prompts.plain_text(m):
                how = "wrote this on your own" if prompts.unprompted(m) else "replied"
                lines.append(f"[You {how} earlier]\n{text}")
        else:
            lines.append(prompts.incoming(m, group))
    return "\n\n".join(lines)[-100_000:]


async def think(run: "Run") -> None:
    bot, conversation = run.bot, run.conversation
    engine = bot["engine"]
    group = conversation["kind"] == "group"
    messages = [] if run.parent or run.task else run.messages()
    seen = run.seen
    saved = None
    if not (run.parent or run.task):
        saved = db.one(
            "SELECT * FROM cli_sessions WHERE bot_id = ? AND conversation_id = ? AND engine = ?",
            bot["id"], conversation["id"], engine,
        )  # fmt: skip
    if saved:
        # Its own replies are in the session already. What it wrote in a check-in is not.
        unknown = [m for m in messages if m["bot_id"] != bot["id"] or prompts.unprompted(m)]
        new = [m for m in unknown if m["created"] > saved["seen"]]
        try:
            session = await _run_cli(run, transcript(new, bot, group), saved["session_id"])
        except EngineError as e:
            if run.parts or isinstance(e, ModelError):
                raise
            # The session may be gone, for example after its volume was reset. Start a fresh one.
            session = await _run_cli(run, transcript(messages, bot, group), None)
    else:
        session = await _run_cli(run, run.task or transcript(messages, bot, group), None)
    if session and not (run.parent or run.task):
        db.execute(
            "INSERT OR REPLACE INTO cli_sessions VALUES (?, ?, ?, ?, ?)",
            bot["id"], conversation["id"], engine, session, seen,
        )  # fmt: skip


async def _run_cli(run: "Run", prompt: str, session: str | None) -> str | None:
    engine = run.bot["engine"]
    key = None
    if run.bot["provider_id"] and engine in KEY_KIND:
        provider = db.get("providers", run.bot["provider_id"])
        if provider and provider["kind"] == KEY_KIND[engine]:
            key = (security.decrypt(provider["api_key"]), provider["base_url"] or "")
    system = prompts.system_prompt(run.bot, run.conversation, run.home, run.depth)
    argv, env = BUILD[engine](system, run.bot["model"] or "", session, f"{config.CALLBACK_URL}/mcp", key)
    env[TOKEN_VAR] = run.token
    error = ""
    cause = None
    produced = False
    failures = 0
    run.set_activity(f"Starting {NAMES[engine]}")

    def retrying(reason: str) -> None:
        nonlocal failures
        failures += 1
        if failures >= MAX_FAILURES or HOPELESS.search(reason):
            raise ModelError(f"{NAMES[engine]}: {_explain(reason, run.bot)}")
        run.set_activity(f"Retrying ({reason[:120]})")

    # aclosing: leaving early must stop the CLI now, not whenever the generator is collected.
    async with contextlib.aclosing(computer.engine_run(argv, env, prompt, run.bot["slug"])) as items:
        async for item in items:
            if "err" in item:
                if engine == "opencode" and (reason := logged_error(item["err"])):
                    retrying(reason)
                elif engine == "opencode":
                    cause = logged_failure(item["err"]) or cause
                continue
            if "exit" in item:
                if item["exit"] and not error:
                    error = item["stderr"].strip()[-1500:] or f"exited with code {item['exit']}"
                continue
            try:
                event = json.loads(item["line"])
            except json.JSONDecodeError:
                continue
            for kind, value in parse(engine, event) if isinstance(event, dict) else ():
                if kind == "session":
                    session = value
                    if run.activity.startswith("Starting"):
                        run.set_activity("Thinking")
                elif kind == "activity":
                    run.set_activity(value)
                elif kind == "retry":
                    retrying(value)
                elif kind == "block":
                    last = run.parts[-1] if run.parts else None
                    if last and last["type"] == "text" and last["text"]:
                        run.add_text("\n\n")
                elif kind == "text":
                    produced = True
                    failures = 0
                    run.add_text(value)
                elif kind == "usage":
                    run.usage["input"] += value["input"]
                    run.usage["output"] += value["output"]
                elif kind == "error":
                    error = str(value)
    if error:
        if cause and "server logs" in error:
            error = cause
        raise EngineError(f"{NAMES[engine]}: {_explain(error, run.bot)}")
    if not produced and not run.parts:
        raise EngineError(f"{NAMES[engine]} finished without saying anything.")
    return session


def _explain(error: str, bot: dict) -> str:
    if bot["engine"] == "opencode" and bot["model"] and "Free usage limit" in error:
        return (
            f"{error}\n\nOpenCode's free models also refuse requests made without its built-in tools, which Open Muse "
            "switches off. Edit this bot and pick a model from your own OpenCode sign-in or API key instead."
        )
    if bot["engine"] == "opencode" and "Model not found" in error:
        return f"{error}\n\nEdit this bot and enter a model OpenCode offers, as provider/model."
    if bot["engine"] == "opencode" and not bot["model"] and HOPELESS.search(error):
        return (
            f"{error}\n\nThis bot has no model chosen, so OpenCode picked one of its shared free ones. Add an API key "
            "in Settings or sign in to OpenCode there, then edit this bot and enter a model as provider/model."
        )
    if re.search(r"not logged in|/login|invalid api key|unauthorized|\b401\b|authenticat|credential", error, re.I):
        return f"{error}\n\nSign in from Settings → Engines, or give this bot a saved API key."
    return error
