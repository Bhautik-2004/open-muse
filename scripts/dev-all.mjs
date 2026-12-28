// Runs all of Open Muse without Docker: the UI, the server, and the bots' computer, which here is THIS machine.
import { spawn, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdirSync } from "node:fs"
import net from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const server = path.join(root, "server")
const windows = process.platform === "win32"
const port = { ui: 3000, server: 8000, computer: 7000 }

function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}

function taken(number) {
  return new Promise((resolve) => {
    const socket = net.connect({ port: number, host: "127.0.0.1" })
    socket.once("connect", () => (socket.destroy(), resolve(true)))
    socket.once("error", () => resolve(false))
  })
}

for (const [name, number] of Object.entries(port))
  if (await taken(number))
    fail(
      `Port ${number} (${name}) is in use. Is Open Muse already running, or its Docker stack?`
    )

if (spawnSync("uv", ["--version"]).error)
  fail(
    "This needs uv, which manages Python: https://docs.astral.sh/uv/getting-started/installation/"
  )
if (
  spawnSync("uv", ["sync", "--quiet", "--group", "local"], {
    cwd: server,
    stdio: "inherit",
  }).status !== 0
)
  fail("Installing the Python packages failed; see above.")

const workspace = path.resolve(
  process.env.MUSE_WORKSPACE ?? path.join(homedir(), "open-muse")
)
// Outside the repository, or the CLIs would read its AGENTS.md as instructions for the bots.
const state = path.resolve(process.env.MUSE_LOCAL_STATE ?? path.join(homedir(), ".open-muse"))
for (const folder of [
  path.join(workspace, "downloads"),
  path.join(workspace, "uploads"),
  state,
])
  mkdirSync(folder, { recursive: true })

const env = {
  ...process.env,
  MUSE_LOCAL: "1",
  MUSE_WORKSPACE: workspace,
  MUSE_LOCAL_STATE: state,
  COMPUTER_TOKEN: randomBytes(32).toString("base64url"),
  COMPUTER_URL: `http://127.0.0.1:${port.computer}`,
  MUSE_CALLBACK_URL: `http://127.0.0.1:${port.server}`,
  MUSE_SERVER_URL: `http://127.0.0.1:${port.server}`,
  PYTHONUNBUFFERED: "1",
}
const python = path.join(
  server,
  ".venv",
  windows ? "Scripts/python.exe" : "bin/python"
)
// Everything listens on this machine only: whoever can reach it can ask bots to run commands here.
const uvicorn = (app, number) => [
  "-m",
  "uvicorn",
  app,
  "--host",
  "127.0.0.1",
  "--port",
  String(number),
  "--no-access-log",
]

const children = []
let stopping = false

function run(name, color, command, args, options = {}) {
  const child = spawn(command, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: !windows,
    ...options,
  })
  children.push(child)
  const prefix = `\x1b[${color}m${name.padEnd(8)}\x1b[0m `
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ""
    stream.setEncoding("utf8").on("data", (chunk) => {
      const lines = (rest + chunk).split("\n")
      rest = lines.pop()
      for (const line of lines) console.log(prefix + line)
    })
  }
  child.on("error", (error) => (console.error(prefix + error.message), stop(1)))
  child.on("exit", (code) => {
    if (stopping) return
    console.error(`${prefix}stopped unexpectedly (${code}); shutting down.`)
    stop(1)
  })
}

function stop(code) {
  if (stopping) return
  stopping = true
  for (const { pid } of children) {
    if (!pid) continue
    if (windows) spawnSync("taskkill", ["/F", "/T", "/PID", String(pid)])
    else
      try {
        process.kill(-pid, "SIGTERM")
      } catch {
        // already gone
      }
  }
  process.exit(code)
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => stop(0))

run("computer", 36, python, uvicorn("daemon:app", port.computer), {
  cwd: path.join(root, "computer"),
})
run("server", 33, python, uvicorn("muse.main:app", port.server), {
  cwd: server,
})
const next = path.join(root, "node_modules", "next", "dist", "bin", "next")
run(
  "ui",
  35,
  process.execPath,
  [next, "dev", "-H", "localhost", "-p", String(port.ui)],
  { cwd: root }
)

while (
  !stopping &&
  !((await taken(port.server)) && (await taken(port.computer)))
)
  await new Promise((r) => setTimeout(r, 300))
if (!stopping)
  console.log(`
  Open Muse: http://localhost:${port.ui}
  Bots' files: ${workspace}

  There is no sandbox in this mode. Commands you approve run on this machine as you.
  Press Ctrl+C to stop.
`)
