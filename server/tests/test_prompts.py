from muse import prompts, providers


def result(id, text="ok"):
    return {"id": id, "text": text, "error": False}


def test_mentions_prefer_longer_names_and_ignore_emails():
    bots = [{"id": "a", "name": "Ada"}, {"id": "b", "name": "Ada Two"}, {"id": "c", "name": "Max"}]
    assert prompts.mentions("@Max then @ada two, not me@max", bots) == ["c", "b"]


def test_stored_message_round_trips_into_steps():
    parts = [
        {"type": "text", "text": "looking", "step": 1},
        {"type": "tool", "id": "1", "name": "shell", "input": {}, "status": "done", "output": "x", "step": 1},
        {"type": "tool", "id": "2", "name": "shell", "input": {}, "status": "stopped", "step": 2},
        {"type": "plan", "steps": []},
        {"type": "text", "text": "done", "step": 3},
    ]
    entries = prompts.own_entries({"parts": parts})
    assert [e["role"] for e in entries] == ["assistant", "tool", "assistant", "tool", "assistant"]
    assert "interrupted" in entries[3]["results"][0]["text"]


def test_fit_leaves_small_history_alone():
    history = [{"role": "user", "text": "hi"}]
    assert prompts.fit(history, 100, "hi") is history


def test_fit_drops_thinking_and_keeps_calls_paired():
    history = [{"role": "user", "text": "go"}]
    for i in range(50):
        call = {"id": str(i), "name": "shell", "input": {"command": "x" * 500}}
        history.append({"role": "assistant", "text": "", "calls": [call], "raw": [{"type": "thinking"}]})
        history.append({"role": "tool", "results": [result(str(i), "y" * 2000)]})
    out = prompts.fit(history, 20_000, "the request")
    assert sum(map(prompts._size, out)) < 20_000
    assert all(not e.get("raw") for e in out)
    assert "the request" in out[0]["text"]
    known = {c["id"] for e in out if e["role"] == "assistant" for c in e["calls"]}
    answered = {r["id"] for e in out if e["role"] == "tool" for r in e["results"]}
    assert known == answered
    assert history[1]["raw"]  # the original is untouched


def test_provider_formats():
    call = {"id": "a.b", "name": "shell", "input": {"command": "ls"}, "extra": {"google": {"thought_signature": "s"}}}
    history = [
        {"role": "user", "text": "hi", "images": ["iVBORxx"]},
        {"role": "assistant", "text": "", "calls": [call], "raw": None},
        {"role": "tool", "results": [{**result("a.b"), "image": "/9j/xx"}]},
    ]
    a = providers.to_anthropic(history)
    assert a[0]["content"][0]["source"]["media_type"] == "image/png"
    assert a[1]["content"][0]["id"] == a[2]["content"][0]["tool_use_id"] == "a_b"
    assert a[2]["content"][0]["content"][1]["source"]["media_type"] == "image/jpeg"
    o = providers.to_openai("sys", history)
    assert [m["role"] for m in o] == ["system", "user", "assistant", "tool", "user"]
    assert o[2]["tool_calls"][0]["extra_content"]["google"]["thought_signature"] == "s"
