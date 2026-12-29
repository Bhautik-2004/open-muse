"use client"

import {
  ArrowDownIcon,
  FolderIcon,
  MonitorIcon,
  MoreHorizontalIcon,
  UserRoundIcon,
} from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { BotDialog } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { Approvals } from "@/components/chat/approval-card"
import { Composer } from "@/components/chat/composer"
import { MessageView } from "@/components/chat/message"
import { FileView } from "@/components/panel/file-view"
import { Panel, type PanelTab } from "@/components/panel/panel"
import { DeleteChat } from "@/components/delete-chat"
import { startChat } from "@/components/sidebar"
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
import { api, attempt } from "@/lib/api"
import { OpenFile } from "@/lib/files"
import { AUTONOMY } from "@/lib/format"
import { useMood, useStore } from "@/lib/store"
import type { Bot } from "@/lib/types"
import { cn } from "@/lib/utils"

const TABS = [
  { tab: "computer", label: "Computer", icon: MonitorIcon },
  { tab: "files", label: "Files", icon: FolderIcon },
  { tab: "about", label: "Memory and rules", icon: UserRoundIcon },
] as const

export function Chat({ id, menu }: { id: string; menu: React.ReactNode }) {
  const conversation = useStore((s) => s.conversations.find((c) => c.id === id))
  const allBots = useStore((s) => s.bots)
  const messages = useStore((s) => s.messages[id])
  const loadMessages = useStore((s) => s.loadMessages)
  const allApprovals = useStore((s) => s.approvals)
  const running = useStore((s) => s.running.includes(id))
  const held = useStore((s) => s.control)
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [file, setFile] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const lastTop = useRef(0)
  const [away, setAway] = useState(false)

  useEffect(() => {
    void loadMessages(id)
  }, [id, loadMessages])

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

  // Follow new content unless the user has scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [messages, approvals.length])

  if (!conversation)
    return (
      <div className="flex h-14 items-center gap-2 px-3 text-sm text-muted-foreground">
        {menu} This chat no longer exists.
      </div>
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
  }

  return (
    <OpenFile value={setFile}>
      {/* On small screens the panel covers the chat, which keeps its scroll position underneath. */}
      <div className="relative flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            (panel || file) && "max-lg:invisible"
          )}
        >
          <header className="flex h-16 shrink-0 items-center gap-2 px-3 md:px-4">
            {menu}
            <div className="flex -space-x-2">
              {bots.map((b) => (
                <HeaderFace key={b.id} bot={b} conversation={id} />
              ))}
            </div>
            <div className="ml-1 min-w-0 flex-1">
              <h1 className="truncate text-lg leading-tight font-semibold">
                {group ? conversation.title : lead?.name}
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                {group
                  ? bots.map((b) => b.name).join(", ")
                  : [
                      !conversation.main && `Side chat: ${conversation.title}`,
                      lead?.role,
                      lead && AUTONOMY[lead.autonomy].label,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
              </p>
            </div>
            {TABS.map(({ tab, label, icon: Icon }) => (
              <Tooltip key={tab}>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={label}
                      aria-pressed={!file && panel === tab}
                      className={cn(!file && panel === tab && "bg-muted")}
                      onClick={() => show(!file && panel === tab ? null : tab)}
                    />
                  }
                >
                  <Icon />
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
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
            className="min-h-0 flex-1 overflow-y-auto"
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
            <div className="mx-auto max-w-3xl px-4 py-6">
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
                <div className="pt-[14vh]">
                  <h2 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
                    {group
                      ? `What should ${conversation.title} work on?`
                      : `What can ${lead.name} do for you?`}
                  </h2>
                  <p className="mt-3 max-w-lg text-muted-foreground">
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
                  group={group}
                  after={messages[i - 1]}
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
                "absolute bottom-3 left-1/2 -translate-x-1/2 bg-popover shadow-md transition-[opacity,translate,scale] duration-200 hover:bg-muted dark:bg-popover dark:hover:bg-muted",
                !away && "translate-y-2 scale-90 opacity-0"
              )}
            >
              <ArrowDownIcon />
            </Button>
          </div>

          <div className="mx-auto w-full max-w-3xl shrink-0 space-y-2 px-3 pb-3 md:px-4 md:pb-4">
            <Approvals
              approvals={approvals}
              bots={bots}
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
            <Composer
              id={id}
              bots={bots}
              running={running}
              group={group}
              message={messages?.findLast((m) => m.status === "running")}
            />
          </div>
        </div>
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
              onTab={setPanel}
              onClose={() => setPanel(null)}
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
    <BotFace seed={bot.slug} color={bot.color} shape={bot.shape} mood={mood} />
  )
}
