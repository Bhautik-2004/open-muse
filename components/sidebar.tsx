"use client"

import {
  CalendarClockIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  PanelLeftIcon,
  PlugIcon,
  PlusIcon,
  ScrollTextIcon,
  SettingsIcon,
  TargetIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react"
import { useState } from "react"

import { BotDialog, DeleteBot } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { DeleteChat } from "@/components/delete-chat"
import { GroupDialog } from "@/components/group-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { go, useRoute } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { ago } from "@/lib/format"
import { useMood, useStore } from "@/lib/store"
import type { Bot, Conversation } from "@/lib/types"
import { cn } from "@/lib/utils"

const LINKS = [
  { view: "goals", label: "Goals", icon: TargetIcon },
  { view: "routines", label: "Routines", icon: CalendarClockIcon },
  { view: "skills", label: "Skills", icon: ScrollTextIcon },
  { view: "connectors", label: "Connectors", icon: PlugIcon },
  { view: "activity", label: "Approvals", icon: HistoryIcon },
  { view: "settings", label: "Settings", icon: SettingsIcon },
]

/** Go to the one ongoing chat with a bot. */
export async function openBot(bot: Bot, conversations: Conversation[]) {
  const main = conversations.find((c) => c.main && c.bot_ids[0] === bot.id)
  if (main) return go(`c/${main.id}`)
  // The first time, the bot starts the conversation.
  const created = await attempt(
    api<Conversation>(`/bots/${bot.id}/chat`, "POST")
  )
  if (!created) return
  await useStore.getState().refresh()
  go(`c/${created.id}`)
}

export async function startChat(botIds: string[], title = "") {
  const created = await attempt(
    api<Conversation>("/conversations", "POST", { bot_ids: botIds, title })
  )
  if (!created) return
  await useStore.getState().refresh()
  go(`c/${created.id}`)
}

const row =
  "bot-host relative isolate flex w-full items-center gap-2.5 rounded-2xl px-2 py-1.5 text-left text-sm outline-none transition-colors duration-150 hover:bg-sidebar-accent/50 focus-visible:ring-3 focus-visible:ring-ring/40"

/** Shared between rows, so it slides from the old one to the new. */
function Active() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 -z-10 rounded-2xl bg-sidebar-accent"
      style={{ viewTransitionName: "nav-active" }}
    />
  )
}

const mono = {
  "--bot": "var(--primary)",
  "--bot-ink": "var(--primary-foreground)",
} as React.CSSProperties

/** The wordmark is a bot too. */
function Wordmark() {
  return (
    <span className="flex items-center gap-2 font-heading text-xl font-bold tracking-tight">
      <BotFace seed="muse" color="mono" gaze style={mono} />
      Open Muse
    </span>
  )
}

function Collapse({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            onClick={onClick}
            aria-label={label}
          />
        }
      >
        <PanelLeftIcon />
      </TooltipTrigger>
      <TooltipContent side="right">{label} (Ctrl+B)</TooltipContent>
    </Tooltip>
  )
}

/** The collapsed sidebar: faces and icons only, so you can still see who needs you. */
export function Rail({ onExpand }: { onExpand: () => void }) {
  const { view, id } = useRoute()
  const bots = useStore((s) => s.bots)
  const conversations = useStore((s) => s.conversations)
  const open = view === "c" ? conversations.find((c) => c.id === id) : undefined
  return (
    <div className="flex h-full w-16 flex-col items-center">
      <a
        href="#/"
        aria-label="Home"
        className="bot-host mt-4 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
      >
        <BotFace seed="muse" color="mono" gaze style={mono} />
      </a>
      <div className="py-3">
        <Collapse label="Expand sidebar" onClick={onExpand} />
      </div>
      <nav
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-1"
        aria-label="Bots and chats"
      >
        {bots.map((bot) => (
          <RailBot
            key={bot.id}
            bot={bot}
            active={open?.kind === "dm" && open.bot_ids[0] === bot.id}
          />
        ))}
        {conversations
          .filter((c) => c.kind === "group")
          .map((c) => (
            <RailItem
              key={c.id}
              label={c.title}
              active={c.id === id}
              onClick={() => go(`c/${c.id}`)}
            >
              <span className="flex -space-x-3">
                {c.bot_ids.slice(0, 2).map((botId) => {
                  const bot = bots.find((b) => b.id === botId)
                  return (
                    bot && (
                      <BotFace
                        key={botId}
                        seed={bot.slug}
                        color={bot.color}
                        shape={bot.shape}
                        className="size-5"
                      />
                    )
                  )
                })}
              </span>
              <RailStatus conversations={[c]} />
            </RailItem>
          ))}
      </nav>
      <nav
        className="flex shrink-0 flex-col items-center py-2"
        aria-label="Workspace"
      >
        {LINKS.map(({ view: target, label, icon: Icon }) => (
          <RailItem
            key={target}
            label={label}
            active={view === target}
            onClick={() => go(target)}
            className="h-8 text-muted-foreground aria-[current]:text-foreground"
          >
            <Icon className="size-4" />
          </RailItem>
        ))}
      </nav>
    </div>
  )
}

