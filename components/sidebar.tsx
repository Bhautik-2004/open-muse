"use client"

import {
  CalendarClockIcon,
  HistoryIcon,
  HouseIcon,
  MoreHorizontalIcon,
  PanelLeftIcon,
  PlugIcon,
  PlusIcon,
  ScrollTextIcon,
  SearchIcon,
  SettingsIcon,
  TargetIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { useTheme } from "next-themes"
import { useEffect, useRef, useState } from "react"

import { BotDialog, DeleteBot } from "@/components/bot-dialog"
import { BotFace, MUSE } from "@/components/bot-face"
import { DeleteChat } from "@/components/delete-chat"
import { GroupDialog } from "@/components/group-dialog"
import { RenameChat } from "@/components/rename-chat"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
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
import type { Bot, Conversation, Message } from "@/lib/types"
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
  "bot-host relative isolate flex w-full items-center rounded-xl px-2 text-left text-sm outline-none transition-colors duration-150 hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
const pill =
  "flex h-9 flex-1 items-center justify-center rounded-full bg-sidebar-accent text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4.5"

/** Shared between rows, so it slides from the old one to the new. */
function Active() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 -z-10 rounded-xl bg-sidebar-accent"
      style={{ viewTransitionName: "nav-active" }}
    />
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
        className="bot-host mt-3.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <BotFace seed="muse" color="mono" gaze style={MUSE} />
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
  /** What to look for, or null while the search is closed. */
  const [query, setQuery] = useState<string | null>(null)
  const open = view === "c" ? conversations.find((c) => c.id === id) : undefined
  const groups = conversations.filter((c) => c.kind === "group")
  const term = query?.trim().toLowerCase() ?? ""

  return (
    <div className="flex h-full flex-col">
      <Toolbar query={query} onQuery={setQuery} home={!view} />
      {term ? (
        <Results term={term} openId={id} />
      ) : (
        <nav
          className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pt-1 pb-2"
          aria-label="Bots and chats"
        >
          {bots.map((bot) => (
            <BotRow
              key={bot.id}
              bot={bot}
              active={open?.kind === "dm" && open.bot_ids[0] === bot.id}
              openId={id}
            />
          ))}
          {!bots.length && (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              Your bots will be listed here.
            </p>
          )}
          {groups.map((c) => (
            <GroupRow key={c.id} chat={c} active={c.id === id} />
          ))}
        </nav>
      )}
      <nav className="shrink-0 px-2 pt-2" aria-label="Workspace">
        {LINKS.map(({ view: target, label, icon: Icon }) => (
          <a
            key={target}
            href={`#/${target}`}
            aria-current={view === target ? "page" : undefined}
            className={cn(
              row,
              "h-9 gap-3 font-medium text-muted-foreground hover:text-foreground [@media(max-height:50rem)]:h-7.5",
              view === target && "text-foreground"
            )}
          >
            {view === target && <Active />}
            <Icon className="size-4.5" />
            <span className="flex-1">{label}</span>
          </a>
        ))}
      </nav>
      <Workspace onCollapse={onCollapse} />
    </div>
  )
}

function Toolbar(props: {
  query: string | null
  onQuery: (query: string | null) => void
  home: boolean
}) {
  const { query, onQuery } = props
  const many = useStore((s) => s.bots.length > 1)
  const [adding, setAdding] = useState<"bot" | "group" | null>(null)
  const search = useRef<HTMLButtonElement>(null)

  function close() {
    onQuery(null)
    // The button only exists again after this render.
    requestAnimationFrame(() => search.current?.focus())
  }

  return (
    <div className="flex shrink-0 gap-2 p-2">
      {query === null ? (
        <>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  ref={search}
                  type="button"
                  className={pill}
                  aria-label="Search"
                  onClick={() => onQuery("")}
                />
              }
            >
              <SearchIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">Search</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <a
                  href="#/"
                  className={cn(pill, props.home && "text-foreground")}
                  aria-label="Home"
                  aria-current={props.home ? "page" : undefined}
                />
              }
            >
              <HouseIcon />
            </TooltipTrigger>
            <TooltipContent side="bottom">Home</TooltipContent>
          </Tooltip>
        </>
      ) : (
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-sidebar-accent pr-2 pl-3 focus-within:ring-2 focus-within:ring-ring">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return
              // Inside the phone menu, Escape would close that as well.
              e.stopPropagation()
              close()
            }}
            placeholder="Search"
            aria-label="Search bots and chats"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          <button
            type="button"
            aria-label="Close search"
            onClick={close}
            className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground/10 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <XIcon className="size-3" />
          </button>
        </div>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              className={cn(
                "h-9 rounded-full px-0",
                query === null ? "flex-1" : "w-9"
              )}
              aria-label="New bot or group"
            />
          }
        >
          <PlusIcon className="size-4.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => setAdding("bot")}>
            <PlusIcon /> New bot
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!many} onClick={() => setAdding("group")}>
            <UsersIcon /> New group
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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

