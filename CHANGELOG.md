# Changelog

Versions follow [Semantic Versioning](https://semver.org). Before 1.0, a minor version may change how things work.

## [Unreleased]

- **Cards for connected services.** A GitHub pull request to merge or comment on, Gmail sorted by what needs a reply, a
  day of Google Calendar with invitations to answer, and today's Todoist tasks to tick off. They show what the service
  says, not what the bot remembers.
- **A card for every other connector:** issues, deployments, errors, payments, designs, files and pages, with buttons
  that act in the service. You see exactly what is sent before anything changes. It works with connectors you add, too.
- **One reply, one message.** Bots do the work first and then answer once, instead of sending several bubbles.
- Replies write themselves out smoothly, and cards and steps ease in, instead of appearing all at once.

## [0.4.0] - 2027-01-02

- **Charts in the chat:** bots give the numbers and Open Muse draws a bar, line or pie chart, with values on hover and a
  table view. Smaller models no longer have to write chart code.
- **Eleven more cards:** tables, email drafts, forms, key numbers, comparisons, edits to accept or undo, calendars,
  checklists, pictures, sources and maps. What you do on a card reaches the bot.
- **Send an email from its draft.** Change it on the card, then send it or save it to your Gmail drafts.
- **A computer you can read and click:** fill the window with it, zoom in, and click the picture to take control.
- Paste into the computer in one press, in any language. Type from a phone, and copy marked text back.
- **Bring the browser back** or restart it from the computer's menu. Its window can no longer be minimized out of reach.
- The computer can show Indian languages, Arabic, Thai and many other scripts.
- Fixed: without Docker, the bots' browser ran with Chrome's security sandbox turned off.
- **Bots can send mail through Gmail.** When a service wants a person to confirm, the question comes to you.
- A connector that fails to connect now says why, such as a Google MCP API that is not turned on.
- Fixed: signing in to Codex on the computer failed with "A required parameter is missing".
- Fixed: pop-up windows had no way to be closed, and the whole page could shift up by a few pixels.

## [0.3.0] - 2027-01-02

- **A new look:** the sidebar, the chat and a bot's profile are panels on one canvas, in light and dark.
- **Profile beside the chat:** change a bot's face, name, job, permission and check-ins in place.
- Set a bot's permission from the message box, search bots and chats, and copy a reply.
- What a bot is doing now shows in the conversation, where its answer will be.
- **Telegram:** write to your bots from your phone, get answers and files, and answer their requests.
- **Saved logins:** bots can sign in without seeing the password. Two-factor codes work too.
- **Allowed sites:** choose what bots may reach. `docker-compose.locked.yml` holds the whole computer to it, commands included.
- **Routines can start from an event:** an email, something on GitHub, or a new entry in a feed.
- **Show a bot how:** do a task once in its browser, and it writes the skill.
- **Usage and a daily limit**, in tokens.
- Search what was said in chats. Rename chats, and add or remove bots in a group.
- Edit a message you sent and send it again. What came after it is removed.
- Change your password, and back up and restore, from Settings.
- Fixed: a request for approval could fail to appear when it arrived while the page was refreshing.
- Fixed: Auto review treated text from a webhook as if you had written it.
- Fixed: many password guesses sent at the same moment could get past the limit of ten a minute.

### Upgrading

Back up the `data` volume first. The database is upgraded on the first start, and 0.2.0 was not made to read it afterwards.
The [installation guide](https://github.com/Bhautik-2004/open-muse/blob/v0.3.0/docs/INSTALL.md) covers updates and backups.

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

[0.4.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.4.0
[0.3.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.3.0
[0.2.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.2.0
[0.1.0]: https://github.com/Bhautik-2004/open-muse/releases/tag/v0.1.0
