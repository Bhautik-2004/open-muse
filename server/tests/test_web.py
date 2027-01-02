"""Reading web pages without a browser."""

import importlib.util
import urllib.request
from pathlib import Path

import pytest

from muse import computer, sites, tools

spec = importlib.util.spec_from_file_location("web", Path(__file__).parents[2] / "computer" / "web.py")
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)


def test_html_becomes_text_with_links():
    page = (
        "<title>Plans &amp; prices</title><script>bad()</script><nav><a href=/x>Menu</a></nav><h2>Free</h2>"
        "<ul><li>100 GB<li><a href='/docs'>Read <b>docs</b></a></ul><table><tr><td>Pro<td>$20</table>" + "<p>word " * 60
    )
    title, text = web.read_html(page, "https://a.test/pricing")
    assert title == "Plans & prices"
    assert "## Free" in text and "- 100 GB" in text and "| Pro | $20" in text
    assert "- [Read docs](https://a.test/docs)" in text
    assert "bad()" not in text and "Menu" not in text


def test_an_unclosed_nav_does_not_swallow_the_page():
    assert "word" in web.read_html("<nav><p>" + "word " * 60, "https://a.test")[1]


def test_search_results_link_to_the_real_site():
    link = "<a href='//duckduckgo.com/l/?uddg=https%3A%2F%2Fv.test%2Fa&rut=1'>V</a>"
    assert web.read_html(link, "https://html.duckduckgo.com/")[1] == "[V](https://v.test/a)"


@pytest.mark.parametrize(
    "url",
    ["http://127.0.0.1:9222/json", "http://[::1]/", "http://192.168.1.1/", "http://169.254.169.254/", "file:///x"],
)
def test_only_public_addresses(url):
    with pytest.raises(SystemExit):
        web.check(url)
    with pytest.raises(SystemExit):  # nor by way of a redirect
        web.Redirects().redirect_request(urllib.request.Request("https://a.test"), None, 302, "", {}, url)


async def test_long_pages_come_in_parts(monkeypatch):
    async def read_page(url, sites=None):
        return {"url": url, "title": "T", "text": "a" * tools.PAGE_CHARS + "END"}

    monkeypatch.setattr(computer, "read_page", read_page)
    monkeypatch.setattr(sites, "listed", lambda: None)
    first = await tools.read_page(None, "https://a.test")
    assert "END" not in first and f"start={tools.PAGE_CHARS}" in first
    assert "END" in await tools.read_page(None, "https://a.test", tools.PAGE_CHARS)


def test_only_listed_sites(monkeypatch):
    monkeypatch.setattr(web, "SITES", ["example.com"])
    monkeypatch.setattr(web.socket, "getaddrinfo", lambda *_: [(0, 0, 0, "", ("93.184.215.14", 0))])
    web.check("https://www.example.com/a")
    for url in ("https://evil.test", "https://notexample.com", "https://example.com.evil.test"):
        with pytest.raises(SystemExit, match="allowed sites"):
            web.check(url)