/** Bots by name or job, and chats by title. */
function Results({ term, openId }: { term: string; openId: string }) {
  const bots = useStore((s) => s.bots)
  const conversations = useStore((s) => s.conversations)
  const open = conversations.find((c) => c.id === openId)
  const has = (text: string) => text.toLowerCase().includes(term)
  const people = bots.filter((b) => has(b.name) || has(b.role))
  const groups = conversations.filter((c) => c.kind === "group" && has(c.title))
  const side = conversations.filter(
    (c) => c.kind === "dm" && !c.main && has(c.title)
  )
  const said = useSaid(term)
  return (
    <nav
      className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pt-1 pb-2"
      aria-label="Search results"
    >
      {people.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          active={open?.kind === "dm" && open.bot_ids[0] === bot.id}
          openId={openId}
          flat
        />
      ))}
      {groups.map((c) => (
        <GroupRow key={c.id} chat={c} active={c.id === openId} />
      ))}
      {side.map((c) => (
        <ChatRow key={c.id} chat={c} active={c.id === openId} />
      ))}
      <p
        role="status"
        className="px-2 py-3 text-sm text-muted-foreground empty:hidden"
      >
        {!people.length &&
          !groups.length &&
          !side.length &&
          (!said ? "Searching messages…" : !said.length && "Nothing found.")}
      </p>
      {!!said?.length && (
        <section aria-labelledby="said">
          <h2
            id="said"
            className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground"
          >
            In messages
          </h2>
          {said.map((hit) => (
            <HitRow key={hit.id} hit={hit} term={term} />
          ))}
        </section>
      )}
    </nav>
  )
}

type Hit = Pick<Message, "id" | "conversation_id" | "role" | "bot_id"> & {
  text: string
  created: number
}

