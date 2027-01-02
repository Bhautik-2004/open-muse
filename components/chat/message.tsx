"use client"

import {
  CheckIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  CircleIcon,
  CopyIcon,
  DownloadIcon,
  FileIcon,
  LoaderIcon,
  PencilIcon,
  type LucideIcon,
} from "lucide-react"
import { memo, useContext, useState } from "react"

import { BotFace } from "@/components/bot-face"
import { GoalCard, IdeaCard } from "@/components/chat/cards"
import { Chart } from "@/components/chat/chart"
import { Card } from "@/components/chat/card"
import { Helpers } from "@/components/chat/helpers"
import { LiveText } from "@/components/chat/live-text"
import { Markdown } from "@/components/chat/markdown"
import { LiveStatus } from "@/components/chat/status"
import { describeTool } from "@/components/chat/tool-names"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { api, attempt, fileUrl, imageUrl } from "@/lib/api"
import { fileLabel, OpenFile } from "@/lib/files"
import { clock, duration, moment } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Bot, Message, Part, ToolPart } from "@/lib/types"
import { cn } from "@/lib/utils"

type Block =
  | { kind: "tools"; parts: ToolPart[] }
  | { kind: "helpers"; part: ToolPart }
  | { kind: "part"; part: Exclude<Part, ToolPart> }

/** What these made is in the chat itself. */
const CARD_TOOLS = new Set([
  "show_chart",
  "show_table",
  "draft_email",
  "ask_form",
  "show_numbers",
  "compare",
  "propose_edit",
  "show_calendar",
  "show_checklist",
  "show_images",
  "show_sources",
  "show_map",
  "show_pull_request",
  "show_inbox",
  "show_day",
  "show_tasks",
  "show_items",
])

/** Consecutive tool calls read as one stretch of work. An offer comes after the words that lead up to it. */
function group(parts: Part[]): Block[] {
  const blocks: Block[] = []
  const offers: Block[] = []
  for (const part of parts) {
    if (part.type === "tool") {
      // Shown as the plan, the goal, the suggestion and the reaction themselves.
      if (["update_plan", "save_goal", "suggest", "react"].includes(part.name))
        continue
      if (CARD_TOOLS.has(part.name) && part.status === "done") continue
      if (part.name === "delegate") {
        blocks.push({ kind: "helpers", part })
        continue
      }
      const last = blocks.at(-1)
      if (last?.kind === "tools") last.parts.push(part)
      else blocks.push({ kind: "tools", parts: [part] })
    } else if (part.type === "idea") {
      offers.push({ kind: "part", part })
    } else if (part.type === "checkin" || part.type === "hello") {
      continue
    } else if (part.type === "text") {
      if (!part.text.trim()) continue
      // Only something that is not shown came between them, so it is one message.
      const last = blocks.at(-1)
      if (last?.kind === "part" && last.part.type === "text")
        last.part = {
          ...last.part,
          text: `${last.part.text.trimEnd()}\n\n${part.text.trimStart()}`,
        }
      else blocks.push({ kind: "part", part })
    } else {
      blocks.push({ kind: "part", part })
    }
  }
  return [...blocks, ...offers]
}

/** Names that stay with a block when others move, as the plan does with every update. */
function keyed(blocks: Block[]): [string, Block][] {
  const counts: Record<string, number> = {}
  return blocks.map((block) => {
    const kind = block.kind === "part" ? block.part.type : block.kind
    counts[kind] = (counts[kind] ?? 0) + 1
    return [`${kind}-${counts[kind]}`, block]
  })
}

const textLength = (block: Block) =>
  block.kind === "part" && block.part.type === "text"
    ? block.part.text.length
    : 0

const PAUSE = 60 * 60 // seconds of silence after which the chat says what time it is

