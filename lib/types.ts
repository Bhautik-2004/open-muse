export type Engine = "api" | "claude" | "codex" | "opencode"
export type Autonomy = "ask" | "auto" | "full"

export type Checkins = "off" | "quiet" | "active"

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
  /** The body the user picked, or "" for the one its name gives it. */
  shape: string
  checkins: Checkins
  next_checkin: number | null
  last_checkin: number | null
  /** How the last check-in went, in words. */
  checkin_note: string
}

export type Conversation = {
  id: string
  kind: "dm" | "group"
  title: string
  bot_ids: string[]
  /** The one ongoing chat with a bot. The others are side chats. */
  main: boolean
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
  | { type: "hello" }
  | { type: "checkin" }
  | { type: "idea"; id: string; title: string; why: string }
  | { type: "goal"; id: string; title: string }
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
  /** Emoji that bots put on it. */
  reactions: { bot_id: string; emoji: string }[] | null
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

export type Goal = {
  id: string
  bot_id: string
  title: string
  note: string
  steps: { step: string; done: boolean }[]
  status: "active" | "done" | "dropped"
  updated: number
}

export type Idea = {
  id: string
  bot_id: string
  title: string
  why: string
  status: "open" | "accepted" | "dismissed"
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
  goals: Goal[]
  ideas: Idea[]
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
