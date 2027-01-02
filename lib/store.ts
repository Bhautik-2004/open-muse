"use client"

import { create } from "zustand"

import { api, ApiError, attempt } from "@/lib/api"
import type { Approval, Conversation, Message, State } from "@/lib/types"

type Auth = "loading" | "offline" | "setup" | "login" | "ready"

type Store = State & {
  auth: Auth
  live: boolean
  /** Add to this device's clock to get the server's. */
  skew: number
  messages: Record<string, Message[]>
  /** Chats with messages older than the ones loaded. */
  earlier: Record<string, boolean>
  checkAuth: () => Promise<void>
  refresh: () => Promise<void>
  loadMessages: (id: string) => Promise<void>
  loadEarlier: (id: string) => Promise<void>
  connect: () => () => void
}

const EMPTY: State = {
  bots: [],
  conversations: [],
  approvals: [],
  running: [],
  providers: [],
  provider_kinds: {},
  goals: [],
  ideas: [],
  routines: [],
  skills: [],
  connectors: [],
  settings: {
    timezone: "UTC",
    notify_url: "",
    sentinel: { provider_id: null, model: "" },
    daily_tokens: 0,
    sites: { only: false, hosts: [] },
    blocked_sites: [],
    closed_network: false,
    password_from_env: false,
  },
  logins: [],
  telegram: { status: "off" },
  control: false,
  local: false,
  now: 0,
}

type ServerEvent =
  | { type: "message"; message: Message }
  | { type: "removed"; conversation_id: string; ids: string[] }
  | { type: "approval"; approval: Approval }
  | { type: "changed"; what: string }
  | { type: "control"; held: boolean }
  | { type: "notify"; title: string; preview: string; conversation_id: string }

/** How many messages the server sends at a time. */
const PAGE = 300

export function openConversationId(): string | null {
  return window.location.hash.match(/^#\/c\/(\w+)/)?.[1] ?? null
}

function markRead(id: string) {
  void api(`/conversations/${id}/read`, "POST").catch(() => {})
}

/** Counts live events about what /state also lists, so a refresh can tell when one overtook it. */
let overtaken = 0

let refreshTimer: ReturnType<typeof setTimeout> | undefined

export const useStore = create<Store>((set, get) => ({
  ...EMPTY,
  auth: "loading",
  live: false,
  skew: 0,
  messages: {},
  earlier: {},

  async checkAuth() {
    try {
      const status = await api<{ configured: boolean; signed_in: boolean }>(
        "/auth"
      )
      if (!status.configured) return set({ auth: "setup" })
      if (!status.signed_in) return set({ auth: "login" })
      await get().refresh()
      set({ auth: "ready" })
    } catch {
      set({ auth: "offline" })
    }
  },

  async refresh() {
    try {
      let state: State
      let before: number
      let tries = 0
      // An approval that came in while this was on its way is missing from it, and would vanish.
      do {
        before = overtaken
        state = await api<State>("/state")
      } while (before !== overtaken && ++tries < 5)
      const open = openConversationId()
      const now = Date.now() / 1000
      // The open chat is read by definition.
      const conversations = state.conversations.map((c) =>
        c.id === open ? { ...c, read_at: now } : c
      )
      set({ ...state, conversations, skew: state.now - now })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401)
        set({ auth: "login" })
      else throw error
    }
  },

  async loadMessages(id) {
    const rows = await attempt(api<Message[]>(`/conversations/${id}/messages`))
    if (!rows) return
    set((s) => ({
      messages: { ...s.messages, [id]: rows },
      earlier: { ...s.earlier, [id]: rows.length === PAGE },
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, read_at: Date.now() / 1000 } : c
      ),
    }))
    markRead(id)
  },

  async loadEarlier(id) {
    const first = get().messages[id]?.[0]
    if (!first) return
    const rows = await attempt(
      api<Message[]>(`/conversations/${id}/messages?before=${first.created}`)
    )
    if (!rows) return
    set((s) => ({
      messages: { ...s.messages, [id]: [...rows, ...(s.messages[id] ?? [])] },
      earlier: { ...s.earlier, [id]: rows.length === PAGE },
    }))
  },

  connect() {
    const source = new EventSource("/api/events")
    const { refresh, loadMessages } = get()
    source.onopen = () => {
      set({ live: true })
      // Whatever happened while disconnected was missed, so fetch it.
      refresh().catch(() => {})
      const open = openConversationId()
      set({ messages: {} })
      if (open) void loadMessages(open)
    }
    source.onerror = () => {
      set({ live: false })
      if (source.readyState === EventSource.CLOSED) void get().checkAuth()
    }
    source.onmessage = (raw) => {
      const event = JSON.parse(raw.data) as ServerEvent
      if (event.type === "message") applyMessage(event.message)
      else if (event.type === "removed") {
        const { conversation_id: id, ids } = event
        set((s) => ({
          messages: s.messages[id]
            ? {
                ...s.messages,
                [id]: s.messages[id].filter((m) => !ids.includes(m.id)),
              }
            : s.messages,
        }))
      } else if (event.type === "approval") {
        overtaken++
        set((s) => {
          const rest = s.approvals.filter((a) => a.id !== event.approval.id)
          return {
            approvals:
              event.approval.status === "pending"
                ? [...rest, event.approval]
                : rest,
          }
        })
      } else if (event.type === "control") {
        overtaken++
        set({ control: event.held })
      } else if (event.type === "changed") {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => refresh().catch(() => {}), 60)
      } else if (
        event.type === "notify" &&
        document.hidden &&
        "Notification" in window
      ) {
        if (Notification.permission === "granted") {
          const n = new Notification(event.title, {
            body: event.preview,
            tag: event.conversation_id,
          })
          n.onclick = () => {
            window.focus()
            window.location.hash = `#/c/${event.conversation_id}`
          }
        }
      }
    }
    return () => source.close()
  },
}))