export const MessageView = memo(function MessageView({
  message,
  bot,
  last,
  after,
  later,
  onGrow,
}: {
  message: Message
  bot?: Bot
  /** Whether someone else speaks next, so this is where the bot signs off. */
  last: boolean
  /** The message above this one. */
  after?: Message
  /** How many messages follow. */
  later: number
  /** Called when a reply takes up more room as it is written out. Must stay the same function. */
  onGrow: () => void
}) {
  const skew = useStore((s) => s.skew)
  // Only what arrives while you watch moves; history is simply there.
  const [fresh] = useState(
    () =>
      message.status === "running" ||
      Date.now() / 1000 + skew - message.created < 3
  )
  const paused = !after || message.created - after.created > PAUSE
  const body =
    message.role === "user" ? (
      <UserMessage message={message} fresh={fresh} later={later} />
    ) : message.role === "event" ? (
      <EventMessage message={message} />
    ) : (
      <BotMessage
        message={message}
        bot={bot}
        signed={last}
        fresh={fresh}
        onGrow={onGrow}
      />
    )
  return (
    <>
      {paused && (
        <p className="pt-6 pb-4 text-center first:pt-0">
          <span className="inline-block rounded-full bg-muted px-2 py-1 text-[13px] leading-4.5 font-medium text-muted-foreground">
            {moment(message.created)}
          </span>
        </p>
      )}
      <div
        id={`m-${message.id}`}
        className={cn(
          "rounded-3xl",
          !paused && "empty:hidden",
          !paused && (after?.role === message.role ? "mt-2" : "mt-3")
        )}
      >
        {body}
      </div>
    </>
  )
})

function BotMessage({
  message,
  bot,
  signed,
  fresh,
  onGrow,
}: {
  message: Message
  bot?: Bot
  signed: boolean
  fresh: boolean
  onGrow: () => void
}) {
  const running = message.status === "running"
  const blocks = keyed(group(message.parts))
  // Opened halfway through, what is already there does not arrive again.
  const [before] = useState(
    () => new Map(running ? blocks.map(([key, b]) => [key, textLength(b)]) : [])
  )
  // A reaction can be the whole answer.
  if (!blocks.length && message.status === "done") return null
  const waiting = message.parts.some(
    (p) => p.type === "tool" && p.status === "waiting"
  )
  const took = message.usage?.seconds
  return (
    <article
      className={cn(
        "flex flex-col items-start gap-1.5 text-sm",
        fresh && "message-in"
      )}
      aria-busy={running}
      title={`${clock(message.created)}${
        !running && took !== undefined ? `, took ${duration(took)}` : ""
      }`}
    >
      <p className="sr-only">{bot?.name ?? "Removed bot"}</p>
      {blocks.map(([key, block], i) => {
        const live = running && i === blocks.length - 1
        if (fresh && block.kind === "part" && block.part.type === "text")
          return (
            <LiveText
              key={key}
              text={block.part.text}
              start={before.get(key) ?? 0}
              live={live}
              onGrow={onGrow}
            />
          )
        return (
          <div
            key={key}
            className={cn(
              "flex w-full flex-col items-start",
              fresh && !before.has(key) && "message-in"
            )}
          >
            {block.kind === "tools" ? (
              <Work parts={block.parts} live={live} />
            ) : block.kind === "helpers" ? (
              <div className="w-full">
                <Helpers part={block.part} bot={bot} live={running} />
              </div>
            ) : (
              <PartView part={block.part} message={message.id} />
            )}
          </div>
        )
      })}
      {(message.status === "stopped" || message.status === "interrupted") && (
        <p className="pl-1 text-sm text-muted-foreground">
          {message.status === "stopped"
            ? "You stopped this."
            : "The server restarted while this was running."}
        </p>
      )}
      {(running || signed) && (
        <div className="flex min-h-6 max-w-full items-center gap-1.5 pl-3 text-[13px] leading-4.5 font-medium text-muted-foreground">
          <BotFace
            seed={bot?.slug ?? "gone"}
            color={bot?.color ?? "teal"}
            shape={bot?.shape}
            mood={waiting ? "waiting" : running ? "working" : "idle"}
            className="size-4.5"
          />
          {running ? (
            <LiveStatus message={message} />
          ) : (
            <span aria-hidden className="truncate">
              {bot?.name ?? "Removed bot"}
            </span>
          )}
          {!running && <CopyReply message={message} />}
        </div>
      )}
    </article>
  )
}

