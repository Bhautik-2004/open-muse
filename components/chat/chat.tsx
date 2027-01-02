"use client"

import {
  ArrowDownIcon,
  FolderIcon,
  MonitorIcon,
  MoreHorizontalIcon,
} from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { BotDialog } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { Approvals } from "@/components/chat/approval-card"
import { Composer } from "@/components/chat/composer"
import { MessageView } from "@/components/chat/message"
import { FileView } from "@/components/panel/file-view"
import { Panel, type PanelTab } from "@/components/panel/panel"
import { DeleteChat } from "@/components/delete-chat"
import { GroupDialog } from "@/components/group-dialog"
import { RenameChat } from "@/components/rename-chat"
import { startChat } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
import { Surface } from "@/components/view-header"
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
import { api, attempt } from "@/lib/api"
import { OpenFile } from "@/lib/files"
import { useMood, useStore } from "@/lib/store"
import type { Bot } from "@/lib/types"
import { cn } from "@/lib/utils"

const TABS = [
  { tab: "computer", label: "Computer", icon: MonitorIcon },
  { tab: "files", label: "Files", icon: FolderIcon },
] as const

/** On a wide screen the profile stays beside every chat until it is closed. */
const wide = () => window.matchMedia("(min-width: 80rem)").matches

export function Chat({
  id,
  at,
  menu,
}: {
  id: string
  /** The message to open it at, when it was found by searching. */
  at?: string
  menu: React.ReactNode
}) {
  const conversation = useStore((s) => s.conversations.find((c) => c.id === id))
  const allBots = useStore((s) => s.bots)
  const messages = useStore((s) => s.messages[id])
  const loadMessages = useStore((s) => s.loadMessages)
  const allApprovals = useStore((s) => s.approvals)
  const running = useStore((s) => s.running.includes(id))
  const held = useStore((s) => s.control)
  const [panel, setPanel] = useState<PanelTab | null>(() =>
    wide() && localStorage.getItem("profile") !== "closed" ? "about" : null
  )
  /** Opened by the user just now, not already there when the chat was. */
  const [moved, setMoved] = useState(false)
  const [file, setFile] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [renaming, setRenaming] = useState(false)

  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const lastTop = useRef(0)
  const [away, setAway] = useState(false)

  useEffect(() => {
    void loadMessages(id)
  }, [id, loadMessages])

  // Narrower, the profile would cover the chat, which nobody asked for by resizing.
  useEffect(() => {
    const query = window.matchMedia("(min-width: 80rem)")
    const change = () =>
      !query.matches && setPanel((p) => (p === "about" ? null : p))
    query.addEventListener("change", change)
    return () => query.removeEventListener("change", change)
  }, [])

  const approvals = allApprovals.filter((a) => a.conversation_id === id)

  const earlier = useStore((s) => s.earlier[id])
  const loadEarlier = useStore((s) => s.loadEarlier)
  async function showEarlier() {
    const el = scroller.current
    const below = el ? el.scrollHeight - el.scrollTop : 0
    pinned.current = false
    await loadEarlier(id)
    // Stay on the message you were reading, now that there is more above it.
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - below
    })
  }

  // Go to the message that was searched for, which may be far back.
  const shown = useRef<string>(undefined)
  const found = !!at && !!messages?.some((m) => m.id === at)
  const first = messages?.[0]?.id
  useLayoutEffect(() => {
    if (!at || shown.current === at || !first) return
    pinned.current = false
    if (!found) {
      if (earlier) void loadEarlier(id)
      return
    }
    shown.current = at
    const target = document.getElementById(`m-${at}`)
    target?.scrollIntoView({ block: "center" })
    target?.animate(
      [
        { backgroundColor: "var(--accent)" },
        { backgroundColor: "transparent" },
      ],
      { duration: 2500, easing: "ease-out" }
    )
  }, [at, found, first, earlier, id, loadEarlier])

  // Follow new content unless the user has scrolled up to read.
  const follow = useCallback(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [])
  useLayoutEffect(follow, [follow, messages, approvals.length])

  if (!conversation)
    return (
      <Surface>
        <p className="flex h-14 items-center gap-2 px-3 text-sm text-muted-foreground">
          {menu} This chat no longer exists.
        </p>
      </Surface>
    )

  const bots = conversation.bot_ids
    .map((b) => allBots.find((o) => o.id === b))
    .filter((b): b is Bot => !!b)
  const group = conversation.kind === "group"
  const lead = bots[0]

  function toLatest() {
    const el = scroller.current
    if (!el) return
    pinned.current = true
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollTo({
      top: el.scrollHeight,
      behavior: still ? "instant" : "smooth",
    })
  }

  function show(tab: PanelTab | null) {
    setPanel(tab)
    setFile(null)
    setMoved(true)
    if (wide() && (tab === "about" || (!tab && panel === "about")))
      localStorage.setItem("profile", tab ? "open" : "closed")
  }

  return (
    <OpenFile value={setFile}>
      {/* On small screens the panel covers the chat, which keeps its scroll position underneath. */}
      <div className="relative flex min-h-0 flex-1 gap-4">
        <Surface
          className={cn("@container", (panel || file) && "max-xl:invisible")}
        >
          <header className="flex h-14 shrink-0 items-center gap-1 px-3">
            {menu}
            <button
              type="button"
              onClick={() => show(!file && panel === "about" ? null : "about")}
              aria-expanded={!file && panel === "about"}
              className="flex h-8 min-w-0 items-center gap-2 rounded-full bg-card/70 pr-3 pl-2 text-[13px] font-medium text-muted-foreground shadow-float transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex shrink-0 -space-x-1.5">
                {bots.slice(0, 3).map((b) => (
                  <HeaderFace key={b.id} bot={b} conversation={id} />
                ))}
              </span>
              <h1 className="min-w-0 truncate">
                {group || !conversation.main
                  ? conversation.title
                  : (lead?.name ?? conversation.title)}
              </h1>
              <span className="sr-only">: profile, memory and rules</span>
            </button>
            <span className="flex-1" />
            {TABS.map(({ tab, label, icon: Icon }) => (
              <Tooltip key={tab}>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={label}
                      aria-pressed={!file && panel === tab}
                      className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
                      onClick={() => show(!file && panel === tab ? null : tab)}
                    />
                  }
                >
                  <Icon />
                </TooltipTrigger>
                <TooltipContent side="bottom">{label}</TooltipContent>
              </Tooltip>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon" aria-label="More" />
                }
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {!conversation.main && (
                  <DropdownMenuItem onClick={() => setRenaming(true)}>
                    {group ? "Edit group" : "Rename chat"}
                  </DropdownMenuItem>
                )}
                {!group && (
                  <DropdownMenuItem onClick={() => setEditing(true)}>
                    Edit {lead?.name}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={() =>
                    void startChat(
                      conversation.bot_ids,
                      group ? conversation.title : ""
                    )
                  }
                >
                  {group ? "New chat" : "New side chat"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDeleting(true)}
                >
                  Delete chat
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>

          <div
            ref={scroller}
            className="min-h-0 flex-1 overflow-y-auto mask-[linear-gradient(to_bottom,transparent,black_12px)]"
            onScroll={(e) => {
              const el = e.currentTarget
              const far = el.scrollHeight - el.scrollTop - el.clientHeight >= 80
              // Only scrolling up lets go, so new text can't interrupt the way down.
              if (!far) pinned.current = true
              else if (el.scrollTop < lastTop.current) pinned.current = false
              lastTop.current = el.scrollTop
              setAway(far)
            }}
          >
            <div className="mx-auto max-w-196 px-3 pt-4 pb-6">
              {earlier && (
                <div className="mb-6 text-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => void showEarlier()}
                  >
                    Show earlier messages
                  </Button>
                </div>
              )}
              {messages?.length === 0 && lead && (
                <div className="flex flex-col items-center pt-[16vh] text-center">
                  <span className="mb-5 flex -space-x-4">
                    {bots.slice(0, 3).map((b) => (
                      <BotFace
                        key={b.id}
                        seed={b.slug}
                        color={b.color}
                        shape={b.shape}
                        gaze
                        className="size-20"
                      />
                    ))}
                  </span>
                  <h2 className="text-xl font-semibold tracking-tight text-balance">
                    {group
                      ? `What should ${conversation.title} work on?`
                      : `What can ${lead.name} do for you?`}
                  </h2>
                  <p className="mt-1.5 max-w-sm text-sm text-balance text-muted-foreground">
                    {group
                      ? `${lead.name} answers unless you @mention someone else. Bots can hand work to each other.`
                      : `For something separate from your main chat. ${lead.name} still knows what it remembers about you.`}
                  </p>
                </div>
              )}
              {messages?.map((m, i) => (
                <MessageView
                  key={m.id}
                  message={m}
                  bot={allBots.find((b) => b.id === m.bot_id)}
                  last={
                    messages[i + 1]?.role !== "bot" ||
                    messages[i + 1].bot_id !== m.bot_id
                  }
                  after={messages[i - 1]}
                  later={messages.length - 1 - i}
                  onGrow={follow}
                />
              ))}
            </div>
          </div>

          <div className="relative z-10 h-0 shrink-0">
            <Button
              variant="outline"
              size="icon"
              aria-label="Scroll to latest"
              inert={!away}
              onClick={toLatest}
              className={cn(
                "absolute bottom-3 left-1/2 -translate-x-1/2 shadow-float transition-[opacity,translate,scale] duration-200",
                !away && "translate-y-2 scale-90 opacity-0"
              )}
            >
              <ArrowDownIcon />
            </Button>
          </div>

          <div className="mx-auto w-full max-w-196 shrink-0 space-y-2 px-1 pb-1 @min-[52rem]:pb-3">
            <Approvals
              approvals={approvals}
              message={messages?.findLast((m) => m.status === "running")}
              onTakeover={() => show("computer")}
            />
            {held &&
              running &&
              !approvals.some((a) => a.kind === "takeover") && (
                <p className="flex items-center gap-3 px-2 text-sm text-muted-foreground">
                  <span className="flex-1">
                    You have control of the computer, so bots wait before using
                    the browser.
                  </span>
                  <Button
                    variant="outline"
                    onClick={() =>
                      attempt(api("/computer/control", "POST", { held: false }))
                    }
                  >
                    Give back control
                  </Button>
                </p>
              )}
            <Composer id={id} bots={bots} running={running} group={group} />
          </div>
        </Surface>
        {file ? (
          <FileView
            key={file}
            path={file}
            version={running}
            onBack={panel ? () => setFile(null) : undefined}
            onClose={() => show(null)}
          />
        ) : (
          panel && (
            <Panel
              tab={panel}
              moved={moved}
              onTab={show}
              onClose={() => show(null)}
              bots={bots}
              approvals={approvals}
              onEdit={() => setEditing(true)}
            />
          )
        )}
        {lead && (
          <>
            <DeleteChat
              chat={conversation}
              open={deleting}
              onOpenChange={setDeleting}
            />
            {group ? (
              <GroupDialog
                group={conversation}
                open={renaming}
                onOpenChange={setRenaming}
              />
            ) : (
              <RenameChat
                chat={conversation}
                open={renaming}
                onOpenChange={setRenaming}
              />
            )}
            <BotDialog bot={lead} open={editing} onOpenChange={setEditing} />
          </>
        )}
      </div>
    </OpenFile>
  )
}

function HeaderFace({ bot, conversation }: { bot: Bot; conversation: string }) {
  const mood = useMood(bot.id, conversation)
  return (
    <BotFace
      seed={bot.slug}
      color={bot.color}
      shape={bot.shape}
      mood={mood}
      className="size-5"
      style={{ viewTransitionName: `bot-${bot.id}` } as React.CSSProperties}
    />
  )
}
