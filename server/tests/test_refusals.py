"""What a person reads when a service refuses a connector."""

from muse.connectors import refusal

GMAIL = "https://gmailmcp.googleapis.com/mcp/v1"


def test_google_without_its_mcp_api():
    assert "MCP API" in refusal(GMAIL, 403, b'{"jsonrpc":"2.0","result":{"tools":[]}}')
    assert refusal("https://example.com/mcp", 403, b"{}") == "The server refused the request (403)."


def test_says_what_the_service_said():
    assert refusal(GMAIL, 403, b'{"error":{"message":"Quota is used up"}}') == "Quota is used up (403)"
    assert refusal("https://example.com", 400, b'{"error":"bad_thing"}') == "bad_thing (400)"
    for odd in (b"", b"<html>", b"[]", b'{"error":null}'):
        assert refusal("https://example.com", 500, odd) == "The server refused the request (500)."
