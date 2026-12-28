"""A scripted model server speaking the Anthropic, chat-completions and Responses streaming protocols.

It obeys the last instruction it finds in the conversation, so tests can drive real SDKs and real CLIs:
  CALL <tool> <json>   call that tool, then answer with its result
  anything else        reply "echo: <text>"
Run it standalone with: python tests/mock_llm.py 9999
"""

import itertools
import json
import re
import sys

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

app = FastAPI()
requests: list[dict] = []


def sse(events, named=True):
    async def stream():
        for event in events:
            if event == "[DONE]":
                yield "data: [DONE]\n\n"
            else:
                prefix = f"event: {event['type']}\n" if named else ""
                yield f"{prefix}data: {json.dumps(event)}\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream")


def flat(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(flat(c) for c in content)
    if isinstance(content, dict):
        return flat(content.get("text") or content.get("content") or content.get("output") or "")
    return ""


def decide(items: list[tuple[str, str]], tools: list[str]):
    """items are (role, text). Returns ("text", str) or ("call", name, args)."""
    # A turn can be several blocks, with the CLI's own notes around the user's words.
    turn = list(itertools.takewhile(lambda i: i[0] != "assistant", reversed(items)))[::-1]
    spoken = [i for i in turn if i[0] in ("tool", "user")]
    if spoken[-1][0] == "tool":
        return "text", f"result: {spoken[-1][1][:3000]}"
    text = "\n".join(text for _, text in itertools.takewhile(lambda i: i[0] == "user", reversed(spoken)))
    calls = re.findall(r"CALL (\w+) (\{.*\})", text)
    if calls:
        name, args = calls[-1]
        full = next((t for t in tools if t == name or t.endswith(f"_{name}")), name)
        return "call", full, json.loads(args)
    return "text", f"echo: {text[-200:]}"


@app.get("/requests")
async def seen():
    return requests


@app.get("/v1/models")
async def models():
    return {"object": "list", "data": [{"id": "mock-1", "object": "model", "created": 0, "owned_by": "mock"}]}


@app.post("/v1/chat/completions")
async def chat(request: Request):
    body = await request.json()
    requests.append(body)
    items = [(m["role"], flat(m.get("content"))) for m in body["messages"]]
    names = [t["function"]["name"] for t in body.get("tools") or []]
    out = decide(items, names)

    def chunk(delta, finish=None):
        return {
            "id": "c1", "object": "chat.completion.chunk", "created": 0, "model": "mock-1",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
        }  # fmt: skip

    if out[0] == "text":
        events = [
            chunk({"role": "assistant", "content": out[1][:4]}),
            chunk({"content": out[1][4:]}),
            chunk({}, "stop"),
        ]
    else:
        args = json.dumps(out[2])
        call = {"index": 0, "id": f"call_{len(requests)}", "type": "function"}
        events = [
            chunk({"role": "assistant", "tool_calls": [{**call, "function": {"name": out[1], "arguments": args[:3]}}]}),
            chunk({"tool_calls": [{"index": 0, "function": {"arguments": args[3:]}}]}),
            chunk({}, "tool_calls"),
        ]
    usage = {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}
    events.append({**chunk({}), "choices": [], "usage": usage})
    return sse([*events, "[DONE]"], named=False)


@app.post("/v1/messages")
async def messages(request: Request):
    body = await request.json()
    requests.append(body)
    items = []
    for m in body["messages"]:
        content = m["content"] if isinstance(m["content"], list) else [{"type": "text", "text": m["content"]}]
        for block in content:
            if block["type"] == "tool_result":
                items.append(("tool", flat(block.get("content"))))
            elif block["type"] == "text" and not block["text"].startswith("<system-reminder>"):
                items.append((m["role"], block["text"]))
    out = decide(items, [t["name"] for t in body.get("tools") or []])
    if out[0] == "text":
        block = {"type": "text", "text": ""}
        delta = {"type": "text_delta", "text": out[1]}
        stop = "end_turn"
    else:
        block = {"type": "tool_use", "id": f"toolu_{len(requests)}", "name": out[1], "input": {}}
        delta = {"type": "input_json_delta", "partial_json": json.dumps(out[2])}
        stop = "tool_use"
    message = {
        "id": f"msg_{len(requests)}", "type": "message", "role": "assistant", "model": body["model"], "content": [],
        "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 1},
    }  # fmt: skip
    return sse(
        [
            {"type": "message_start", "message": message},
            {"type": "content_block_start", "index": 0, "content_block": block},
            {"type": "content_block_delta", "index": 0, "delta": delta},
            {"type": "content_block_stop", "index": 0},
            {
                "type": "message_delta",
                "delta": {"stop_reason": stop, "stop_sequence": None},
                "usage": {"output_tokens": 5},
            },
            {"type": "message_stop"},
        ]
    )


@app.post("/v1/responses")
async def responses(request: Request):
    body = await request.json()
    requests.append(body)
    items = []
    for item in body["input"]:
        if item.get("type") in ("function_call_output", "custom_tool_call_output"):
            items.append(("tool", flat(item["output"])))
        elif item.get("type", "message") == "message":
            items.append((item["role"], flat(item["content"])))
    spaces = {}
    for t in body.get("tools") or []:
        if t.get("type") == "namespace":
            for inner in t.get("tools", []):
                spaces[inner["name"]] = t["name"]
        elif t.get("name"):
            spaces[t["name"]] = None
    out = decide(items, list(spaces))
    if out[0] == "text":
        item = {
            "type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
            "content": [{"type": "output_text", "text": out[1], "annotations": []}],
        }  # fmt: skip
    else:
        item = {
            "type": "function_call", "id": "fc_1", "call_id": f"call_{len(requests)}", "name": out[1],
            "arguments": json.dumps(out[2]), "status": "completed",
        }  # fmt: skip
        if spaces.get(out[1]):
            item["namespace"] = spaces[out[1]]
    usage = {
        "input_tokens": 10, "input_tokens_details": {"cached_tokens": 0}, "output_tokens": 5,
        "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 15,
    }  # fmt: skip
    base = {"id": "resp_1", "object": "response", "created_at": 0, "model": "mock-1", "output": []}
    return sse(
        [
            {"type": "response.created", "response": {**base, "status": "in_progress"}},
            {"type": "response.output_item.added", "output_index": 0, "item": item},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {
                "type": "response.completed",
                "response": {**base, "status": "completed", "output": [item], "usage": usage},
            },
        ]
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(sys.argv[1]), log_level="warning")
