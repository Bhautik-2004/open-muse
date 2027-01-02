"""Fetches one public web page and prints it as JSON text. Runs as the unprivileged user, with only the standard library.

Much quicker than the browser and safe to run in parallel, but it runs no scripts and is signed in nowhere.
"""

import gzip
import html.parser
import io
import ipaddress
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

SIZE_LIMIT = 5 * 1024 * 1024
PICTURE_LIMIT = 8_000_000
DROP = {"script", "style", "noscript", "svg", "template", "iframe", "select"}
CHROME = {"nav", "footer"}  # the site's own furniture, rarely what was asked for
BLOCK = {"p", "div", "section", "article", "main", "header", "ul", "ol", "table", "tr", "br", "dl", "dt", "dd", "pre",
         "blockquote", "form", "figure", "hr", "aside", "details", "summary"}  # fmt: skip


def check(url: str) -> None:
    """Public addresses only: this runs without asking, so it must not reach services on this machine or network."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        sys.exit("Only http and https URLs can be read.")
    if SITES is not None and not any(parts.hostname == s or parts.hostname.endswith(f".{s}") for s in SITES):
        sys.exit(f"{parts.hostname} is not on the user's list of allowed sites.")
    if os.environ.get("HTTPS_PROXY"):
        return  # on a closed network names resolve at the proxy, which turns private addresses away itself
    try:
        found = socket.getaddrinfo(parts.hostname, None)
    except (OSError, UnicodeError):
        sys.exit(f"There is no site at {parts.hostname}.")
    if not all(ipaddress.ip_address(f[4][0].split("%")[0]).is_global for f in found):
        sys.exit("This only reads public websites. Use the browser for local addresses.")


SITES: list[str] | None = None  # where the user lets bots go; None is everywhere


class Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Reader(html.parser.HTMLParser):
    def __init__(self, base: str, drop: set[str]):
        super().__init__()
        self.base, self.drop = base, drop
        self.out: list[str] = []
        self.title = ""
        self.skipping: list[str] = []
        self.in_title = False
        self.links: list[tuple[str, int]] = []

    def handle_starttag(self, tag, attrs):
        if tag in self.drop:
            self.skipping.append(tag)
        if self.skipping:
            return
        if tag == "title":
            self.in_title = True
        elif re.fullmatch("h[1-6]", tag):
            self.out.append("\n\n" + "#" * int(tag[1]) + " ")
        elif tag == "li":
            self.out.append("\n- ")
        elif tag in ("td", "th"):
            self.out.append(" | ")
        elif tag in BLOCK:
            self.out.append("\n")
        elif tag == "a":
            self.links.append((dict(attrs).get("href") or "", len(self.out)))

    def handle_endtag(self, tag):
        if self.skipping:
            if tag in self.skipping:
                del self.skipping[self.skipping.index(tag) :]
            return
        if tag == "title":
            self.in_title = False
        elif tag == "a" and self.links:
            href, start = self.links.pop()
            text = " ".join("".join(self.out[start:]).split())
            url = urllib.parse.urljoin(self.base, href)
            if "duckduckgo.com/l/?" in url:  # its search results point through a redirect
                url = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).get("uddg", [url])[0]
            if text and url.startswith("http") and not href.startswith("#"):
                self.out[start:] = [f"[{text}]({url})"]
        elif tag in BLOCK or re.fullmatch("h[1-6]", tag):
            self.out.append("\n")

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        elif not self.skipping:
            self.out.append(re.sub(r"\s+", " ", data))

    def text(self) -> str:
        lines = [" ".join(line.split()) for line in "".join(self.out).split("\n")]
        return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def read_html(source: str, url: str) -> tuple[str, str]:
    for drop in (DROP | CHROME, DROP):  # a page can be all navigation, or never close its nav
        reader = Reader(url, drop)
        reader.feed(source)
        reader.close()
        if len(reader.text()) > 200:
            break
    return " ".join(reader.title.split()), reader.text()


def fetch(url: str) -> dict:
    check(url)
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; OpenMuse/1.0)",
            "Accept": "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
            "Accept-Language": "en",
            "Accept-Encoding": "gzip",
        },
    )
    try:
        with urllib.request.build_opener(Redirects).open(request, timeout=20) as response:
            data = response.read(SIZE_LIMIT)
            if response.headers.get("Content-Encoding") == "gzip":
                data = gzip.GzipFile(fileobj=io.BytesIO(data)).read(SIZE_LIMIT)
            kind = response.headers.get_content_type()
            charset = response.headers.get_content_charset()
            final = response.url
    except urllib.error.HTTPError as e:
        if e.reason == "Blocked by Open Muse":
            sys.exit(e.read(500).decode(errors="replace").strip())
        sys.exit(f"The site answered {e.code} {e.reason}. If that page matters, try it in the browser.")
    except (urllib.error.URLError, OSError, EOFError, ValueError) as e:
        sys.exit(f"Could not read {url}: {getattr(e, 'reason', e)}")
    if not (kind.startswith("text/") or kind.endswith(("json", "xml"))):
        sys.exit(f"That is a file ({kind}), not a page. Download it with the shell if you need it.")
    if not charset and (found := re.search(rb"charset=[\"']?([\w-]+)", data[:2048])):
        charset = found[1].decode()
    try:
        source = data.decode(charset or "utf-8", "replace")
    except LookupError:
        source = data.decode("utf-8", "replace")
    title, text = read_html(source, final) if "html" in kind else ("", source)
    return {"url": final, "title": title, "text": text}


def picture(url: str) -> bytes:
    check(url)
    agent = {
        "User-Agent": "Mozilla/5.0 (compatible; OpenMuse/1.0)",
        "Accept": "image/png,image/jpeg,image/webp,image/gif",
    }
    try:
        with urllib.request.build_opener(Redirects).open(
            urllib.request.Request(url, headers=agent), timeout=20
        ) as response:
            data = response.read(PICTURE_LIMIT + 1)
            kind = response.headers.get_content_type()
    except urllib.error.HTTPError as e:
        sys.exit(f"the site answered {e.code} {e.reason}")
    except (urllib.error.URLError, OSError, ValueError) as e:
        sys.exit(f"it could not be loaded: {getattr(e, 'reason', e)}")
    if kind.startswith("text/"):
        sys.exit("that is a page, not a picture. Give the link of the picture itself")
    if len(data) > PICTURE_LIMIT:
        sys.exit("it is larger than 8 MB")
    return data


if __name__ == "__main__":
    SITES = json.loads(sys.argv[2]) if len(sys.argv) > 2 else None
    if len(sys.argv) > 3:
        sys.stdout.buffer.write(picture(sys.argv[1]))
        sys.exit()
    sys.stdout.buffer.write(json.dumps(fetch(sys.argv[1])).encode())