function applyMessage(message: Message) {
  const id = message.conversation_id
  useStore.setState((s) => {
    const list = s.messages[id]
    // A reaction updates the user's message while the bot is still working.
    const running = s.running.filter((r) => r !== id || message.role !== "bot")
    if (message.status === "running") running.push(id)
    if (s.running.includes(id) !== running.includes(id)) overtaken++
    const isOpen = openConversationId() === id && !document.hidden
    const conversations: Conversation[] = s.conversations.map((c) =>
      c.id === id && message.status !== "running"
        ? {
            ...c,
            updated: Date.now() / 1000,
            read_at: isOpen ? Date.now() / 1000 + 1 : c.read_at,
          }
        : c
    )
    const next: Partial<Store> = { running, conversations }
    if (list) {
      const at = list.findIndex((m) => m.id === message.id)
      const copy = [...list]
      if (at >= 0) copy[at] = message
      else copy.push(message)
      next.messages = { ...s.messages, [id]: copy }
    }
    return next
  })
  if (
    message.status !== "running" &&
    openConversationId() === id &&
    !document.hidden
  )
    markRead(id)
}

export type Mood = "idle" | "working" | "waiting"

export function useMood(botId: string, conversationId?: string): Mood {
  return useStore((s) => {
    if (
      s.approvals.some(
        (a) =>
          a.bot_id === botId &&
          (!conversationId || a.conversation_id === conversationId)
      )
    )
      return "waiting"
    const busy = s.conversations.some((c) => {
      if (!c.bot_ids.includes(botId) || !s.running.includes(c.id)) return false
      if (conversationId && c.id !== conversationId) return false
      // In a group only one bot works at a time. Which one is known once its messages are loaded.
      const active = s.messages[c.id]?.findLast((m) => m.status === "running")
      return !active || active.bot_id === botId
    })
    return busy ? "working" : "idle"
  })
}