function RailBot({ bot, active }: { bot: Bot; active: boolean }) {
  const conversations = useStore((s) => s.conversations)
  const mood = useMood(bot.id)
  return (
    <RailItem
      label={bot.name}
      active={active}
      onClick={() => void openBot(bot, conversations)}
    >
      <BotFace
        seed={bot.slug}
        color={bot.color}
        shape={bot.shape}
        mood={mood}
      />
      <RailStatus
        conversations={conversations.filter(
          (c) => c.kind === "dm" && c.bot_ids[0] === bot.id
        )}
      />
    </RailItem>
  )
}

function RailItem(props: {
  label: string
  active: boolean
  onClick: () => void
  className?: string
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            aria-current={props.active ? "page" : undefined}
            onClick={props.onClick}
            className={cn(
              row,
              "size-11 shrink-0 justify-center p-0",
              props.className
            )}
          />
        }
      >
        {props.active && <Active />}
        {props.children}
      </TooltipTrigger>
      <TooltipContent side="right">{props.label}</TooltipContent>
    </Tooltip>
  )
}

function RailStatus({ conversations }: { conversations: Conversation[] }) {
  return (
    <span className="absolute top-0 right-0 empty:hidden">
      <Status conversations={conversations} />
    </span>
  )
}

export function Sidebar({ onCollapse }: { onCollapse?: () => void }) {
  const { view, id } = useRoute()
  const bots = useStore((s) => s.bots)
  const conversations = useStore((s) => s.conversations)
  const [adding, setAdding] = useState<"bot" | "group" | null>(null)
  const open = view === "c" ? conversations.find((c) => c.id === id) : undefined
  const groups = conversations.filter((c) => c.kind === "group")

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between pr-2 pl-4">
        <a
          href="#/"
          className="bot-host rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
        >
          <Wordmark />
        </a>
        {onCollapse && (
          <Collapse label="Collapse sidebar" onClick={onCollapse} />
        )}
      </div>
      <nav
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
        aria-label="Bots and chats"
      >
        <Heading
          label="Bots"
          action="New bot"
          onAction={() => setAdding("bot")}
        />
        {bots.map((bot) => (
          <BotRow
            key={bot.id}
            bot={bot}
            active={open?.kind === "dm" && open.bot_ids[0] === bot.id}
            openId={id}
          />
        ))}
        {!bots.length && (
          <p className="px-2 py-1 text-sm text-muted-foreground">None yet.</p>
        )}

        {bots.length > 1 && (
          <>
            <Heading
              label="Groups"
              action="New group"
              onAction={() => setAdding("group")}
              className="mt-4"
            />
            {groups.map((c) => (
              <GroupRow key={c.id} chat={c} active={c.id === id} />
            ))}
          </>
        )}
      </nav>
      <nav className="shrink-0 p-2" aria-label="Workspace">
        {LINKS.map(({ view: target, label, icon: Icon }) => (
          <a
            key={target}
            href={`#/${target}`}
            aria-current={view === target ? "page" : undefined}
            className={cn(
              row,
              "text-muted-foreground",
              view === target && "text-foreground"
            )}
          >
            {view === target && <Active />}
            <Icon className="size-4" />
            <span className="flex-1">{label}</span>
          </a>
        ))}
      </nav>
      <BotDialog
        open={adding === "bot"}
        onOpenChange={(o) => setAdding(o ? "bot" : null)}
      />
      <GroupDialog
        open={adding === "group"}
        onOpenChange={(o) => setAdding(o ? "group" : null)}
      />
    </div>
  )
}

function Heading(props: {
  label: string
  action: string
  onAction: () => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between py-1 pl-2 text-xs text-muted-foreground",
        props.className
      )}
    >
      {props.label}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={props.onAction}
              aria-label={props.action}
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipContent>{props.action}</TooltipContent>
      </Tooltip>
    </div>
  )
}

