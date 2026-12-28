export type Engine = "api" | "claude" | "codex" | "opencode"
export type Autonomy = "ask" | "auto" | "full"

export type Bot = {
  id: string
  name: string
  slug: string
  role: string
  instructions: string
  color: string
  engine: Engine
  provider_id: string | null
  model: string
  autonomy: Autonomy
  vision: boolean
}

export type Conversation = {
  id: string
  kind: "dm" | "group"
  title: string
  bot_ids: string[]
  updated: number
  read_at: number
}

export type ToolPart = {
  type: "tool"
  id: string
  name: string
  input: Record<string, unknown>
  status: "running" | "waiting" | "done" | "error" | "denied" | "stopped"
  output?: string
  image?: string
  /** How long it ran, without the time spent waiting for approval. */
  seconds?: number
  log?: string[]
  /** What each subagent of a delegate call is doing. */
  helpers?: Helper[]
}

export type Helper = {
  task: string
  status: "running" | "waiting" | "done" | "error" | "stopped"
  steps: number
  seconds?: number
  /** Its latest tool call. */
  tool?: { name: string; input: Record<string, unknown> }
  /** The request it is waiting on. */
  approval?: string
}

export type Part =
  | { type: "text"; text: string }
  | { type: "error"; text: string }
  | { type: "file"; path: string; name: string; image?: string | null }
  | { type: "routine"; title: string }
  | {
      type: "plan"
      steps: { step: string; status: "pending" | "active" | "done" }[]
    }
  | ToolPart

export type Message = {
  id: string
  conversation_id: string
  role: "user" | "bot" | "event"
  bot_id: string | null
  parts: Part[]
  status: "running" | "done" | "error" | "stopped" | "interrupted"
  usage: { input: number; output: number; seconds?: number } | null
  /** What the bot is doing right now. Only on running messages. */
  activity?: string
  created: number
}

export type Approval = {
  id: string
  kind: "action" | "takeover"
  conversation_id: string
  bot_id: string
  tool: string
  title: string
  detail: Record<string, unknown>
  reason: string
  rule_key: string
  status: "pending" | "approved" | "denied" | "expired"
  note: string | null
  created: number
}

export type Provider = {
  id: string
  kind: string
  name: string
  base_url: string
  has_key: boolean
}

export type Routine = {
  id: string
  bot_id: string
  conversation_id: string | null
  title: string
  prompt: string
  cron: string | null
  tz: string
  hook_token: string | null
  enabled: boolean
  next_run: number | null
  last_run: number | null
}

export type Skill = {
  id: string
  name: string
  description: string
  body: string
}

export type Connector = {
  id: string
  name: string
  kind: "http" | "stdio"
  enabled: boolean
  /** `client` is whether the user registered their own app for signing in. */
  config: { url?: string; command?: string; secrets: string[]; client: boolean }
  status: "connecting" | "connected" | "sign_in" | "error" | "off"
  error: string
  tools: { name: string; read_only: boolean }[]
}

export type Settings = {
  timezone: string
  notify_url: string
  sentinel: { provider_id: string | null; model: string }
}

export type FileEntry = {
  name: string
  dir: boolean
  size: number
  mtime: number
}
export type Uploaded = { path: string; name: string; image: string | null }

export type State = {
  bots: Bot[]
  conversations: Conversation[]
  approvals: Approval[]
  running: string[]
  providers: Provider[]
  provider_kinds: Record<string, { name: string; base_url: string | null }>
  routines: Routine[]
  skills: Skill[]
  connectors: Connector[]
  settings: Settings
  control: boolean
  /** Running without Docker: bots use this machine directly. */
  local: boolean
  /** The server's clock, in seconds. */
  now: number
}
