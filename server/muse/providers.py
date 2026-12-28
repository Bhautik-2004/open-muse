"""Model providers behind one streaming call.

History is provider-neutral so a bot can switch models mid-conversation:

  {"role": "user", "text": str, "images": [b64 jpeg/png]}
  {"role": "assistant", "text": str, "calls": [{id, name, input, extra?}], "raw": provider blocks | None}
  {"role": "tool", "results": [{id, text, image?, error}]}
"""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field

from anthropic import AsyncAnthropic
from openai import AsyncOpenAI

from . import config, db, security

# Everything except Anthropic speaks the OpenAI chat-completions dialect.
KINDS: dict[str, dict] = {
    "anthropic": {"name": "Anthropic", "base_url": None, "env": "ANTHROPIC_API_KEY"},
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com/v1", "env": "OPENAI_API_KEY"},
    "gemini": {
        "name": "Google Gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "env": "GEMINI_API_KEY",
    },
    "groq": {"name": "Groq", "base_url": "https://api.groq.com/openai/v1", "env": "GROQ_API_KEY"},
    "xai": {"name": "xAI", "base_url": "https://api.x.ai/v1", "env": "XAI_API_KEY"},
    "openrouter": {"name": "OpenRouter", "base_url": "https://openrouter.ai/api/v1", "env": "OPENROUTER_API_KEY"},
    "mistral": {"name": "Mistral", "base_url": "https://api.mistral.ai/v1", "env": "MISTRAL_API_KEY"},
    "deepseek": {"name": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "env": "DEEPSEEK_API_KEY"},
    "ollama": {
        "name": "Ollama",
        "base_url": f"http://{'localhost' if config.LOCAL else 'host.docker.internal'}:11434/v1",
        "env": None,
    },
    "custom": {"name": "OpenAI-compatible", "base_url": None, "env": None},
}

MAX_TOKENS = 32000


@dataclass
class Turn:
    text: str = ""
    calls: list[dict] = field(default_factory=list)
    raw: list | None = None
    usage: dict = field(default_factory=dict)
    truncated: bool = False


def _media_type(b64: str) -> str:
    return "image/png" if b64.startswith("iVBOR") else "image/jpeg"


def _safe_id(id: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", id)[:64]


def _anthropic(provider: dict) -> AsyncAnthropic:
    return AsyncAnthropic(
        api_key=security.decrypt(provider["api_key"]),
        base_url=provider["base_url"] or None,
        max_retries=4,
    )


def _openai(provider: dict) -> AsyncOpenAI:
    base = provider["base_url"] or KINDS[provider["kind"]]["base_url"]
    # Local servers need no key, but the SDK insists on a non-empty one.
    return AsyncOpenAI(api_key=security.decrypt(provider["api_key"]) or "none", base_url=base, max_retries=4)


def to_anthropic(history: list[dict]) -> list[dict]:
    out = []
    for entry in history:
        if entry["role"] == "user":
            content = [
                {"type": "image", "source": {"type": "base64", "media_type": _media_type(i), "data": i}}
                for i in entry.get("images") or []
            ]
            content.append({"type": "text", "text": entry["text"] or "(no text)"})
            out.append({"role": "user", "content": content})
        elif entry["role"] == "assistant":
            # Raw blocks carry thinking, which must be echoed back untouched.
            content = entry.get("raw")
            if not content:
                content = [{"type": "text", "text": entry["text"]}] if entry["text"].strip() else []
                content += [
                    {"type": "tool_use", "id": _safe_id(c["id"]), "name": c["name"], "input": c["input"]}
                    for c in entry["calls"]
                ]
            if content:
                out.append({"role": "assistant", "content": content})
        else:
            content = []
            for r in entry["results"]:
                blocks = [{"type": "text", "text": r["text"] or "(empty)"}]
                if r.get("image"):
                    src = {"type": "base64", "media_type": _media_type(r["image"]), "data": r["image"]}
                    blocks.append({"type": "image", "source": src})
                content.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": _safe_id(r["id"]),
                        "content": blocks,
                        "is_error": bool(r.get("error")),
                    }
                )
            out.append({"role": "user", "content": content})
    return out


def to_openai(system: str, history: list[dict]) -> list[dict]:
    def image(b64):
        return {"type": "image_url", "image_url": {"url": f"data:{_media_type(b64)};base64,{b64}"}}

    out = [{"role": "system", "content": system}]
    for entry in history:
        if entry["role"] == "user":
            images = entry.get("images") or []
            text = entry["text"] or "(no text)"
            content = [{"type": "text", "text": text}, *map(image, images)] if images else text
            out.append({"role": "user", "content": content})
        elif entry["role"] == "assistant":
            msg: dict = {"role": "assistant", "content": entry["text"] or None}
            if entry["calls"]:
                msg["tool_calls"] = [
                    {
                        "id": c["id"],
                        "type": "function",
                        "function": {"name": c["name"], "arguments": json.dumps(c["input"])},
                        # Gemini returns thought signatures here and rejects calls that lost them.
                        **({"extra_content": c["extra"]} if c.get("extra") else {}),
                    }
                    for c in entry["calls"]
                ]
            if msg["content"] or entry["calls"]:
                out.append(msg)
        else:
            images = []
            for r in entry["results"]:
                text = ("Error: " if r.get("error") else "") + (r["text"] or "(empty)")
                out.append({"role": "tool", "tool_call_id": r["id"], "content": text})
                if r.get("image"):
                    images.append(image(r["image"]))
            if images:  # tool messages are text-only in this dialect
                note = {"type": "text", "text": "[Image output of the tool call above]"}
                out.append({"role": "user", "content": [note, *images]})
    return out


