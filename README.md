<div align="center">

# Open Muse

**Self-hosted AI teammates that have their own computer.**

An open-source take on Meta Muse and Grok Bot.

[![CI](https://github.com/Bhautik-2004/open-muse/actions/workflows/ci.yml/badge.svg)](https://github.com/Bhautik-2004/open-muse/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Bhautik-2004/open-muse)](https://github.com/Bhautik-2004/open-muse/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Install](docs/INSTALL.md) · [Changelog](CHANGELOG.md) · [Security](#security) · [Development](#development)

![A bot built a focus timer, which runs beside the chat](docs/images/chat.png)

</div>

Create a named bot, give it a job, and message it. It works in a real browser, terminal and file system, keeps going
after you close the page, and comes back when it needs you.

Bring whichever brain you like: **Claude Code, Codex or OpenCode** with your existing sign-in, or an API key for
**Anthropic, OpenAI, Gemini, Groq, xAI, OpenRouter, Mistral, DeepSeek**, a local **Ollama** model, or anything
OpenAI-compatible.

> Open Muse is an independent project. It is not affiliated with Meta or xAI. It is young software: read
> [Security](#security) before giving a bot anything that matters.

## Quick start

You need [Docker](https://docs.docker.com/get-started/get-docker/) with Compose, 8 GB of free disk, and 4 GB of memory for
containers.

```bash
mkdir open-muse
cd open-muse
curl -fL -o docker-compose.yml https://raw.githubusercontent.com/Bhautik-2004/open-muse/main/docker-compose.hub.yml
docker compose up -d
```

Open <http://localhost:8000>, set a password, and add an API key or sign in to an engine under **Settings**.

On a **server**, or with **Portainer**? Use the [server file](docs/INSTALL.md#or-on-a-server-with-or-without-portainer): set a
password and a port, and there is nothing to edit.

The images on [Docker Hub](https://hub.docker.com/r/bhautik2004/open-muse-server) are for Intel and AMD processors. On a
Mac with an Apple chip or another ARM machine, build it yourself:

```bash
git clone --branch v0.4.0 https://github.com/Bhautik-2004/open-muse.git
cd open-muse
docker compose up -d --build
```

The [installation guide](docs/INSTALL.md) covers each system step by step, running without Docker, other devices,
updates, backups and common problems.

## What it does

- **Bots with a job.** Each has a name, a face, instructions, a model, its own memory and its own folder. What they learn
  about you is shared, so you only say it once. Change any of it in the profile beside the chat.
- **One ongoing chat.** A new bot introduces itself and asks what it needs to know. You keep talking in one main chat,
  with side chats for separate topics. Search what was said, or edit a message and send it again.
- **They write first.** A bot looks up once or three times a day, checks its goals and your recent chat, and messages you
  only if something is worth it. It can look but not act. You choose how much, or turn it off.
- **Goals and ideas.** Bots track what you are working towards, and offer next steps you accept with one tap.
- **A computer you can watch.** A Linux desktop with Chromium and a shell. Look on live, or take control.
- **Approvals.** Consequential actions wait for you: allow once, always allow, or deny and say what to do instead. An
  optional second model can review them first. Set how much a bot may do right from the message box.
- **Takeover.** Bots never see passwords, codes or card numbers. They hand you the browser instead.
- **Saved logins.** Or save a login, and Open Muse fills it in for a bot, on that site only. The bot does not get to see
  the password. It can make two-factor codes too.
- **Telegram.** Write to your bots from your phone, get answers and files, and allow or deny what they ask.
- **Connectors.** Sign in to Notion, Linear, Canva, Todoist and others, or add any MCP server. Credentials stay out of the
  bots' reach.
- **Skills.** Written processes any bot can follow. Start from 15 ready-made ones, or let a bot draft one from work that
  went well. Or show a bot once: do the task in its browser, and it writes down the steps.
- **Routines.** Work on a schedule, once at a set time, or when an email arrives, something happens on GitHub, a feed has
  something new, or a webhook is called.
- **Limits.** See how many tokens each bot uses, set a daily limit, and choose which sites bots may reach.
- **Group chats and helpers.** Two to six bots can work together with @mentions, and a bot can split work into up to
  five parallel tasks.
- **Charts.** Ask for one and it is drawn in the chat: bars, lines or a pie, with a table of the numbers behind it.
- **Cards.** Tables you can sort, search and download, forms, email drafts you send yourself, edits you accept or undo,
  calendars with free times to pick, checklists, comparisons, key numbers, pictures, sources and maps. Bots send the
  data and Open Muse draws it, so small models can use them too. Maps come from OpenStreetMap, once you allow it.
- **File previews.** Open what a bot made beside the chat: web pages, Markdown, Mermaid diagrams, tables, PDFs, images
  and code.
- **Notifications.** In the browser, or pushed to a URL such as an [ntfy](https://ntfy.sh) topic.

| Goals, reactions and next steps                                                        | Ideas from your bots                                                   |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| ![A bot celebrates a win, updates a goal and offers a next step](docs/images/goal.png) | ![The home page, with two suggestions from bots](docs/images/home.png) |
| **Bots ask before they act**                                                           | **Connect your tools with a sign-in**                                  |
| ![A bot asking to delete a folder](docs/images/approval.png)                           | ![The list of services to connect](docs/images/connectors.png)         |

## How it works

```
 your browser ──► server (Python, FastAPI)                    computer (Debian)
                  ├ UI: static Next.js export                 ├ user "agent":  shell, files, Chromium
                  ├ agent loop, routines, memory    ────────► │                everything bots do
                  ├ Sentinel: the approval layer              └ user "engine": Claude Code, Codex, OpenCode
                  ├ MCP connectors                                 │           and their sign-ins
                  └ SQLite, encrypted keys          ◄──────────────┘ tools over MCP
```

There is one set of tools and one approval layer. API models call the tools from the agent loop. CLI engines run with
their own tools switched off and call the same ones over MCP. So whichever engine a bot uses, its actions pass
through Sentinel, which runs outside the computer where a bot cannot switch it off.

| Path                                     |                                       |
| ---------------------------------------- | ------------------------------------- |
| `app/`, `components/`, `lib/`            | UI: Next.js, shadcn/ui, Tailwind      |
| `server/muse/runner.py`                  | Runs bots, groups and subagents       |
| `server/muse/initiative.py`              | First meetings and check-ins          |
| `server/muse/sentinel.py`                | Decides what needs approval           |
| `server/muse/tools.py`                   | The tools bots have                   |
| `server/muse/vault.py`, `sites.py`       | Saved logins, and the allowed sites   |
| `server/muse/proxy.py`                   | The way out of a closed network       |
| `server/muse/sources.py`, `telegram.py`  | Email, GitHub, feeds, and Telegram    |
| `server/muse/providers.py`, `engines.py` | Model APIs, and the CLI engines       |
| `computer/daemon.py`                     | The service inside the bots' computer |
| `site/`                                  | The homepage, one static page         |

## Security

Read this before giving a bot anything that matters.

- **What always holds.** Bots cannot read your API keys, engine sign-ins or connector credentials. Provider keys and
  connector secrets are encrypted on disk, with the key stored beside them in the `data` volume, so protect that
  volume. Bots cannot type into fields that look like passwords, one-time codes or card details, at any autonomy level.
- **Saved logins** are filled in outside the model: the password stays out of the chat, the logs and screenshots, and goes
  only to the site it was saved for, over HTTPS. That site then stays signed in for every bot. A bot that may run any
  command could still reach into the browser on the same computer, so save accounts you can afford to share with it.
- **Without Docker**, the first point does not hold: see [Run it without Docker](docs/INSTALL.md#option-b-without-docker).
- **"Ask me"** is the strict setting. Every command that is not plainly read-only waits for you. So do form
  submissions, uploads, connector tools not marked read-only, and buttons with labels like "Send" or "Buy". Opening
  pages and clicking ordinary links does not ask, so a page visit can still carry information out in its URL.
- **"Auto review"** relies on a model's judgment and can be wrong. **"Full autonomy"** does not wait for anything
  except saving skills.
- **Approving a command approves whatever it does**, including network access. By default the computer can reach any site
  and your local network.
- **Allowed sites** covers the browser and reading pages. A redirect is caught after the first request to the other site
  has gone out. To hold commands to the list as well, and cut off your local network,
  [close the computer's network](docs/INSTALL.md#close-the-computers-network).
- **What arrives is not trusted.** Text from emails, GitHub, feeds and webhooks is passed on as data, and Auto review is told
  that you did not write it. A model can still be fooled, so do not give a bot that reads your mail full autonomy.
- **Telegram can read** what passes through it, including approvals. Only the account you pair is listened to.
- **The daily limit counts tokens, not money.** Claude Code and Codex report use only when a turn ends, so the last one
  can go over.
- **Previews are sandboxed.** HTML and diagrams run in a frame that cannot read Open Muse or its session. Pages can load
  scripts and fonts from a few public CDNs but nothing else. A page can still navigate its own frame to another site,
  so treat one built from untrusted content with care.
- **Check-ins run while you are away.** They can read, browse and take notes, but anything that would need your approval
  is refused, at every autonomy level. Each one uses your model, and long main chats are summarized with it now and then.
- **All bots share one computer.** Files and signed-in websites are visible to every bot. Do not treat bots as
  isolated from each other. Run a second instance for that.
- **Signing in to connectors** works at `http://localhost` or over HTTPS, because services refuse to send people back to
  any other address. Gmail, Google Calendar, Google Drive and GitHub need an app you register once; Open Muse shows how.
- **Connectors started by a command run on the server**, not in the sandbox. Only add ones you trust.
- **Exposing it.** It listens on localhost only, except with `docker-compose.server.yml`, which opens it to your
  network and requires a password. See [Use it from other devices](docs/INSTALL.md#use-it-from-other-devices)
  before changing that.

Container isolation is weaker than a virtual machine. For hostile workloads, run the stack inside a VM.

## Development

You need Node 24, [uv](https://docs.astral.sh/uv/) and Docker.

```bash
# Everything at once, without Docker (see above)
npm install && npm run dev:all

# Or in parts, with the bots' computer in a container
docker build -t open-muse-computer computer
docker run -d --name muse-computer -p 127.0.0.1:7000:7000 -e COMPUTER_TOKEN=dev \
  --add-host host.docker.internal:host-gateway open-muse-computer

# The server, on :8000. Listening on 0.0.0.0 lets CLI engines in the container reach it.
cd server && COMPUTER_TOKEN=dev uv run uvicorn muse.main:app --host 0.0.0.0

# The UI, on :3000
npm install && npm run dev
```

Checks:

```bash
npm run lint && npm run typecheck && npm run build
cd server && uv run ruff check . && uv run pytest
```

`server/tests/mock_llm.py` is a scripted model server that speaks the Anthropic, chat-completions and Responses
protocols. Run it with `uv run python tests/mock_llm.py 9999` and add it as a provider to try the whole system, real
CLIs included, without a key. For example, send `CALL shell {"command": "ls"}`.

### Releasing

1. Set the new version in `package.json` (`npm version 0.4.0 --no-git-tag-version`) and `server/pyproject.toml`, then run
   `uv lock` in `server/`.
2. Add a section for it to [`CHANGELOG.md`](CHANGELOG.md), and merge to `main`.
3. Push the tag: `git tag v0.4.0 && git push origin v0.4.0`.

The [release workflow](.github/workflows/release.yml) checks that the versions agree, runs every check, and publishes the
release with that changelog section as its notes. A tag like `v0.4.0-beta.1` becomes a pre-release.

Then publish the images from that tag. Claude Code must stay out of them, because its licence does not allow passing it
on; the container downloads it on its first start.

```bash
docker build -t bhautik2004/open-muse-server:0.4.0 -t bhautik2004/open-muse-server:latest .
docker build --build-arg CLAUDE_VERSION=none \
  -t bhautik2004/open-muse-computer:0.4.0 -t bhautik2004/open-muse-computer:latest computer
docker push --all-tags bhautik2004/open-muse-server
docker push --all-tags bhautik2004/open-muse-computer
```

## License

[MIT](LICENSE)
