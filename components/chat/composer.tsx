"use client"

import {
  ArrowUpIcon,
  LoaderIcon,
  PaperclipIcon,
  SquareIcon,
  XIcon,
} from "lucide-react"
import { useRef, useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Perch } from "@/components/chat/perch"
import { Button } from "@/components/ui/button"
import { api, attempt } from "@/lib/api"
import type { Bot, Message, Uploaded } from "@/lib/types"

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
  message,
}: {
  id: string
  bots: Bot[]
  running: boolean
  group: boolean
  message?: Message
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
    <div>
      <Perch bots={bots} conversation={id} message={message} draft={text} />
      <div
        className="relative z-10 rounded-[1.75rem] border bg-card p-2 shadow-[0_8px_24px_-12px_oklch(0_0_0/0.25)] transition-[border-color] focus-within:border-ring"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void attach(e.dataTransfer.files)
        }}
      >
        {matches.length > 0 && (
          <ul className="absolute bottom-full left-2 z-30 mb-2 w-56 rounded-2xl bg-popover p-1 shadow-lg ring-1 ring-foreground/10">
            {matches.map((bot, i) => (
              <li key={bot.id}>
                <button
                  type="button"
                  data-active={i === picked}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-accent data-[active=true]:bg-accent"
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
                className="flex items-center gap-1 rounded-xl bg-muted py-1 pr-1 pl-2.5 text-xs"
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
          className="field-sizing-content max-h-60 min-h-10 w-full resize-none bg-transparent px-2.5 py-2 text-[15px] outline-none placeholder:text-muted-foreground"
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
            variant="ghost"
            size="icon"
            onClick={() => picker.current?.click()}
            aria-label="Attach files"
          >
            <PaperclipIcon />
          </Button>
          <span className="flex-1" />
          {running && (
            <Button
              variant="outline"
              onClick={() =>
                void attempt(api(`/conversations/${id}/stop`, "POST"))
              }
            >
              <SquareIcon className="fill-current" /> Stop
            </Button>
          )}
          <Button
            size="icon"
            onClick={() => void send()}
            disabled={
              (!text.trim() && !files.length) || uploading > 0 || sending
            }
            aria-label="Send"
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
    </div>
  )
}
