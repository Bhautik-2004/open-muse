"use client"

import {
  ArrowUpIcon,
  ChevronDownIcon,
  LoaderIcon,
  PlusIcon,
  ShieldCheckIcon,
  SquareIcon,
  XIcon,
} from "lucide-react"
import { useRef, useState } from "react"

import { BotDialog } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { api, attempt } from "@/lib/api"
import { autonomyLevels, effectiveAutonomy, updateBot } from "@/lib/bots"
import { AUTONOMY, ENGINE_NAMES } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Autonomy, Bot, Uploaded } from "@/lib/types"
import { cn } from "@/lib/utils"

export async function uploadFile(
  file: File,
  folder = "uploads"
): Promise<Uploaded | undefined> {
  const form = new FormData()
  form.append("file", file)
  return attempt(
    api<Uploaded>(`/files?folder=${encodeURIComponent(folder)}`, "POST", form)
  )
}

export function Composer({
  id,
  bots,
  running,
  group,
}: {
  id: string
  bots: Bot[]
  running: boolean
  group: boolean
}) {
  const [text, setText] = useState("")
  const [files, setFiles] = useState<Uploaded[]>([])
  const [uploading, setUploading] = useState(0)
  const [sending, setSending] = useState(false)
  const [mention, setMention] = useState<{
    start: number
    query: string
  } | null>(null)
  const [picked, setPicked] = useState(0)
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const matches =
    group && mention
      ? bots.filter((b) =>
          b.name.toLowerCase().startsWith(mention.query.toLowerCase())
        )
      : []

  async function send() {
    if ((!text.trim() && !files.length) || uploading || sending) return
    setSending(true)
    const sent = await attempt(
      api(`/conversations/${id}/messages`, "POST", { text, files }).then(
        () => true
      )
    )
    setSending(false)
    if (!sent) return // keep the draft
    setText("")
    setFiles([])
    setMention(null)
  }

  async function attach(list: Iterable<File>) {
    for (const file of list) {
      setUploading((n) => n + 1)
      const done = await uploadFile(file)
      if (done) setFiles((f) => [...f, done])
      setUploading((n) => n - 1)
    }
  }

  function change(value: string, caret: number) {
    setText(value)
    const match = value.slice(0, caret).match(/(?:^|\s)@([^@\n]{0,40})$/)
    setMention(
      match ? { start: caret - match[1].length - 1, query: match[1] } : null
    )
    setPicked(0)
  }

  function insert(bot: Bot) {
    if (!mention) return
    const end = mention.start + 1 + mention.query.length
    setText(`${text.slice(0, mention.start)}@${bot.name} ${text.slice(end)}`)
    setMention(null)
    area.current?.focus()
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (matches.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        setPicked(
          (p) =>
            (p + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
            matches.length
        )
        return
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault()
        insert(matches[picked])
        return
      }
      if (e.key === "Escape") return setMention(null)
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  }

  const placeholder = group
    ? `Message ${bots[0]?.name ?? "the group"}, or @mention someone`
    : `Message ${bots[0]?.name ?? ""}`

  return (
    <div
      className="relative z-10 rounded-3xl bg-card p-2.5 shadow-float"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void attach(e.dataTransfer.files)
      }}
    >
      {matches.length > 0 && (
        <ul className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-xl bg-popover p-1 shadow-lg ring-1 ring-foreground/10">
          {matches.map((bot, i) => (
            <li key={bot.id}>
              <button
                type="button"
                data-active={i === picked}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-accent data-[active=true]:bg-accent"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(bot)}
              >
                <BotFace
                  seed={bot.slug}
                  color={bot.color}
                  shape={bot.shape}
                  className="size-5"
                />
                {bot.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(files.length > 0 || uploading > 0) && (
        <ul className="flex flex-wrap gap-1.5 px-1 pt-1 pb-2">
          {files.map((f) => (
            <li
              key={f.path}
              className="flex items-center gap-1 rounded-lg bg-muted py-1 pr-1 pl-2.5 text-xs"
            >
              <span className="max-w-48 truncate">{f.name}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles(files.filter((o) => o !== f))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
          {uploading > 0 && (
            <li className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
              <LoaderIcon className="size-3 animate-spin" /> Uploading
            </li>
          )}
        </ul>
      )}
      <textarea
        ref={area}
        rows={1}
        autoFocus
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        className="field-sizing-content max-h-60 min-h-11 w-full resize-none bg-transparent px-1.5 pt-1.5 pb-3 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        onChange={(e) => change(e.target.value, e.target.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            void attach(e.clipboardData.files)
          }
        }}
      />
      <div className="flex items-center gap-1.5">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void attach([...(e.target.files ?? [])])
            e.target.value = ""
          }}
        />
        <Button
          variant="secondary"
          size="icon-lg"
          onClick={() => picker.current?.click()}
          aria-label="Attach files"
        >
          <PlusIcon />
        </Button>
        {!group && bots[0] && <Permission bot={bots[0]} />}
        <span className="flex-1" />
        {!group && bots[0] && <Model bot={bots[0]} />}
        {running && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-lg"
                  aria-label="Stop"
                  onClick={() =>
                    void attempt(api(`/conversations/${id}/stop`, "POST"))
                  }
                />
              }
            >
              <SquareIcon className="size-3.5 fill-current" />
            </TooltipTrigger>
            <TooltipContent>Stop</TooltipContent>
          </Tooltip>
        )}
        <Button
          size="icon-lg"
          onClick={() => void send()}
          disabled={(!text.trim() && !files.length) || uploading > 0 || sending}
          aria-label="Send"
        >
          <ArrowUpIcon />
        </Button>
      </div>
    </div>
  )
}

const choice =
  "min-w-0 font-medium text-muted-foreground hover:text-foreground aria-expanded:text-foreground"

/** How much the bot may do on its own, next to where you tell it what to do. */
function Permission({ bot }: { bot: Bot }) {
  const local = useStore((s) => s.local)
  const current = effectiveAutonomy(bot.autonomy, local)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            className={cn(choice, "px-2")}
            aria-label={`Permission: ${AUTONOMY[current].label}`}
          />
        }
      >
        <ShieldCheckIcon />
        <span className="truncate">{AUTONOMY[current].label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" sideOffset={8} className="w-72">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(v) =>
            void updateBot(bot.id, { autonomy: v as Autonomy })
          }
        >
          {autonomyLevels(local).map((level) => (
            <DropdownMenuRadioItem key={level} value={level} closeOnClick>
              <span>
                <span className="block font-medium">
                  {AUTONOMY[level].label}
                </span>
                <span className="block text-xs text-muted-foreground!">
                  {AUTONOMY[level].hint}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the bot thinks with. Choosing another needs more than a menu, so it opens the editor there. */
function Model({ bot }: { bot: Bot }) {
  const [open, setOpen] = useState(false)
  const name =
    bot.model ||
    (bot.engine === "api" ? "Choose a model" : ENGINE_NAMES[bot.engine])
  return (
    <>
      <Button
        variant="ghost"
        className={cn(choice, "px-2 @max-sm:hidden")}
        aria-label={`Model: ${name}`}
        onClick={() => setOpen(true)}
      >
        <span className="max-w-40 truncate">{name}</span>
        <ChevronDownIcon />
      </Button>
      <BotDialog bot={bot} open={open} onOpenChange={setOpen} at="model" />
    </>
  )
}
