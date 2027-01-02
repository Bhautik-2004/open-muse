"""How CLI engines' output becomes status, text and errors."""

import json

import pytest

from muse import computer, engines

FREE_LIMIT = (
    'timestamp=2026-12-28T18:33:55.759Z level=ERROR run=7 message="stream error" modelID=big-pickle '
    'small=false agent=muse mode=primary error.error="AI_APICallError: Free usage limit reached. Free models work"'
)
OVERLOADED = 'level=ERROR message="stream error" small=false error.error="AI_APICallError: Overloaded"'


class Run:
    depth, home, token, task, parent = 0, "/x", "t", "hi", True
    conversation = {"kind": "dm", "bot_ids": ["b"]}

    def __init__(self, engine, model=""):
        self.bot = {"id": "b", "engine": engine, "model": model, "provider_id": None, "slug": "b", "name": "B"}
        self.parts, self.usage, self.activity, self.seen = [], {"input": 0, "output": 0}, "", 0
        self.activities = []

    def set_activity(self, activity):
        self.activity = activity
        self.activities.append(activity)

    def spend(self, usage):
        self.usage = usage

    def add_text(self, text):
        self.parts.append({"type": "text", "text": text})


@pytest.fixture
def cli(monkeypatch):
    state = {"closed": False}
    monkeypatch.setattr(engines.prompts, "system_prompt", lambda *_: "")
    monkeypatch.setattr(engines.providers, "by_kind", lambda _: None)
    monkeypatch.setattr(engines.spending, "check", lambda: None)

    def script(*items):
        async def engine_run(*_):
            try:
                for item in items:
                    yield item
            finally:
                state["closed"] = True

        monkeypatch.setattr(computer, "engine_run", engine_run)
        return state

    return script


def line(**event):
    return {"line": json.dumps(event)}


async def test_exhausted_free_model_fails_at_once_and_says_what_to_do(cli):
    state = cli({"err": FREE_LIMIT}, line(type="text", part={"text": "never reached"}))
    run = Run("opencode")
    with pytest.raises(engines.ModelError, match="Free usage limit reached[^$]*no model chosen"):
        await engines.think(run)
    assert state["closed"] and not run.parts


async def test_temporary_failure_shows_and_recovers(cli):
    cli(
        line(type="step_start", sessionID="s"),
        {"err": OVERLOADED},
        {"err": OVERLOADED.replace("small=false", "small=true")},
        line(type="text", part={"text": "hello"}),
        {"exit": 0, "stderr": OVERLOADED},
    )
    run = Run("opencode", "a/b")
    await engines.think(run)
    assert run.activities == ["Starting OpenCode", "Thinking", "Retrying (Overloaded)", "Thinking"]
    assert run.parts[-1]["text"] == "hello"


async def test_gives_up_after_repeated_failures(cli):
    cli(*[{"err": OVERLOADED}] * 9)
    with pytest.raises(engines.ModelError, match="Overloaded"):
        await engines.think(Run("opencode", "a/b"))


async def test_claude_retry_is_shown(cli):
    cli(line(type="system", subtype="api_retry", error="overloaded"), line(type="result", result="x"), {"exit": 0})
    run = Run("claude")
    with pytest.raises(engines.EngineError, match="without saying anything"):
        await engines.think(run)
    assert "Retrying (overloaded)" in run.activities


@pytest.mark.parametrize(
    ("typed", "sent"), [("muse-ember-1.1-free", "opencode/muse-ember-1.1-free"), ("groq/openai/gpt", "groq/openai/gpt")]
)
def test_opencode_model_always_has_a_provider(monkeypatch, typed, sent):
    monkeypatch.setattr(engines.providers, "by_kind", lambda _: None)
    argv, _ = engines.opencode("", typed, None, "http://x", None)
    assert argv[argv.index("-m") + 1] == sent


async def test_unknown_model_shows_the_reason_from_the_log(cli):
    log = (
        "timestamp=2026-12-28T19:55:50.194Z level=ERROR run=0 message=failed ref=err_4 "
        'error="ProviderModelNotFoundError: Model not found: opencode/nope." cause="ProviderModelNotFoundError: x"'
    )
    vague = {"name": "UnknownError", "data": {"message": "Unexpected server error. Check server logs for details."}}
    cli({"err": log}, line(type="error", sessionID="s", error=vague), {"exit": 1, "stderr": log})
    with pytest.raises(engines.EngineError) as e:
        await engines.think(Run("opencode", "nope"))
    assert str(e.value).startswith("OpenCode: Model not found: opencode/nope.\n\nEdit this bot")


async def test_refused_free_model_suggests_another(cli):
    cli({"err": FREE_LIMIT})
    with pytest.raises(engines.ModelError, match="pick a model from your own OpenCode sign-in"):
        await engines.think(Run("opencode", "opencode/big-pickle"))


async def test_expired_key_fails_at_once(cli):
    state = cli({"err": FREE_LIMIT.replace("Free usage limit reached.", "This API key has expired.")}, {"exit": 0})
    with pytest.raises(engines.ModelError, match="This API key has expired"):
        await engines.think(Run("opencode", "opencode-go/x"))
    assert state["closed"]