async def _stream_anthropic(provider, model, system, history, tools, on_text, max_tokens) -> Turn:
    turn = Turn()
    async with _anthropic(provider) as client:
        kwargs = {}
        if tools:
            kwargs["tools"] = [
                {"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in tools
            ]
        async with client.messages.stream(
            model=model,
            max_tokens=max_tokens,
            system=system,
            messages=to_anthropic(history),
            cache_control={"type": "ephemeral"},
            **kwargs,
        ) as stream:
            async for text in stream.text_stream:
                on_text(text)
            message = await stream.get_final_message()
    turn.raw = [b.model_dump(mode="json", exclude_none=True, by_alias=True) for b in message.content]
    for block in turn.raw:
        block.pop("parsed_output", None)
        if block["type"] == "text":
            turn.text += block["text"]
        elif block["type"] == "tool_use":
            turn.calls.append({"id": block["id"], "name": block["name"], "input": block["input"] or {}})
    if message.stop_reason == "refusal" and not turn.text:
        turn.text = "The model declined to continue with this request."
        on_text(turn.text)
    usage = message.usage
    cached = (usage.cache_read_input_tokens or 0) + (usage.cache_creation_input_tokens or 0)
    turn.usage = {"input": usage.input_tokens + cached, "output": usage.output_tokens}
    turn.truncated = message.stop_reason == "max_tokens"
    return turn


async def _stream_openai(provider, model, system, history, tools, on_text) -> Turn:
    turn = Turn()
    calls: dict[int, dict] = {}
    kwargs = {}
    if tools:
        kwargs["tools"] = [
            {
                "type": "function",
                "function": {"name": t["name"], "description": t["description"], "parameters": t["schema"]},
            }
            for t in tools
        ]
    if provider["kind"] != "mistral":  # Mistral always reports usage and rejects the option
        kwargs["stream_options"] = {"include_usage": True}
    async with _openai(provider) as client:
        stream = await client.chat.completions.create(
            model=model, messages=to_openai(system, history), stream=True, **kwargs
        )
        async for chunk in stream:
            if chunk.usage:
                turn.usage = {"input": chunk.usage.prompt_tokens or 0, "output": chunk.usage.completion_tokens or 0}
            if not chunk.choices:
                continue
            choice = chunk.choices[0]
            if choice.finish_reason == "length":
                turn.truncated = True
            if choice.delta is None:
                continue
            if choice.delta.content:
                turn.text += choice.delta.content
                on_text(choice.delta.content)
            for delta in choice.delta.tool_calls or []:
                # Some servers omit the index, or send every parallel call as index 0.
                index = delta.index if delta.index is not None else len(calls)
                if delta.id and index in calls and calls[index]["id"] not in ("", delta.id):
                    index = max(calls) + 1
                call = calls.setdefault(index, {"id": "", "name": "", "args": "", "extra": None})
                call["id"] = delta.id or call["id"]
                if delta.function:
                    call["name"] = delta.function.name or call["name"]
                    call["args"] += delta.function.arguments or ""
                extra = (delta.model_extra or {}).get("extra_content")
                call["extra"] = extra or call["extra"]
    for index, call in sorted(calls.items()):
        try:
            args = json.loads(call["args"] or "{}")
            args = args if isinstance(args, dict) else {"_invalid": call["args"]}
        except json.JSONDecodeError:
            args = {"_invalid": call["args"]}
        out = {"id": call["id"] or f"call_{index}", "name": call["name"], "input": args}
        if call["extra"]:
            out["extra"] = call["extra"]
        turn.calls.append(out)
    return turn


async def stream(
    provider: dict,
    model: str,
    system: str,
    history: list[dict],
    tools: list[dict] | None = None,
    on_text: Callable[[str], None] = lambda _: None,
    max_tokens: int = MAX_TOKENS,
) -> Turn:
    if provider["kind"] == "anthropic":
        return await _stream_anthropic(provider, model, system, history, tools, on_text, max_tokens)
    return await _stream_openai(provider, model, system, history, tools, on_text)


async def list_models(provider: dict) -> list[str]:
    client = _anthropic(provider) if provider["kind"] == "anthropic" else _openai(provider)
    async with client:
        ids = [m.id async for m in client.models.list()]
    # Gemini prefixes ids with "models/" in listings but not in requests.
    return sorted(i.removeprefix("models/") for i in ids)


def public(provider: dict) -> dict:
    return {**provider, "api_key": None, "has_key": bool(provider["api_key"])}


def by_kind(kind: str) -> dict | None:
    return db.one("SELECT * FROM providers WHERE kind = ? ORDER BY created LIMIT 1", kind)