function CopyReply({ message }: { message: Message }) {
  const [copied, setCopied] = useState(false)
  const text = message.parts
    .flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : []))
    .join("\n\n")
  // The clipboard only exists on localhost and HTTPS.
  if (!text || !globalThis.navigator?.clipboard) return null
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="text-muted-foreground"
      aria-label={copied ? "Copied" : "Copy reply"}
      onClick={async () => {
        if (
          !(await attempt(navigator.clipboard.writeText(text).then(() => true)))
        )
          return
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}

function UserMessage({
  message,
  fresh,
  later,
}: {
  message: Message
  fresh: boolean
  later: number
}) {
  const [editing, setEditing] = useState(false)
  const via = message.parts.find((p) => p.type === "via")
  if (editing)
    return (
      <EditMessage
        message={message}
        later={later}
        onDone={() => setEditing(false)}
      />
    )
  return (
    <article
      className={cn(
        "group/sent flex flex-col items-end gap-1.5",
        fresh && "message-sent"
      )}
    >
      <div className="flex max-w-full items-center justify-end gap-1">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Edit and send again"
          title="Edit and send again"
          className="shrink-0 text-muted-foreground group-hover/sent:opacity-100 focus-visible:opacity-100 pointer-fine:opacity-0"
          onClick={() => setEditing(true)}
        >
          <PencilIcon />
        </Button>
        <div className="flex min-w-0 flex-col items-end gap-1.5 sm:max-w-130">
          {message.parts.map((part, i) =>
            part.type === "text" ? (
              <p
                key={i}
                className="max-w-full rounded-3xl bg-card px-3 py-3 text-sm wrap-anywhere whitespace-pre-wrap"
              >
                {part.text}
              </p>
            ) : part.type === "file" ? (
              <FileCard
                key={i}
                path={part.path}
                name={part.name}
                image={part.image}
              />
            ) : part.type === "data" ? (
              <Data key={i} title={part.title} text={part.text} />
            ) : null
          )}
        </div>
      </div>
      <Reactions message={message} />
      {via && (
        <p className="pr-3 text-xs text-muted-foreground">from {via.name}</p>
      )}
    </article>
  )
}

function EditMessage({
  message,
  later,
  onDone,
}: {
  message: Message
  later: number
  onDone: () => void
}) {
  const [text, setText] = useState(() =>
    message.parts
      .flatMap((p) => (p.type === "text" ? [p.text] : []))
      .join("\n\n")
  )
  const [sending, setSending] = useState(false)
  const files = message.parts.some((p) => p.type === "file")
  const empty = !text.trim() && !files

  async function send(event?: React.FormEvent) {
    event?.preventDefault()
    if (empty || sending) return
    setSending(true)
    const path = `/conversations/${message.conversation_id}/messages/${message.id}/resend`
    const sent = await attempt(api(path, "POST", { text }).then(() => true))
    setSending(false)
    if (sent) onDone()
  }

  return (
    <form
      onSubmit={send}
      className="ml-auto w-full rounded-3xl bg-card p-3 text-sm sm:max-w-130"
    >
      <Textarea
        autoFocus
        aria-label="Your message"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.setSelectionRange(text.length, text.length)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone()
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send()
          }
        }}
        className="max-h-60 bg-muted"
      />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
          {later > 0
            ? `Removes the ${later === 1 ? "message" : `${later} messages`} after it. What was already done stays done.`
            : "Sends it again."}
        </p>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={empty || sending}>
          Send
        </Button>
      </div>
    </form>
  )
}

/** What came from outside, kept apart from what you wrote. */
function Data({ title, text }: { title: string; text: string }) {
  return (
    <details className="max-w-full rounded-3xl bg-card px-3 py-2.5 text-left text-sm sm:max-w-130">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        {title}
      </summary>
      <p className="mt-2 max-h-72 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
        {text}
      </p>
    </details>
  )
}