/** Messages with these words, once you stop typing. Undefined while looking. */
function useSaid(term: string): Hit[] | undefined {
  const [found, setFound] = useState<{ term: string; hits: Hit[] }>()
  const short = term.length < 2
  useEffect(() => {
    if (short) return
    let gone = false
    const timer = setTimeout(async () => {
      const hits = await attempt(
        api<Hit[]>(`/search?q=${encodeURIComponent(term)}`)
      )
      if (!gone) setFound({ term, hits: hits ?? [] })
    }, 200)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [term, short])
  if (short) return []
  // While more is typed, what was found before stays on screen.
  return found && term.startsWith(found.term) && found.hits.length
    ? found.hits
    : found?.term === term
      ? found.hits
      : undefined
}

function HitRow({ hit, term }: { hit: Hit; term: string }) {
  const chat = useStore((s) =>
    s.conversations.find((c) => c.id === hit.conversation_id)
  )
  const bot = useStore((s) =>
    s.bots.find((b) => b.id === (hit.bot_id ?? chat?.bot_ids[0]))
  )
  if (!chat) return null
  const where = chat.main ? bot?.name : chat.title
  const who = hit.role === "user" ? "You" : (bot?.name ?? "Removed bot")
  const at = hit.text.toLowerCase().indexOf(term)
  return (
    <a
      href={`#/c/${chat.id}/${hit.id}`}
      className="block rounded-xl px-2 py-1.5 text-[13px] leading-4.5 outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="flex gap-2 text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {who === where ? who : `${who} in ${where}`}
        </span>
        <span className="shrink-0 text-xs tabular-nums">
          {ago(hit.created)}
        </span>
      </span>
      <span className="line-clamp-2 wrap-anywhere">
        {at < 0 ? (
          hit.text
        ) : (
          <>
            {hit.text.slice(0, at)}
            <mark className="rounded-xs bg-primary/20 text-inherit">
              {hit.text.slice(at, at + term.length)}
            </mark>
            {hit.text.slice(at + term.length)}
          </>
        )}
      </span>
    </a>
  )
}

/** Where this is, how everyone is doing, and what applies to the whole app. */
function Workspace({ onCollapse }: { onCollapse?: () => void }) {
  const { theme, setTheme } = useTheme()
  const bots = useStore((s) => s.bots.length)
  const busy = useStore((s) => s.running.length)
  const waiting = useStore((s) => s.approvals.length)
  return (
    <div className="m-2 flex h-14 shrink-0 items-center rounded-xl bg-sidebar-accent pr-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="bot-host flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-xl pl-2.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          <BotFace seed="muse" color="mono" style={MUSE} />
          <span className="min-w-0">
            <span className="block truncate font-medium">Open Muse</span>
            <span
              className={cn(
                "block truncate text-muted-foreground",
                waiting > 0 && "text-attention"
              )}
            >
              {waiting
                ? `${waiting} ${waiting === 1 ? "needs" : "need"} you`
                : busy
                  ? `${busy} working`
                  : `${bots} ${bots === 1 ? "bot" : "bots"}`}
            </span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" sideOffset={8} className="w-48">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Appearance</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
              <DropdownMenuRadioItem value="system">
                Like this device
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={async () => {
              await attempt(api("/auth/logout", "POST"))
              window.location.reload()
            }}
          >
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {onCollapse && <Collapse label="Collapse sidebar" onClick={onCollapse} />}
    </div>
  )
}

/** Room for a row's button, made only when that button shows. Touch screens always show it. */
const makeRoom =
  "group-hover/row:pr-10 group-has-data-popup-open/row:pr-10 group-has-focus-visible/row:pr-10 pointer-coarse:pr-10"
const reveal =
  "absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-fine:opacity-0"

function BotRow({
  bot,
  active,
  openId,
  flat,
}: {
  bot: Bot
  active: boolean
  openId: string
  /** Without the list of its chats. */
  flat?: boolean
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
      <div className="group/row relative">
        <button
          type="button"
          aria-current={active ? "true" : undefined}
          className={cn(row, "h-13.5 gap-3", makeRoom)}
          onClick={() => void openBot(bot, conversations)}
        >
          {active && <Active />}
          <BotFace
            seed={bot.slug}
            color={bot.color}
            shape={bot.shape}
            mood={mood}
            className="mx-0.5"
          />
          <span className="min-w-0 flex-1 leading-5">
            <span className="block truncate font-medium">{bot.name}</span>
            <span
              className={cn(
                "block truncate text-muted-foreground",
                mood === "waiting" && "text-attention",
                mood === "working" && "text-working"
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
                className={reveal}
                aria-label={`Options for ${bot.name}`}
              />
            }
          >
            <MoreHorizontalIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={() => void startChat([bot.id])}>
              New side chat
            </DropdownMenuItem>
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
      {active && !flat && side.length > 0 && (
        <div className="mt-1 mb-2 ml-13 animate-in duration-200 fade-in slide-in-from-top-1">
          {main && <ChatRow chat={main} active={main.id === openId} />}
          {(all ? side : side.slice(0, 5)).map((c) => (
            <ChatRow key={c.id} chat={c} active={c.id === openId} />
          ))}
          {side.length > 5 && (
            <button
              type="button"
              className="w-full rounded-lg px-2 py-1 text-left text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setAll(!all)}
            >
              {all ? "Show fewer" : `Show all ${side.length}`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ChatRow({ chat, active }: { chat: Conversation; active: boolean }) {
  return (
    <div className="group/row relative rounded-lg hover:bg-sidebar-accent/60">
      <a
        href={`#/c/${chat.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          makeRoom,
          active && "font-medium text-foreground"
        )}
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        <span className="shrink-0 text-xs tabular-nums">
          {ago(chat.updated)}
        </span>
      </a>
      <ChatMenu chat={chat} />
    </div>
  )
}

function GroupRow({ chat, active }: { chat: Conversation; active: boolean }) {
  const bots = useStore((s) => s.bots)
  const members = chat.bot_ids
    .map((id) => bots.find((b) => b.id === id))
    .filter((b): b is Bot => !!b)
  return (
    <div className="group/row relative">
      <a
        href={`#/c/${chat.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(row, "h-13.5 gap-3", makeRoom)}
      >
        {active && <Active />}
        {members.length ? (
          <span className="mx-0.5 flex w-8 shrink-0 -space-x-3.5">
            {members.slice(0, 2).map((b) => (
              <BotFace
                key={b.id}
                seed={b.slug}
                color={b.color}
                shape={b.shape}
                className="size-5.5"
              />
            ))}
          </span>
        ) : (
          <UsersIcon className="mx-2.5 size-4 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 leading-5">
          <span className="block truncate font-medium">{chat.title}</span>
          <span className="block truncate text-muted-foreground">
            {members.map((b) => b.name).join(", ") || "Everyone left"}
          </span>
        </span>
        <Status conversations={[chat]} />
      </a>
      <ChatMenu chat={chat} />
    </div>
  )
}

function ChatMenu({ chat }: { chat: Conversation }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null)
  const edit = {
    open: dialog === "edit",
    onOpenChange: (o: boolean) => setDialog(o ? "edit" : null),
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className={reveal}
              aria-label={`Options for ${chat.title}`}
            />
          }
        >
          <MoreHorizontalIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          {!chat.main && (
            <DropdownMenuItem onClick={() => setDialog("edit")}>
              {chat.kind === "group" ? "Edit group" : "Rename"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setDialog("delete")}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {chat.kind === "group" ? (
        <GroupDialog group={chat} {...edit} />
      ) : (
        <RenameChat chat={chat} {...edit} />
      )}
      <DeleteChat
        chat={chat}
        open={dialog === "delete"}
        onOpenChange={(o) => setDialog(o ? "delete" : null)}
      />
    </>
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
      <span className="size-2 rounded-full bg-primary">
        <span className="sr-only">Unread</span>
      </span>
    )
  return null
}
