# Changelog

Versions follow [Semantic Versioning](https://semver.org). Before 1.0, a minor version may change how things work.

## [Unreleased]

- **A new look:** the sidebar, the chat and a bot's profile are panels on one canvas, in light and dark.
- **Profile beside the chat:** change a bot's face, name, job, permission and check-ins in place.
- Set a bot's permission from the message box, search bots and chats, and copy a reply.
- What a bot is doing now shows in the conversation, where its answer will be.
- Fixed: a request for approval could fail to appear when it arrived while the page was refreshing.

## [0.2.0] - 2026-12-29

Bots feel more like teammates.

- **First meeting:** a new bot introduces itself, asks a few questions and offers a first task.
- **Check-ins:** bots can write to you first, when something is worth it. They look but cannot act. New bots look up once a
  day; bots you already have stay as they were until you change "Writes to you first".
- **Main chat:** each bot has one ongoing chat, and the others are side chats. The chat you last used with a bot becomes its
  main one. With API models, the older part of a long main chat is folded into a recap.
- **Goals**, tracked by a bot with steps and progress, and **ideas** you accept with one tap.
- **Shared facts:** what a bot learns about you can be known to all of them.
- Replies read like messages: short bubbles, with the work tucked away. You can pick a bot's shape.
- **Reactions:** now and then a bot puts an emoji on your message, sometimes as its whole answer.
- A new icon: the Open Muse face.
- Browser notifications show what the bot said. The push address still gets only a title.

### Upgrading

Back up the `data` volume first. The database is upgraded on the first start, and 0.1.0 was not made to read it afterwards.
The [installation guide](https://github.com/Bhautik-2004/open-muse/blob/v0.2.0/docs/INSTALL.md) covers updates and backups.

## [0.1.0] - 2026-12-29

The first release: self-hosted AI teammates that have their own computer.

### What is in it

- **Bots** with a name, a job, a model, their own memory and their own folder. They keep working after you close the page.
- **Any brain:** Claude Code, Codex, OpenCode, Anthropic, OpenAI, Gemini, Groq, xAI, OpenRouter, Mistral, DeepSeek, Ollama, or anything OpenAI-compatible.
- **A computer** with a browser, a terminal and files, which you can watch live or take over.
- **Approvals** for consequential actions, with an optional second model that reviews them first.
- **Connectors:** sign in to 13 services such as Notion, Linear, Canva and Todoist. Gmail, Google Calendar, Google Drive and GitHub work after a one-time setup. Any other MCP server can be added by hand.
- **15 ready-made skills**, and bots can draft new ones for you to review.
- **Routines**, group chats, parallel helpers, file previews and notifications.
- **Two ways to run it:** in Docker, or directly on your computer without a sandbox.

### Install

```bash
git clone --branch v0.1.0 https://github.com/Bhautik-2004/open-muse.git
cd open-muse
docker compose up -d --build
```

Then open <http://localhost:8000>. The [installation guide](https://github.com/Bhautik-2004/open-muse/blob/v0.1.0/docs/INSTALL.md) has the details.

### Good to know

- Read [Security](https://github.com/Bhautik-2004/open-muse/blob/v0.1.0/README.md#security) before giving a bot anything that matters. All bots share one computer, and running without Docker has no sandbox.
- It is made for one person. There are no separate user accounts.
- The connector sign-in was tested against a stand-in service, not yet with a real account at each one.
- OpenCode's free models refuse to work with Open Muse.
- It was tested in Chrome. Firefox, Safari, and running without Docker on macOS and Linux are untested.

[0.2.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.2.0
[0.1.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.1.0