/** Sits on the corner of your message, and pops when it arrives while you watch. */
function Reactions({ message }: { message: Message }) {
  const bots = useStore((s) => s.bots)
  const [before] = useState(message.reactions?.length ?? 0)
  if (!message.reactions?.length) return null
  return (
    <ul className="z-10 -mt-3.5 mr-3 flex gap-1">
      {message.reactions.map((r, i) => {
        const name = bots.find((b) => b.id === r.bot_id)?.name ?? "Removed bot"
        return (
          <li
            key={r.bot_id}
            title={name}
            className={cn(
              "grid h-7 min-w-7 place-items-center rounded-full border-2 border-sidebar bg-card px-1 text-sm leading-none",
              i >= before && "reaction-in"
            )}
          >
            <span className="sr-only">{name} reacted with </span>
            {r.emoji}
          </li>
        )
      })}
    </ul>
  )
}

function EventMessage({ message }: { message: Message }) {
  // The user did not write what starts a first meeting, and need not see it.
  if (message.parts.some((p) => p.type === "hello")) return null
  const title =
    message.parts.find((p) => p.type === "routine")?.title ?? "Routine"
  const text = message.parts.find((p) => p.type === "text")?.text
  const data = message.parts.find((p) => p.type === "data")
  return (
    <details className="text-center text-xs text-muted-foreground">
      <summary className="cursor-pointer list-none hover:text-foreground">
        Routine “{title}” started at {clock(message.created)}
      </summary>
      <p className="mx-auto mt-2 max-w-md rounded-2xl bg-card p-3 text-left text-sm whitespace-pre-wrap">
        {text}
      </p>
      {data && (
        <div className="mx-auto mt-2 max-w-md rounded-2xl bg-card p-3 text-left text-sm">
          <p className="text-xs font-medium">{data.title}</p>
          <p className="mt-1 max-h-72 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
            {data.text}
          </p>
        </div>
      )}
    </details>
  )
}

function PartView({
  part,
  message,
}: {
  part: Exclude<Part, ToolPart>
  message: string
}) {
  switch (part.type) {
    case "text":
      return (
        <div className="max-w-full rounded-3xl bg-muted p-3 sm:max-w-130">
          <Markdown text={part.text} />
        </div>
      )
    case "idea":
      return <IdeaCard id={part.id} title={part.title} why={part.why} />
    case "goal":
      return <GoalCard id={part.id} title={part.title} />
    case "error":
      return (
        <p
          role="alert"
          className="max-w-full rounded-3xl bg-destructive/8 p-3 text-sm wrap-anywhere whitespace-pre-wrap text-destructive sm:max-w-130"
        >
          {part.text}
        </p>
      )
    case "file":
      return <FileCard path={part.path} name={part.name} image={part.image} />
    case "chart":
      return <Chart chart={part} />
    case "card":
      return <Card card={part} message={message} />
    case "plan":
      return (
        <ol className="w-full max-w-md space-y-2 rounded-3xl bg-card p-3 text-sm">
          {part.steps.map((s, i) => {
            const Icon =
              {
                done: CheckIcon,
                active: CircleDashedIcon,
                pending: CircleIcon,
              }[s.status] ?? CircleIcon
            return (
              <li
                key={i}
                className={cn(
                  "flex gap-2.5",
                  s.status !== "active" && "text-muted-foreground"
                )}
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    s.status === "pending" && "opacity-40"
                  )}
                />
                <span className={cn(s.status === "active" && "font-medium")}>
                  {s.step}
                </span>
                <span className="sr-only">({s.status})</span>
              </li>
            )
          })}
        </ol>
      )
    default:
      return null
  }
}

export function FileCard({
  path,
  name,
  image,
}: {
  path: string
  name: string
  image?: string | null
}) {
  const picture = image
    ? imageUrl(image)
    : /\.(png|jpe?g|gif|webp)$/i.test(name)
      ? fileUrl(path)
      : null
  const open = useContext(OpenFile)
  return (
    <div className="w-72 max-w-full overflow-hidden rounded-3xl bg-card text-sm">
      {picture && (
        <button
          type="button"
          onClick={() => open(path)}
          aria-label={`Open ${name}`}
          className="block w-full border-b outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- private files behind the session cookie */}
          <img
            src={picture}
            alt=""
            className="mx-auto max-h-72 max-w-full object-contain"
          />
        </button>
      )}
      <div className="flex items-center pr-2 hover:bg-accent">
        <button
          type="button"
          onClick={() => open(path)}
          aria-label={`Open ${name}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
        >
          <FileIcon className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span className="block truncate leading-tight font-medium">
              {name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {fileLabel(name)}
            </span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Download ${name}`}
          nativeButton={false}
          render={<a href={fileUrl(path, true)} download={name} />}
        >
          <DownloadIcon />
        </Button>
      </div>
    </div>
  )
}

