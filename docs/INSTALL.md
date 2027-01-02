# Installation guide

There are two ways to run Open Muse:

|                                  | [A. Docker](#option-a-docker)               | [B. Without Docker](#option-b-without-docker) |
| -------------------------------- | ------------------------------------------- | --------------------------------------------- |
| **Best for**                     | Everyday use, and bots you leave unattended | Trying it out, and development                |
| **Bots work on**                 | Their own Linux computer, in a container    | Your computer, as you, **without a sandbox**  |
| **Claude Code, Codex, OpenCode** | Included; you sign in from Settings         | Uses the ones installed on your computer      |
| **Address**                      | <http://localhost:8000>                     | <http://localhost:3000>                       |

The two keep separate bots, chats and settings.

## Option A: Docker

### 1. Install Docker

You need 8 GB of free disk and 4 GB of memory for containers.

- **Windows and macOS:** install [Docker Desktop](https://docs.docker.com/desktop/) and start it.
- **Linux:** install [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin.

Check that this prints a version:

```bash
docker compose version
```

### 2. Start it from Docker Hub

This is the quickest way, for computers with an Intel or AMD processor. On a Mac with an Apple chip or another ARM machine,
[build it yourself](#or-build-it-yourself) instead.

Make a folder for Open Muse, open a terminal in it, and run this. In Windows PowerShell, write `curl.exe` instead of `curl`.

```bash
curl -fL -o docker-compose.yml https://raw.githubusercontent.com/Bhautik-2004/open-muse/main/docker-compose.hub.yml
docker compose up -d
```

It downloads about 1.1 GB, and then Claude Code on the first start. It is ready when `docker compose ps` shows both
containers as `healthy`. Continue with [setting it up](#3-set-it-up).

### Or on a server, with or without Portainer

[`docker-compose.server.yml`](../docker-compose.server.yml) is made for servers: other devices on your network can open it,
and it does not start without a password. There is nothing to edit in it. You only set variables:

| Variable        | Example           |                                             |
| --------------- | ----------------- | ------------------------------------------- |
| `MUSE_PASSWORD` | `a-long-password` | Required. What you sign in with.            |
| `MUSE_PORT`     | `8090`            | Only if 8000 is taken. Any free port works. |

[More options](#options). The server needs an Intel or AMD processor. Docker Swarm is not supported.

**With Portainer:**

1. Go to **Stacks → Add stack** and name it `open-muse`. The backup commands below rely on that name.
2. Choose **Repository** and fill in:
   - **Repository URL:** `https://github.com/Bhautik-2004/open-muse`
   - **Repository reference:** `refs/heads/main`
   - **Compose path:** `docker-compose.server.yml`
3. Under **Environment variables**, add `MUSE_PASSWORD`, and `MUSE_PORT` if you need another port.
4. Click **Deploy the stack**.

**With a terminal:** put your own values in the second command.

```bash
mkdir open-muse && cd open-muse
printf '%s\n' "MUSE_PASSWORD='a-long-password'" 'MUSE_PORT=8000' > .env
curl -fL -o docker-compose.yml https://raw.githubusercontent.com/Bhautik-2004/open-muse/main/docker-compose.server.yml
docker compose up -d
```

When both containers are `healthy`, open `http://<server-ip>:<port>`, for example `http://192.168.1.10:8000`, and sign in
with your password. The connection is not encrypted, so use this on a network you trust and do not forward the port to the
internet. [HTTPS and connectors](#use-it-from-other-devices) are covered below.

### Or build it yourself

With [Git](https://git-scm.com/downloads):

```bash
git clone --branch v0.3.0 https://github.com/Bhautik-2004/open-muse.git
cd open-muse
```

Without Git, download the source code of the
[latest release](https://github.com/Bhautik-2004/open-muse/releases/latest), unpack it, and open a terminal in that
folder. If the folder has another name, everything still works the same.

Then start it:

```bash
docker compose up -d --build
```

The first build downloads about 1.5 GB, so give it time. It is ready when `docker compose ps` shows both containers as
`healthy`.

### 3. Set it up

1. Open <http://localhost:8000> and choose a password.
2. Go to **Settings** and give your bots a brain. [See the options below](#choose-a-brain).
3. Go back to the start page and create a bot.

To stop, run `docker compose stop`. To start again, run `docker compose start`. It also starts by itself when Docker
does, unless you stopped it.

## Option B: Without Docker

> **There is no sandbox in this mode.** Commands you approve run on your computer, as you, and can reach everything you
> can, including Open Muse's own saved keys. To make up for some of that, every command asks first, file tools cannot
> leave the workspace folder, and full autonomy is replaced by auto review. Use Docker for bots you leave unattended.

### 1. Install what it needs

- [Node.js](https://nodejs.org/en/download) 24
- [uv](https://docs.astral.sh/uv/getting-started/installation/), which installs the right Python by itself
- Google Chrome or Microsoft Edge
- **Windows only:** [Git for Windows](https://git-scm.com/downloads/win), because bots use its Bash

### 2. Download and start it

```bash
git clone --branch v0.3.0 https://github.com/Bhautik-2004/open-muse.git
cd open-muse
npm install
npm run dev:all
```

Open <http://localhost:3000>, choose a password, and continue with [a brain](#choose-a-brain). Press Ctrl+C in the
terminal to stop.

Bots keep their files in `~/open-muse`. Set `MUSE_WORKSPACE` to use another folder.

## Choose a brain

Use one or several. Each bot can have its own.

### An API key

**Settings → API keys**, for Anthropic, OpenAI, Google Gemini, Groq, xAI, OpenRouter, Mistral, DeepSeek, or any
OpenAI-compatible address. You pay the provider for what your bots use.

### Claude Code, Codex or OpenCode

**Settings → Engines → Sign in**, then follow the terminal that opens. With Docker it opens inside the bots' computer.
Without Docker, Open Muse uses the CLI you installed, and the sign-in you already have.

OpenCode's free models refuse to work with Open Muse, because its own tools are switched off so that approvals apply. Use
a model from a provider you signed in to.

### Ollama, on your own computer

Install [Ollama](https://ollama.com/download), and download a model that supports tools. Then choose **Ollama** under
**Settings → API keys**; it needs no key.

On Linux with Docker, Ollama must accept connections from containers: set `OLLAMA_HOST=0.0.0.0` for the Ollama service,
and keep port 11434 closed to other machines in your firewall.

## Options

To change a default, put it in a file named `.env` next to `docker-compose.yml`, for example `MUSE_PORT=8080`, and run `docker compose up -d`.
In Portainer, add it under the stack's **Environment variables** and update the stack.

| Setting               | Default     |                                                             |
| --------------------- | ----------- | ----------------------------------------------------------- |
| `MUSE_PASSWORD`       |             | Sets the password. Changing it here resets it.              |
| `MUSE_PORT`           | `8000`      | The port on your computer.                                  |
| `MUSE_BIND`           | `127.0.0.1` | The IP address it listens on. `0.0.0.0` in the server file. |
| `MUSE_SECURE_COOKIES` |             | Set to `1` when you serve it over HTTPS.                    |
| `COMPUTER_MEMORY`     | `4g`        | Memory limit of the bots' computer.                         |
| `MUSE_VERSION`        | `latest`    | The version to run from Docker Hub, such as `0.3.0`.        |

## Use it from other devices

Open Muse listens only on the computer it runs on, unless you use the
[server file](#or-on-a-server-with-or-without-portainer), which opens it to your network. Whoever gets in controls your bots, so do not open its port to the
internet.

**Just you, on a server:** forward the port over SSH. Then open <http://localhost:8000>. With the server file, you can also
set `MUSE_BIND=127.0.0.1` so that this is the only way in.

```bash
ssh -L 8000:localhost:8000 you@your-server
```

**A web address of your own:** put a proxy with HTTPS in front, and set `MUSE_SECURE_COOKIES=1`,
`MUSE_BIND=127.0.0.1` and a long password. The
proxy must pass WebSockets and must not buffer `/api/events`. With [Caddy](https://caddyserver.com) on the same machine,
this is the whole configuration:

```
muse.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Signing in to connectors only works at `http://localhost` or over HTTPS.

## Write to your bots from Telegram

This works without opening a port, because Open Muse asks Telegram for new messages.

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, and copy the token.
2. Paste it under **Settings → Telegram**.
3. Open the link that appears and press **Start**. From then on it only listens to you.

`/bots` lists your bots, `@Name` talks to another one, and `/stop` stops the one that is working.

## Close the computer's network

**Settings → Allowed sites** limits the browser. To limit everything on the bots' computer, commands included, close its
network. It then only gets out through the server, which applies the list and refuses private addresses. You need
Docker Compose 2.24.4 or newer, and Open Muse 0.3.0 or newer.

Save [`docker-compose.locked.yml`](../docker-compose.locked.yml) next to `docker-compose.yml`, add these two lines to
`.env`, and run `docker compose up -d`:

```
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=docker-compose.yml:docker-compose.locked.yml
```

In Portainer, add `docker-compose.locked.yml` under **Additional paths** instead.

Only HTTP and HTTPS pass, so Git over SSH stops working. With the list switched on, add the sites your tools download from
too, such as `pypi.org` and `files.pythonhosted.org`. Claude Code, Codex and OpenCode can still reach their own services.

## Update

[Make a backup](#back-up-and-restore) first, and read the [changelog](../CHANGELOG.md).

**From Docker Hub:** this gets the newest release. To stay on one version, put `MUSE_VERSION=0.3.0` in `.env`.

```bash
docker compose pull
docker compose up -d
```

**With Portainer:** open the stack, click **Pull and redeploy**, and turn on the option to re-pull the images.

**Built yourself:** replace `v0.3.0` with the version you want.

```bash
git fetch --tags
git checkout v0.3.0
docker compose up -d --build
```

Bots, chats and settings stay. Without Docker, run `npm install` and `npm run dev:all` instead of the last line.

To also get the newest Claude Code, Codex and OpenCode, run `docker compose build --no-cache computer` before the last
line. To pin one, use `docker compose build --build-arg CLAUDE_VERSION=2.1.358 computer`.

## Back up and restore

**In the app:** **Settings → Backup** downloads your bots, chats, settings and saved credentials as one file, and restores
it. It does not include the files your bots made. Anyone who has the file can read your saved keys and logins.

**With Docker:** this saves your bots, chats, keys and the bots' files in one archive. It contains the key that decrypts your saved
credentials, so store it somewhere safe. Engine and website sign-ins are not included; you sign in again after a restore.

**macOS, Linux:**

```bash
docker compose stop
docker run --rm -v open-muse_data:/data:ro -v open-muse_workspace:/workspace:ro -v "$PWD:/backup" \
  alpine tar czf /backup/open-muse-backup.tgz /data /workspace
docker compose start
```

**Windows (PowerShell):**

```powershell
docker compose stop
docker run --rm -v open-muse_data:/data:ro -v open-muse_workspace:/workspace:ro -v "${PWD}:/backup" alpine tar czf /backup/open-muse-backup.tgz /data /workspace
docker compose start
```

To restore, put the archive in the Open Muse folder. **This replaces what is there now.**

```bash
docker compose up -d
docker compose stop
docker run --rm -v open-muse_data:/data -v open-muse_workspace:/workspace -v "${PWD}:/backup" alpine sh -c "rm -rf /data/* /workspace/* && tar xzf /backup/open-muse-backup.tgz -C /"
docker compose start
```

Without Docker, stop Open Muse and copy `server/data` and `~/open-muse`.

## Uninstall

```bash
docker compose down --rmi local
```

This keeps your bots and chats for next time. To delete those too, for good, add `--volumes`.

## Common problems

**"Port is already allocated", or "Port 8000 is in use".** Something else uses it, possibly Open Muse in the other mode.
Stop that, or with Docker set `MUSE_PORT=8080` in `.env`.

**"Cannot connect to the Docker daemon".** Docker is not running. Start Docker Desktop, or on Linux run
`sudo systemctl start docker`.

**It works on the server but not from another device.** `docker ps` shows the address and port under `PORTS`. It should read
`0.0.0.0:<your port>->8000/tcp`. `127.0.0.1` there means it only listens on the server: use the
[server file](#or-on-a-server-with-or-without-portainer). A changed port needs a redeploy, not a restart.

**The build stops while downloading.** Run the same command again. It continues from the last finished step.

**A container does not become healthy.** `docker compose logs --tail 50` shows why.

**I want another password.** Change it under **Settings → Password**.

**I forgot the password.** Set `MUSE_PASSWORD=your-new-password` in `.env` and run `docker compose up -d`. Remove the line
once you are in.

**The bots' browser or commands get killed.** The computer ran out of memory. Raise `COMPUTER_MEMORY`, and the memory
Docker Desktop may use.

**A connector says "Server returned an error response".** The address must be an MCP server, not a normal website.

**A bot takes long to answer.** Name the effort you want: "quick answer" or "deep research". Smaller models are faster.

Still stuck? [Open an issue](https://github.com/Bhautik-2004/open-muse/issues) with your system, how you run Open Muse, and
the logs. Remove keys and private messages first.