function BotRow({
  bot,
  active,
  openId,
}: {
  bot: Bot
  active: boolean
  openId: string
}) {
  const conversations = useStore((s) => s.conversations)
  const mood = useMood(bot.id)
  const [all, setAll] = useState(false)
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null)
  const chats = conversations.filter(
    (c) => c.kind === "dm" && c.bot_ids[0] === bot.id
  )
  const main = chats.find((c) => c.main)
  const side = chats.filter((c) => !c.main)
  const hint =
    mood === "waiting"
      ? "Needs you"
      : mood === "working"
        ? "Working…"
        : bot.role || "Ready"
  return (
    <div>
      <div className="relative">
        <button
          type="button"
          className={cn(row, "pr-10")}
          onClick={() => void openBot(bot, conversations)}
        >
          {active && <Active />}
          <BotFace
            seed={bot.slug}
            color={bot.color}
            shape={bot.shape}
            mood={mood}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate leading-tight font-medium">
              {bot.name}
            </span>
            <span
              className={cn(
                "block truncate text-xs text-muted-foreground",
                mood === "waiting" && "text-attention"
              )}
            >
              {hint}
            </span>
          </span>
          <Status conversations={chats} />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground"
                aria-label={`Options for ${bot.name}`}
              />
            }
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuItem onClick={() => setDialog("edit")}>
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setDialog("delete")}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <BotDialog
        bot={bot}
        open={dialog === "edit"}
        onOpenChange={(o) => setDialog(o ? "edit" : null)}
      />
      <DeleteBot
        bot={bot}
        open={dialog === "delete"}
        onOpenChange={(o) => setDialog(o ? "delete" : null)}
      />
      {active && chats.length > 0 && (
        <div className="mt-1 mb-2 ml-6 animate-in border-l-2 border-sidebar-accent pl-2 duration-200 fade-in slide-in-from-top-1">
          {main && side.length > 0 && (
            <ChatRow chat={main} active={main.id === openId} />
          )}
          {(all ? side : side.slice(0, 5)).map((c) => (
            <ChatRow key={c.id} chat={c} active={c.id === openId} />
          ))}
          {side.length > 5 && (
            <button
              type="button"
              className="w-full rounded-lg px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setAll(!all)}
            >
              {all ? "Show fewer" : `Show all ${side.length}`}
            </button>
          )}
          <button
            type="button"
            className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => void startChat([bot.id])}
          >
            <PlusIcon className="size-3" /> New side chat
          </button>
        </div>
      )}
    </div>
  )
}

function ChatRow({ chat, active }: { chat: Conversation; active: boolean }) {
  const [deleting, setDeleting] = useState(false)
  return (
    <div className="group/chat flex items-center rounded-lg hover:bg-sidebar-accent/50">
      <a
        href={`#/c/${chat.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 pl-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40",
          active && "font-medium text-foreground"
        )}
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        <span className="shrink-0 tabular-nums opacity-70">
          {ago(chat.updated)}
        </span>
      </a>
      <DeleteButton title={chat.title} onClick={() => setDeleting(true)} />
      <DeleteChat chat={chat} open={deleting} onOpenChange={setDeleting} />
    </div>
  )
}

function GroupRow({ chat, active }: { chat: Conversation; active: boolean }) {
  const bots = useStore((s) => s.bots)
  const [deleting, setDeleting] = useState(false)
  const members = chat.bot_ids
    .map((id) => bots.find((b) => b.id === id))
    .filter((b): b is Bot => !!b)
  return (
    <div className="group/chat relative">
      <a
        href={`#/c/${chat.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(row, "pr-10")}
      >
        {active && <Active />}
        {members.length ? (
          <span className="flex shrink-0 -space-x-3">
            {members.slice(0, 3).map((b) => (
              <BotFace
                key={b.id}
                seed={b.slug}
                color={b.color}
                shape={b.shape}
                className="size-6"
              />
            ))}
          </span>
        ) : (
          <UsersIcon className="size-4 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">
          {chat.title}
        </span>
        <Status conversations={[chat]} />
      </a>
      <span className="absolute top-1/2 right-2 -translate-y-1/2">
        <DeleteButton title={chat.title} onClick={() => setDeleting(true)} />
      </span>
      <DeleteChat chat={chat} open={deleting} onOpenChange={setDeleting} />
    </div>
  )
}

/** Appears with the pointer or focus; always there on touch screens, which have neither. */
function DeleteButton(props: { title: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="text-muted-foreground group-hover/chat:opacity-100 hover:text-destructive focus-visible:opacity-100 pointer-fine:opacity-0"
      aria-label={`Delete chat ${props.title}`}
      onClick={props.onClick}
    >
      <Trash2Icon />
    </Button>
  )
}

function Status({ conversations }: { conversations: Conversation[] }) {
  const waiting = useStore(
    (s) =>
      s.approvals.filter((a) =>
        conversations.some((c) => c.id === a.conversation_id)
      ).length
  )
  if (waiting)
    return (
      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-attention px-1.5 text-xs font-medium text-white tabular-nums dark:text-black">
        {waiting}
        <span className="sr-only"> waiting for approval</span>
      </span>
    )
  if (conversations.some((c) => c.updated > c.read_at + 1))
    return (
      <span className="size-2 rounded-full bg-foreground">
        <span className="sr-only">Unread</span>
      </span>
    )
  return null
}