function Work({ parts, live }: { parts: ToolPart[]; live: boolean }) {
  const [open, setOpen] = useState(false)
  const latest = parts[parts.length - 1]
  if (parts.length === 1) return <ToolRow part={latest} />
  const failed = parts.filter((p) => p.status === "error").length
  return (
    <div className={cn("max-w-full", open && "w-full")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 rounded-xl px-1 py-0.5 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90"
          )}
        />
        <span className="shrink-0">{parts.length} steps</span>
        {failed > 0 && <span className="shrink-0">({failed} failed)</span>}
        {live && !open && <Line part={latest} />}
      </button>
      {open && (
        <div className="relative space-y-0.5 px-1.5 pb-1.5 before:absolute before:top-3 before:bottom-6 before:left-[1.8rem] before:w-px before:bg-border">
          {parts.map((part) => (
            <ToolRow key={part.id} part={part} nested />
          ))}
        </div>
      )}
    </div>
  )
}

function Line({ part }: { part: ToolPart }) {
  const { label, target } = describeTool(part)
  return (
    <span className="min-w-0 flex-1 truncate">
      · {label} <span className="font-mono text-[0.92em]">{target}</span>
    </span>
  )
}

function ToolRow({ part, nested }: { part: ToolPart; nested?: boolean }) {
  const [open, setOpen] = useState(false)
  const { icon, label, target } = describeTool(part)
  const Icon: LucideIcon = part.status === "running" ? LoaderIcon : icon
  return (
    <div className={cn(!nested && "w-full max-w-xl")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span
          className={cn(
            "relative grid size-7 shrink-0 place-items-center rounded-full transition-colors duration-300",
            part.status === "running" || part.status === "waiting"
              ? "bg-primary text-primary-foreground"
              : "bg-secondary text-muted-foreground"
          )}
        >
          <Icon
            className={cn(
              "size-3.5",
              part.status === "running" && "motion-safe:animate-spin"
            )}
          />
        </span>
        <span className="shrink-0">{label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {target}
        </span>
        {part.seconds !== undefined && part.seconds >= 1 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {duration(part.seconds)}
          </span>
        )}
        {part.status === "error" && (
          <span className="shrink-0 text-xs text-destructive">Failed</span>
        )}
        {part.status === "denied" && (
          <span className="shrink-0 text-xs text-muted-foreground">
            You denied this
          </span>
        )}
        {part.status === "waiting" && (
          <span className="shrink-0 text-xs text-attention">
            Waiting for you
          </span>
        )}
        {part.status === "stopped" && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Stopped
          </span>
        )}
      </button>
      {!open && part.status === "running" && part.log?.length ? (
        <p className="truncate px-3 pb-2 pl-11.5 font-mono text-xs text-muted-foreground">
          {part.log.at(-1)}
        </p>
      ) : null}
      {open && (
        <div className="animate-in space-y-2 px-3 pt-1 pb-3 pl-11.5 duration-200 fade-in slide-in-from-top-1">
          <Code
            text={
              part.name === "shell"
                ? String(part.input.command)
                : JSON.stringify(part.input, null, 2)
            }
          />
          {part.log && <Code text={part.log.join("\n")} />}
          {part.image && (
            // eslint-disable-next-line @next/next/no-img-element -- private image behind the session cookie
            <img
              src={imageUrl(part.image)}
              alt="What the bot saw"
              className="max-h-96 rounded-xl border"
            />
          )}
          {part.output && <Code text={part.output} />}
        </div>
      )}
    </div>
  )
}

function Code({ text }: { text: string }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-xl bg-card p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
  )
}
