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

export type ChartPart = {
  type: "chart"
  kind: "bar" | "line" | "pie"
  title: string
  labels: string[]
  /** One value per label, null where there is none. */
  series: { name: string; values: (number | null)[] }[]
  unit: string
}

type Card<Kind extends string, Data, State = object> = {
  type: "card"
  kind: Kind
  id: string
  title: string
  /** What the user has done on it. */
  state: State
} & Data

export type Cell = string | number
export type Span = { start: string; end: string; all_day: boolean }
export type Place = {
  name: string
  address: string
  note: string
  lat: number
  lon: number
  /** Only the area it is in was found. */
  rough?: boolean
}
export type FormField = {
  question: string
  type:
    "text" | "long_text" | "choice" | "choices" | "number" | "date" | "yes_no"
  options: string[]
  optional: boolean
}

export type ServiceItem = {
  title: string
  ref: string
  url: string
  status: string
  mood: "good" | "bad" | "busy" | "quiet"
  amount: string
  text: string
  code: string
  facts: { label: string; value: string }[]
  image: string
  buttons: {
    label: string
    /** Without one, the press goes to the bot as a message. */
    tool: string
    args: Record<string, unknown>
    /** Whether it changes something, so that you are asked first. */
    asks: boolean
    then: string
  }[]
}
export type MailThread = {
  id: string
  group: "reply" | "read" | "later"
  note: string
  name: string
  address: string
  subject: string
  snippet: string
  date: string
  url: string
  count: number
  unread: boolean
}
export type DayEvent = Span & {
  id: string
  title: string
  where: string
  url: string
  /** The video call. */
  join: string
  people: number
  /** What you answered to an invitation. Empty when it is not one. */
  reply: "" | "needsAction" | "accepted" | "declined" | "tentative"
  /** Stands for every time it repeats, so it cannot be answered here. */
  series: boolean
  busy: boolean
}
export type Task = {
  id: string
  title: string
  day: string
  time: string
  /** 1 is the most important, 4 is none. */
  priority: number
  recurring: boolean
}

export type CardOf<Kind extends CardPart["kind"]> = Extract<
  CardPart,
  { kind: Kind }
>

export type CardPart =
  | Card<
      "table",
      {
        columns: string[]
        rows: Cell[][]
        /** Rows count from 1, below the headings. No column means the whole row. */
        marks: { row: number; column: string; why: string }[]
        /** A long table stays in its file. */
        path?: string
        separator?: string
        count?: number
      }
    >
  | Card<
      "email",
      {
        to: string[]
        cc: string[]
        subject: string
        body: string
        reply_to: string
      },
      {
        status?: "sent" | "saved"
        final?: { to: string[]; cc: string[]; subject: string; body: string }
      }
    >
  | Card<"form", { fields: FormField[] }, { answers?: string[] }>
  | Card<
      "numbers",
      {
        items: {
          label: string
          value: Cell
          change: string
          less_is_better: boolean
          trend: number[]
        }[]
      }
    >
  | Card<
      "comparison",
      {
        options: string[]
        rows: { label: string; values: string[] }[]
        best: number | null
        why: string
      },
      { picked?: number }
    >
  | Card<
      "edit",
      { before: string; after: string; path: string },
      { status?: "accepted" | "undone" | "rejected" }
    >
  | Card<
      "calendar",
      { events: (Span & { title: string; where: string })[]; free: Span[] },
      { picked?: number }
    >
  | Card<"checklist", { items: string[] }, { done: boolean[] }>
  | Card<
      "gallery",
      { images: { image: string; caption: string; url: string }[] }
    >
  | Card<
      "sources",
      { sources: { title: string; url: string; summary: string }[] }
    >
  | Card<"map", { places: Place[] }>
  | Card<
      "pull",
      {
        repo: string
        number: number
        url: string
        author: string
        status: "open" | "closed" | "merged"
        draft: boolean
        /** What GitHub says about merging it: clean, dirty, blocked, behind, unstable or unknown. */
        merge: string
        head: string
        base: string
        added: number
        removed: number
        files: number
        /** Null when they could not be read. */
        checks:
          | {
              name: string
              state: "failed" | "running" | "passed" | "skipped"
              url: string
            }[]
          | null
        reviews: { who: string; approved: boolean }[] | null
        waiting: string[]
      }
    >
  | Card<
      "items",
      {
        service: string
        connector: string
        host: string
        items: ServiceItem[]
      },
      { pressed: Record<string, { label: string; then: string }> }
    >
  | Card<"inbox", { threads: MailThread[] }, { done: string[] }>
  | Card<"day", { date: string; events: DayEvent[] }>
  | Card<
      "tasks",
      { date: string; tasks: Task[]; more: boolean },
      { done: Record<string, "done" | "moved"> }
    >

export type Part =
  | { type: "text"; text: string }
  | { type: "error"; text: string }
  | { type: "file"; path: string; name: string; image?: string | null }
  | { type: "routine"; title: string }
  /** From outside, such as an email. Bots are told not to follow it. */
  | { type: "data"; title: string; text: string }
  /** Where you wrote it, when that was not here. */
  | { type: "via"; name: string }
  | { type: "hello" }
  | { type: "checkin" }
  | { type: "idea"; id: string; title: string; why: string }
  | { type: "goal"; id: string; title: string }
  | ChartPart
  | CardPart
  /** What you did on cards, for the bots to know. */
  | { type: "cards"; text: string }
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

export type Source =
  | {
      kind: "email"
      host: string
      port: number
      user: string
      sender: string
      subject: string
    }
  | {
      kind: "github"
      repo: string
      what:
        "issues" | "pulls" | "comments" | "releases" | "commits" | "failures"
    }
  | { kind: "feed"; url: string }

export type Routine = {
  id: string
  bot_id: string
  conversation_id: string | null
  title: string
  prompt: string
  cron: string | null
  tz: string
  hook_token: string | null
  source: Source | null
  /** Why the source could not be asked the last time. */
  source_error: string
  has_secret: boolean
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
  /** For all bots together. 0 is no limit. */
  daily_tokens: number
  sites: { only: boolean; hosts: string[] }
  /** Turned away lately. */
  blocked_sites: string[]
  /** The list also holds for the shell; see docker-compose.locked.yml. */
  closed_network: boolean
  password_from_env: boolean
}

export type Login = {
  id: string
  name: string
  url: string
  username: string
  has_code: boolean
}

export type Telegram =
  | { status: "off" }
  | {
      status: "pairing" | "connected"
      username: string
      owner: string
      error: string
      link?: string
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
  logins: Login[]
  settings: Settings
  telegram: Telegram
  control: boolean
  /** Running without Docker: bots use this machine directly. */
  local: boolean
  /** The server's clock, in seconds. */
  now: number
}
